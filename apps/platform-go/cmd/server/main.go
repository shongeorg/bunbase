package main

import (
	"context"
	"errors"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/joho/godotenv"
	"github.com/redis/go-redis/v9"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/analytics"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/config"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/database"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/events"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/grpcapi"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/httpapi"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/realtime"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/service"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/telemetry"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/temporalx"
)

func main() {
	_ = godotenv.Load(".env", "../../.env", "../../../.env")
	cfg := config.Load()
	log.Printf("[boot] BunBase Go platform starting (env=%s http=:%d grpc=:%d)", cfg.Env, cfg.Port, cfg.GRPCPort)

	// Tracing is best-effort; the API serves even if the collector is offline.
	shutdownTracing, err := telemetry.InitTracing(context.Background(), "bunbase-go", cfg.OTLPEndpoint, cfg.Env)
	if err != nil {
		log.Printf("[otel] tracing setup failed (non-fatal): %v", err)
		shutdownTracing = func(context.Context) error { return nil }
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = shutdownTracing(ctx)
	}()

	rootCtx, rootCancel := context.WithCancel(context.Background())
	defer rootCancel()

	connectCtx, cancelConnect := context.WithTimeout(rootCtx, 15*time.Second)
	db, err := database.Open(connectCtx, cfg.DatabaseURL, cfg.AppDatabaseURL)
	cancelConnect()
	if err != nil {
		log.Fatalf("[boot] database: %v", err)
	}
	defer db.Close()

	rdbOpts, err := redis.ParseURL(cfg.DragonflyURL)
	if err != nil {
		log.Fatalf("[boot] invalid DRAGONFLY_URL/REDIS_URL: %v", err)
	}
	rdb := redis.NewClient(rdbOpts)
	defer rdb.Close()

	metrics := telemetry.NewMetrics()
	hub := realtime.NewHub(rdb, func() { metrics.RealtimeEvents.Inc() })
	metrics.SetRealtimeStats(hub.TotalStats)

	an := analytics.New(db.App, cfg.ClickHouseAddr, cfg.ClickHouseDatabase, cfg.ClickHouseUser, cfg.ClickHousePassword)
	an.SetStatsFunc(hub.ProjectStats)
	an.StartFlusher(rootCtx)
	defer an.Close()

	tm := temporalx.NewManager(cfg, nil)
	tm.Start(rootCtx)
	defer tm.Close()

	ev := events.New(cfg, db, rdb, hub, metrics)
	ev.Start(rootCtx)
	defer ev.Close()

	svc := service.New(cfg, db, rdb, hub, an, tm, metrics)
	httpSrv := httpapi.NewServer(svc, ev, metrics)

	// Minimal server-wide tracing middleware for ordinary HTTP requests.
	tracer := otel.Tracer("bunbase-http")
	baseHandler := httpSrv.Handler()
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Upgrade") != "" {
			baseHandler.ServeHTTP(w, r)
			return
		}
		ctx, span := tracer.Start(r.Context(), r.Method+" "+r.URL.Path,
			trace.WithAttributes(
				attribute.String("http.request.method", r.Method),
				attribute.String("url.path", r.URL.Path),
			))
		defer span.End()
		baseHandler.ServeHTTP(w, r.WithContext(ctx))
	})

	httpServer := &http.Server{
		Addr:              ":" + itoa(cfg.Port),
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	// gRPC server
	lis, err := net.Listen("tcp", ":"+itoa(cfg.GRPCPort))
	if err != nil {
		log.Fatalf("[boot] grpc listen: %v", err)
	}
	grpcServer := grpc.NewServer(
		grpc.UnaryInterceptor(func(ctx context.Context, req any, info *grpc.UnaryServerInfo, h grpc.UnaryHandler) (resp any, err error) {
			defer func() {
				if rec := recover(); rec != nil {
					log.Printf("[grpc] panic in %s: %v", info.FullMethod, rec)
					err = status.Error(codes.Internal, "internal error")
				}
				code := status.Code(err).String()
				metrics.GRPCRequests.WithLabelValues(info.FullMethod, code).Inc()
			}()
			return h(ctx, req)
		}),
	)
	grpcapi.Register(grpcServer, grpcapi.NewServer(svc, ev.Healthy))

	go func() {
		log.Printf("[boot] gRPC listening on :%d", cfg.GRPCPort)
		if err := grpcServer.Serve(lis); err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			log.Printf("[grpc] serve error: %v", err)
		}
	}()

	go func() {
		log.Printf("[boot] HTTP listening on :%d", cfg.Port)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("[http] serve error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	log.Printf("[shutdown] signal received, draining...")

	rootCancel()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	an.FlushOnce(shutdownCtx)
	_ = httpServer.Shutdown(shutdownCtx)
	grpcServer.GracefulStop()
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	buf := [24]byte{}
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

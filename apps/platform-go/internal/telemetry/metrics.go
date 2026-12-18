// Package telemetry wires Prometheus metrics and OpenTelemetry tracing.
package telemetry

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracegrpc"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	semconv "go.opentelemetry.io/otel/semconv/v1.24.0"
)

type Metrics struct {
	Registry       *prometheus.Registry
	HTTPRequests   *prometheus.CounterVec
	HTTPDuration   *prometheus.HistogramVec
	OutboxPublish  prometheus.Counter
	RealtimeEvents prometheus.Counter
	GRPCRequests   *prometheus.CounterVec

	statsMu sync.RWMutex
	statsFn func() (int, int)
}

// NewMetrics registers the metrics exposed for Prometheus/Grafana.
func NewMetrics() *Metrics {
	reg := prometheus.NewRegistry()
	m := &Metrics{
		Registry: reg,
		HTTPRequests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "bunbase_http_requests_total",
			Help: "Total HTTP requests handled by the Go platform.",
		}, []string{"method", "route", "status"}),
		HTTPDuration: prometheus.NewHistogramVec(prometheus.HistogramOpts{
			Name:    "bunbase_http_request_duration_seconds",
			Help:    "HTTP request duration in seconds.",
			Buckets: prometheus.DefBuckets,
		}, []string{"method", "route"}),
		OutboxPublish: prometheus.NewCounter(prometheus.CounterOpts{
			Name: "bunbase_outbox_published_total",
			Help: "Outbox events published to NATS JetStream.",
		}),
		RealtimeEvents: prometheus.NewCounter(prometheus.CounterOpts{
			Name: "bunbase_realtime_events_delivered_total",
			Help: "Realtime events delivered to WebSocket subscriptions.",
		}),
		GRPCRequests: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "bunbase_grpc_requests_total",
			Help: "Total gRPC requests handled by the Go platform.",
		}, []string{"method", "code"}),
	}
	reg.MustRegister(
		m.HTTPRequests,
		m.HTTPDuration,
		m.OutboxPublish,
		m.RealtimeEvents,
		m.GRPCRequests,
		prometheus.NewGaugeFunc(prometheus.GaugeOpts{
			Name: "bunbase_realtime_connections",
			Help: "Active WebSocket connections.",
		}, func() float64 {
			conns, _ := m.realtimeStats()
			return float64(conns)
		}),
		prometheus.NewGaugeFunc(prometheus.GaugeOpts{
			Name: "bunbase_realtime_subscriptions",
			Help: "Active WebSocket subscriptions.",
		}, func() float64 {
			_, subs := m.realtimeStats()
			return float64(subs)
		}),
	)
	return m
}

func (m *Metrics) SetRealtimeStats(fn func() (int, int)) {
	m.statsMu.Lock()
	defer m.statsMu.Unlock()
	m.statsFn = fn
}

func (m *Metrics) realtimeStats() (int, int) {
	m.statsMu.RLock()
	fn := m.statsFn
	m.statsMu.RUnlock()
	if fn == nil {
		return 0, 0
	}
	return fn()
}

func (m *Metrics) Handler() http.Handler {
	return promhttp.HandlerFor(m.Registry, promhttp.HandlerOpts{})
}

// InitTracing configures an OTLP gRPC exporter. Failures are non-fatal so the
// API keeps serving even when the collector is offline.
func InitTracing(ctx context.Context, serviceName, endpoint, env string) (func(context.Context) error, error) {
	host := strings.TrimSpace(endpoint)
	if host != "" {
		if parsed, err := url.Parse(host); err == nil && parsed.Host != "" {
			host = parsed.Host
			if parsed.Scheme == "https" {
				host = strings.TrimPrefix(host, "")
			}
		}
	}
	if host == "" {
		return func(context.Context) error { return nil }, nil
	}
	exporter, err := otlptracegrpc.New(ctx,
		otlptracegrpc.WithEndpoint(host),
		otlptracegrpc.WithInsecure(),
		otlptracegrpc.WithTimeout(2*time.Second),
	)
	if err != nil {
		return func(context.Context) error { return nil }, fmt.Errorf("create OTLP exporter: %w", err)
	}
	res, _ := resource.Merge(resource.Default(), resource.NewWithAttributes(
		semconv.SchemaURL,
		semconv.ServiceName(serviceName),
		semconv.DeploymentEnvironment(env),
	))
	tp := sdktrace.NewTracerProvider(
		sdktrace.WithBatcher(exporter, sdktrace.WithBatchTimeout(2*time.Second)),
		sdktrace.WithResource(res),
	)
	otel.SetTracerProvider(tp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(
		propagation.TraceContext{}, propagation.Baggage{},
	))
	log.Printf("[otel] tracing enabled, exporting to %s", host)
	return tp.Shutdown, nil
}

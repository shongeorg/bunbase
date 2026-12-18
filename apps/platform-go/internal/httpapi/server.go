// Package httpapi implements the BunBase REST and WebSocket transports.
package httpapi

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/analytics"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/events"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/service"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/telemetry"
)

type Server struct {
	svc     *service.Service
	events  *events.Manager
	metrics *telemetry.Metrics
	mux     *http.ServeMux
}

type HealthInfo struct {
	Postgres bool
	Redis    bool
	Kafka    bool
	NATS     bool
	ClickHouse bool
	Temporal bool
}

func NewServer(svc *service.Service, ev *events.Manager, metrics *telemetry.Metrics) *Server {
	s := &Server{svc: svc, events: ev, metrics: metrics, mux: http.NewServeMux()}
	s.routes()
	return s
}

// Handler returns the root HTTP handler with metrics and canonical-path middleware.
func (s *Server) Handler() http.Handler {
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			trimmed := strings.TrimSuffix(r.URL.Path, "/")
			if trimmed != r.URL.Path {
				r.URL.Path = trimmed
			}
		}
		started := time.Now()
		rw := &statusWriter{ResponseWriter: w, status: 200}
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("[http] panic on %s %s: %v", r.Method, r.URL.Path, rec)
				if !rw.wrote {
					writeError(rw, apperr.Internal("Internal server error"))
				}
			}
			s.afterRequest(r, rw.status, started)
		}()
		s.mux.ServeHTTP(rw, r)
	})
	return inner
}

type statusWriter struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.wrote = true
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	w.wrote = true
	return w.ResponseWriter.Write(b)
}

// Hijack forwards to the underlying ResponseWriter so WebSocket upgrades work.
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	hj, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, fmt.Errorf("response writer does not support hijacking")
	}
	w.wrote = true
	w.status = http.StatusSwitchingProtocols
	return hj.Hijack()
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func normalizeRoute(pathname string) string {
	pathname = strings.ReplaceAll(pathname, "/v1/projects/", "/v1/projects/:projectId")
	// replace the project id segment precisely
	if strings.HasPrefix(pathname, "/v1/projects/:projectId") {
		rest := strings.TrimPrefix(pathname, "/v1/projects/:projectId")
		if rest == "/realtime/path" || strings.HasPrefix(rest, "/realtime/path/") {
			return "/v1/projects/:projectId/realtime/path/*"
		}
		// collection delete
		parts := strings.Split(strings.TrimPrefix(rest, "/"), "/")
		if len(parts) == 2 && parts[0] == "collections" && parts[1] != "" {
			return "/v1/projects/:projectId/collections/:collection"
		}
		if len(parts) == 4 && parts[0] == "collections" && parts[2] == "documents" && parts[3] != "" {
			return "/v1/projects/:projectId/collections/:collection/documents/:docId"
		}
		if len(parts) == 3 && parts[0] == "collections" && parts[2] == "documents" {
			return "/v1/projects/:projectId/collections/:collection/documents"
		}
		if len(parts) == 2 && parts[0] == "api-keys" && parts[1] != "" {
			return "/v1/projects/:projectId/api-keys/:keyId"
		}
	}
	return pathname
}

func (s *Server) afterRequest(r *http.Request, status int, started time.Time) {
	if s.metrics != nil {
		route := normalizeRoute(r.URL.Path)
		s.metrics.HTTPRequests.WithLabelValues(r.Method, route, fmt.Sprintf("%d", status)).Inc()
		s.metrics.HTTPDuration.WithLabelValues(r.Method, route).Observe(time.Since(started).Seconds())
	}
	path := r.URL.Path
	if !strings.HasPrefix(path, "/v1/projects/") || strings.HasSuffix(path, "/realtime/ws") {
		return
	}
	rest := strings.TrimPrefix(path, "/v1/projects/")
	slash := strings.Index(rest, "/")
	if slash <= 0 || s.svc == nil || s.svc.Analytics == nil {
		return
	}
	projectID := rest[:slash]
	if projectID == ":projectId" {
		return
	}
	s.svc.Analytics.Record(analytics.RequestMetricInput{
		ProjectID:  projectID,
		Method:     strings.ToUpper(r.Method),
		Path:       path,
		Route:      normalizeRoute(path),
		StatusCode: status,
		DurationMs: int(time.Since(started).Milliseconds()),
		CreatedAt:  time.Now().UTC(),
	})
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if body == nil {
		return
	}
	_ = json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, err error) {
	var appErr *apperr.Error
	if errors.As(err, &appErr) {
		payload := map[string]any{
			"error": map[string]any{
				"code":    appErr.Code,
				"message": appErr.Message,
			},
		}
		if appErr.Details != nil {
			payload["error"].(map[string]any)["details"] = appErr.Details
		}
		writeJSON(w, appErr.Status, payload)
		return
	}
	log.Printf("[error] unhandled: %v", err)
	writeJSON(w, http.StatusInternalServerError, map[string]any{
		"error": map[string]any{"code": "INTERNAL_ERROR", "message": "Internal server error"},
	})
}

func listenAndServe(w http.ResponseWriter, r *http.Request, fn func() (int, any, error)) {
	status, body, err := fn()
	if err != nil {
		writeError(w, err)
		return
	}
	if status == http.StatusNoContent {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, status, body)
}

func decodeBody(r *http.Request) (map[string]any, error) {
	defer r.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
	if err != nil {
		return nil, apperr.BadRequest("Failed to read request body", "BAD_REQUEST")
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return map[string]any{}, nil
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return nil, apperr.Validation("Request body must be a JSON object")
	}
	return out, nil
}

func requireString(body map[string]any, key string) (string, error) {
	v, ok := body[key]
	if !ok {
		return "", apperr.Validation("Expected " + key + " to be string")
	}
	s, ok := v.(string)
	if !ok {
		return "", apperr.Validation("Expected " + key + " to be string")
	}
	return s, nil
}

func optString(body map[string]any, key string) (string, bool, error) {
	v, ok := body[key]
	if !ok || v == nil {
		return "", false, nil
	}
	s, ok := v.(string)
	if !ok {
		return "", false, apperr.Validation("Expected " + key + " to be string")
	}
	return s, true, nil
}

func optBool(body map[string]any, key string) (bool, bool, error) {
	v, ok := body[key]
	if !ok || v == nil {
		return false, false, nil
	}
	b, ok := v.(bool)
	if !ok {
		return false, false, apperr.Validation("Expected " + key + " to be boolean")
	}
	return b, true, nil
}

func (s *Server) health(ctx context.Context) (HealthInfo, bool) {
	db := s.svc.DB.Ping(ctx)
	redisOK := false
	if s.svc.Redis != nil {
		cctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		redisOK = s.svc.Redis.Ping(cctx).Err() == nil
		cancel()
	}
	natsOK := s.events != nil && s.events.Healthy()
	chOK := s.svc.Analytics != nil && s.svc.Analytics.Healthy()
	temporalOK := s.svc.Temporal != nil && s.svc.Temporal.Healthy()
	info := HealthInfo{
		Postgres: db,
		Redis:    redisOK,
		Kafka:    natsOK, // compatibility alias: NATS JetStream replaces Kafka
		NATS:     natsOK,
		ClickHouse: chOK,
		Temporal: temporalOK,
	}
	healthy := db && redisOK && natsOK
	return info, healthy
}

func (s *Server) routes() {
	m := s.mux
	m.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			writeJSON(w, http.StatusNotFound, map[string]any{
				"error": map[string]any{"code": "NOT_FOUND", "message": "Route not found"},
			})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"name": "BunBase", "version": "0.1.0", "docs": "/health"})
	})
	m.HandleFunc("GET /health", s.handleHealth)
	if s.metrics != nil {
		m.Handle("GET /metrics", s.metrics.Handler())
	}

	// Auth
	m.HandleFunc("POST /v1/auth/signup", s.handleSignUp)
	m.HandleFunc("POST /v1/auth/signin", s.handleSignIn)
	m.HandleFunc("POST /v1/auth/refresh", s.handleRefresh)
	m.HandleFunc("POST /v1/auth/signout", s.handleSignOut)
	m.HandleFunc("GET /v1/auth/me", s.handleMe)

	// Workspaces & projects
	m.HandleFunc("GET /v1/workspaces", s.handleListWorkspaces)
	m.HandleFunc("POST /v1/workspaces", s.handleCreateWorkspace)
	m.HandleFunc("GET /v1/workspaces/{workspaceId}/projects", s.handleListProjects)
	m.HandleFunc("POST /v1/workspaces/{workspaceId}/projects", s.handleCreateProject)
	m.HandleFunc("GET /v1/projects/{projectId}", s.handleGetProject)
	m.HandleFunc("DELETE /v1/projects/{projectId}", s.handleDeleteProject)
	m.HandleFunc("GET /v1/projects/{projectId}/api-keys", s.handleListApiKeys)
	m.HandleFunc("POST /v1/projects/{projectId}/api-keys", s.handleCreateApiKey)
	m.HandleFunc("DELETE /v1/projects/{projectId}/api-keys/{keyId}", s.handleRevokeApiKey)
	m.HandleFunc("GET /v1/projects/{projectId}/rules", s.handleGetRules)
	m.HandleFunc("PUT /v1/projects/{projectId}/rules", s.handleSaveRules)
	m.HandleFunc("POST /v1/projects/{projectId}/rules/publish", s.handlePublishRules)
	m.HandleFunc("POST /v1/projects/{projectId}/rules/test", s.handleTestRules)

	// Collections & documents
	m.HandleFunc("GET /v1/projects/{projectId}/collections", s.handleListCollections)
	m.HandleFunc("POST /v1/projects/{projectId}/collections", s.handleCreateCollection)
	m.HandleFunc("DELETE /v1/projects/{projectId}/collections/{collection}", s.handleDeleteCollection)
	m.HandleFunc("GET /v1/projects/{projectId}/collections/{collection}/documents", s.handleListDocuments)
	m.HandleFunc("POST /v1/projects/{projectId}/collections/{collection}/documents", s.handleCreateDocument)
	m.HandleFunc("GET /v1/projects/{projectId}/collections/{collection}/documents/{docId}", s.handleGetDocument)
	m.HandleFunc("PATCH /v1/projects/{projectId}/collections/{collection}/documents/{docId}", s.handlePatchDocument)
	m.HandleFunc("PUT /v1/projects/{projectId}/collections/{collection}/documents/{docId}", s.handlePutDocument)
	m.HandleFunc("DELETE /v1/projects/{projectId}/collections/{collection}/documents/{docId}", s.handleDeleteDocument)

	// Project auth
	m.HandleFunc("POST /v1/projects/{projectId}/auth/signup", s.handleProjectSignUp)
	m.HandleFunc("POST /v1/projects/{projectId}/auth/signin", s.handleProjectSignIn)
	m.HandleFunc("GET /v1/projects/{projectId}/auth/me", s.handleProjectMe)
	m.HandleFunc("GET /v1/projects/{projectId}/auth/users", s.handleListProjectUsers)
	m.HandleFunc("PATCH /v1/projects/{projectId}/auth/users/{userId}", s.handleUpdateProjectUser)

	// Analytics
	m.HandleFunc("GET /v1/projects/{projectId}/analytics/overview", s.handleAnalyticsOverview)

	// Realtime
	m.HandleFunc("GET /v1/projects/{projectId}/realtime/path/", s.handleRealtimePath)
	m.HandleFunc("PUT /v1/projects/{projectId}/realtime/path/", s.handleRealtimePath)
	m.HandleFunc("PATCH /v1/projects/{projectId}/realtime/path/", s.handleRealtimePath)
	m.HandleFunc("DELETE /v1/projects/{projectId}/realtime/path/", s.handleRealtimePath)
	m.HandleFunc("GET /v1/projects/{projectId}/realtime/ws", s.handleRealtimeWS)

	// Fallback 404 (ServeMux default is text/plain; wrap custom handler).
	m.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusNotFound, map[string]any{
			"error": map[string]any{"code": "NOT_FOUND", "message": "Route not found"},
		})
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	info, healthy := s.health(r.Context())
	status := "ok"
	code := http.StatusOK
	if !healthy {
		status = "degraded"
		code = http.StatusServiceUnavailable
	}
	writeJSON(w, code, map[string]any{
		"status": status,
		"services": map[string]any{
			"postgres": info.Postgres,
			"redis":    info.Redis,
			"kafka":    info.Kafka,
		},
		"backends": map[string]any{
			"dragonfly":  info.Redis,
			"nats":       info.NATS,
			"clickhouse": info.ClickHouse,
			"temporal":   info.Temporal,
		},
		"timestamp": time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		"runtime":   "go",
	})
}

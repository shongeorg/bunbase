// Package service implements the BunBase business logic shared by the REST,
// WebSocket and gRPC transports.
package service

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/redis/go-redis/v9"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/analytics"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/config"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/database"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/ids"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/realtime"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/rules"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/telemetry"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/temporalx"
)

type cachedRules struct {
	publishedJSON string
	compiled      *rules.CompiledRules
}

type Service struct {
	Cfg       config.Config
	DB        *database.DB
	Redis     *redis.Client
	Hub       *realtime.Hub
	Analytics *analytics.Service
	Temporal  *temporalx.Manager
	Metrics   *telemetry.Metrics

	rulesMu    sync.RWMutex
	rulesCache map[string]cachedRules
}

func New(
	cfg config.Config,
	db *database.DB,
	rdb *redis.Client,
	hub *realtime.Hub,
	an *analytics.Service,
	tm *temporalx.Manager,
	metrics *telemetry.Metrics,
) *Service {
	return &Service{
		Cfg:        cfg,
		DB:         db,
		Redis:      rdb,
		Hub:        hub,
		Analytics:  an,
		Temporal:   tm,
		Metrics:    metrics,
		rulesCache: map[string]cachedRules{},
	}
}

func iso(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

func isoPG(v pgtype.Timestamptz) string {
	if !v.Valid {
		return ""
	}
	return iso(v.Time)
}

func isoPGOpt(v pgtype.Timestamptz) *string {
	if !v.Valid {
		return nil
	}
	s := iso(v.Time)
	return &s
}

func pgTime(v pgtype.Timestamptz) time.Time {
	if !v.Valid {
		return time.Time{}
	}
	return v.Time.UTC()
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		return []byte("null")
	}
	return b
}

func decodeObject(raw []byte) map[string]any {
	out := map[string]any{}
	if len(raw) == 0 {
		return out
	}
	if err := json.Unmarshal(raw, &out); err != nil || out == nil {
		return map[string]any{}
	}
	return out
}

func decodeAny(raw []byte) any {
	if len(raw) == 0 {
		return nil
	}
	var out any
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil
	}
	return out
}

func mapNotFound(err error, message, code string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.NotFound(message, code)
	}
	return err
}

// insertOutbox writes the outbox row inside the caller's transaction.
func insertOutbox(ctx context.Context, q *sqlc.Queries, projectID, topic, eventType string, payload map[string]any) error {
	return q.InsertOutboxEvent(ctx, sqlc.InsertOutboxEventParams{
		EventID:   ids.Generate("evt", 24),
		ProjectID: projectID,
		Topic:     topic,
		EventType: eventType,
		Payload:   mustJSON(payload),
	})
}

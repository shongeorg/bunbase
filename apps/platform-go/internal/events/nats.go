// Package events implements the transactional outbox relay and NATS JetStream
// consumer that feeds Redis Pub/Sub -> WebSocket gateways.
package events

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/nats-io/nats.go"
	"github.com/redis/go-redis/v9"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/config"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/database"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/realtime"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/sqlc"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/telemetry"
)

const (
	RelayIntervalMs = 250
	RelayBatchSize  = 100
)

type Manager struct {
	cfg     config.Config
	db      *database.DB
	rdb     *redis.Client
	hub     *realtime.Hub
	metrics *telemetry.Metrics

	mu      sync.Mutex
	nc      *nats.Conn
	js      nats.JetStreamContext
	started bool
	cancel  context.CancelFunc
	sub     *nats.Subscription
}

func New(cfg config.Config, db *database.DB, rdb *redis.Client, hub *realtime.Hub, metrics *telemetry.Metrics) *Manager {
	return &Manager{cfg: cfg, db: db, rdb: rdb, hub: hub, metrics: metrics}
}

func (m *Manager) ensureStream() error {
	stream := m.cfg.NatsStream
	_, err := m.js.StreamInfo(stream)
	if err == nil {
		return nil
	}
	if !errors.Is(err, nats.ErrStreamNotFound) {
		return err
	}
	_, err = m.js.AddStream(&nats.StreamConfig{
		Name:     stream,
		Subjects: []string{m.cfg.NatsPrefix + ".>"},
		Storage:  nats.FileStorage,
		MaxAge:   24 * time.Hour,
	})
	if err != nil && !errors.Is(err, nats.ErrStreamNameAlreadyInUse) {
		return err
	}
	return nil
}

func (m *Manager) connect() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.nc != nil && m.nc.IsConnected() {
		return nil
	}
	nc, err := nats.Connect(m.cfg.NatsURL,
		nats.Name("bunbase-go-"+m.cfg.InstanceID),
		nats.MaxReconnects(-1),
		nats.ReconnectWait(2*time.Second),
		nats.DisconnectErrHandler(func(_ *nats.Conn, err error) {
			if err != nil {
				log.Printf("[nats] disconnected: %v", err)
			}
		}),
		nats.ReconnectHandler(func(_ *nats.Conn) {
			log.Printf("[nats] reconnected")
		}),
	)
	if err != nil {
		return err
	}
	js, err := nc.JetStream()
	if err != nil {
		nc.Close()
		return err
	}
	m.nc = nc
	m.js = js
	if err := m.ensureStream(); err != nil {
		log.Printf("[nats] ensure stream %s failed: %v", m.cfg.NatsStream, err)
	}
	return nil
}

// Healthy reports whether the NATS connection is live (used by /health).
func (m *Manager) Healthy() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.nc != nil && m.nc.IsConnected()
}

// Close drains the subscription and connection.
func (m *Manager) Close() {
	m.mu.Lock()
	cancel := m.cancel
	sub := m.sub
	nc := m.nc
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if sub != nil {
		_ = sub.Drain()
	}
	if nc != nil {
		nc.Close()
	}
}

// Start launches the consumer and outbox relay loops. It reconnects lazily so
// the HTTP server can boot even while NATS is still starting.
func (m *Manager) Start(parent context.Context) {
	ctx, cancel := context.WithCancel(parent)
	m.mu.Lock()
	m.cancel = cancel
	m.started = true
	m.mu.Unlock()

	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			default:
			}
			if err := m.connect(); err != nil {
				log.Printf("[nats] connect failed (%v); retrying", err)
				select {
				case <-ctx.Done():
					return
				case <-time.After(2 * time.Second):
				}
				continue
			}
			if err := m.startConsumer(ctx); err != nil {
				log.Printf("[nats] start consumer failed: %v; retrying", err)
				select {
				case <-ctx.Done():
					return
				case <-time.After(2 * time.Second):
				}
				continue
			}
			break
		}
		go m.relayLoop(ctx)
	}()
}

func (m *Manager) startConsumer(ctx context.Context) error {
	m.mu.Lock()
	js := m.js
	if m.sub != nil {
		m.mu.Unlock()
		return nil
	}
	m.mu.Unlock()

	sub, err := js.Subscribe(m.cfg.NatsPrefix+".>", func(msg *nats.Msg) {
		var envelope realtime.Envelope
		if err := json.Unmarshal(msg.Data, &envelope); err != nil {
			_ = msg.Ack()
			return
		}
		if envelope.EventID == "" || envelope.ProjectID == "" || envelope.Channel == "" {
			_ = msg.Ack()
			return
		}
		cctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		key := "bb:seen:event:" + envelope.EventID
		fresh, err := m.rdb.SetNX(cctx, key, "1", 300*time.Second).Result()
		if err != nil {
			_ = msg.NakWithDelay(time.Second)
			return
		}
		if !fresh {
			_ = msg.Ack()
			return
		}
		if err := m.hub.PublishRealtime(cctx, envelope.ProjectID, envelope); err != nil {
			log.Printf("[realtime] publish to Redis failed: %v", err)
			_ = msg.NakWithDelay(time.Second)
			return
		}
		_ = msg.Ack()
	}, nats.DeliverNew(), nats.AckExplicit(), nats.ManualAck())
	if err != nil {
		return err
	}
	_ = sub.SetPendingLimits(-1, -1)
	m.mu.Lock()
	m.sub = sub
	m.mu.Unlock()
	log.Printf("[realtime] NATS JetStream consumer started (stream %s, subject %s.>)", m.cfg.NatsStream, m.cfg.NatsPrefix)
	return nil
}

func (m *Manager) relayLoop(ctx context.Context) {
	ticker := time.NewTicker(RelayIntervalMs * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			count, err := m.RelayBatch(ctx)
			if err != nil {
				log.Printf("[outbox] relay error: %v", err)
				continue
			}
			if count > 0 {
				log.Printf("[outbox] published %d event(s) to NATS JetStream stream %s", count, m.cfg.NatsStream)
			}
		}
	}
}

// RelayBatch publishes one batch of unpublished outbox rows while holding
// FOR UPDATE SKIP LOCKED locks, mirroring the Bun/Kafka relay semantics.
func (m *Manager) RelayBatch(ctx context.Context) (int, error) {
	if !m.Healthy() {
		return 0, errors.New("nats not connected")
	}
	m.mu.Lock()
	js := m.js
	m.mu.Unlock()
	if js == nil {
		return 0, errors.New("nats jetstream unavailable")
	}

	tx, err := m.db.App.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := sqlc.New(tx)
	rows, err := q.SelectUnpublishedOutbox(ctx, RelayBatchSize)
	if err != nil {
		return 0, err
	}
	if len(rows) == 0 {
		return 0, nil
	}

	ids := make([]int64, 0, len(rows))
	subject := m.cfg.NatsPrefix + ".outbox"
	for _, row := range rows {
		var payload map[string]any
		if len(row.Payload) > 0 {
			if err := json.Unmarshal(row.Payload, &payload); err != nil {
				payload = map[string]any{}
			}
		} else {
			payload = map[string]any{}
		}
		envelope := realtime.Envelope{
			ID:        row.ID,
			EventID:   row.EventID,
			ProjectID: row.ProjectID,
			Channel:   row.Topic,
			EventType: row.EventType,
			Payload:   payload,
			CreatedAt: formatISO(row.CreatedAt),
		}
		data, err := json.Marshal(envelope)
		if err != nil {
			return 0, err
		}
		if _, err := js.Publish(subject, data, nats.MsgId(row.EventID)); err != nil {
			return 0, err
		}
		ids = append(ids, row.ID)
	}
	if err := q.MarkOutboxPublished(ctx, ids); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	if m.metrics != nil {
		m.metrics.OutboxPublish.Add(float64(len(ids)))
	}
	return len(ids), nil
}

func formatISO(ts pgtype.Timestamptz) string {
	if !ts.Valid {
		return time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	}
	return ts.Time.UTC().Format("2006-01-02T15:04:05.000Z")
}

var _ = pgx.ErrNoRows

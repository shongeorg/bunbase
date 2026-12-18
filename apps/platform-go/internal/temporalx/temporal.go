// Package temporalx runs durable audit workflows on Temporal.
package temporalx

import (
	"context"
	"log"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2/lib/driver"
	"github.com/google/uuid"
	"go.temporal.io/sdk/activity"
	"go.temporal.io/sdk/client"
	temporalsdk "go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/worker"
	"go.temporal.io/sdk/workflow"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/config"
)

type AuditEvent struct {
	EventID   string    `json:"eventId"`
	ProjectID string    `json:"projectId"`
	Channel   string    `json:"channel"`
	EventType string    `json:"eventType"`
	Payload   string    `json:"payload"`
	CreatedAt time.Time `json:"createdAt"`
}

// AuditWorkflow is a durable, retryable workflow that records a control-plane
// audit event (project / API key lifecycle) into ClickHouse.
func AuditWorkflow(ctx workflow.Context, input AuditEvent) error {
	ao := workflow.ActivityOptions{
		StartToCloseTimeout: 15 * time.Second,
		RetryPolicy: &temporalsdk.RetryPolicy{
			MaximumAttempts: 3,
		},
	}
	ctx = workflow.WithActivityOptions(ctx, ao)
	return workflow.ExecuteActivity(ctx, "RecordAuditEvent", input).Get(ctx, nil)
}

type Activities struct {
	ch driver.Conn
}

func (a *Activities) RecordAuditEvent(ctx context.Context, input AuditEvent) error {
	activity.GetLogger(ctx).Info("recording audit event", "eventType", input.EventType, "projectId", input.ProjectID)
	if a.ch == nil {
		return nil
	}
	created := input.CreatedAt
	if created.IsZero() {
		created = time.Now().UTC()
	}
	batch, err := a.ch.PrepareBatch(ctx, "INSERT INTO bunbase_analytics.events (event_id, project_id, channel, event_type, payload, created_at)")
	if err != nil {
		return err
	}
	if err := batch.Append(input.EventID, input.ProjectID, input.Channel, input.EventType, input.Payload, created.UTC()); err != nil {
		return err
	}
	return batch.Send()
}

type Manager struct {
	cfg    config.Config
	client client.Client
	ch     driver.Conn
	done   chan struct{}
}

func NewManager(cfg config.Config, ch driver.Conn) *Manager {
	return &Manager{cfg: cfg, ch: ch, done: make(chan struct{})}
}

// Start connects to Temporal and starts the worker in the background. Failures
// are logged and never block the API server.
func (m *Manager) Start(ctx context.Context) {
	if !m.cfg.TemporalEnabled {
		log.Printf("[temporal] disabled (TEMPORAL_ENABLED=false)")
		close(m.done)
		return
	}
	go func() {
		defer close(m.done)
		type dialResult struct {
			c   client.Client
			err error
		}
		resultCh := make(chan dialResult, 1)
		go func() {
			c, err := client.Dial(client.Options{
				HostPort:  m.cfg.TemporalHost,
				Namespace: m.cfg.TemporalNamespace,
			})
			resultCh <- dialResult{c: c, err: err}
		}()
		var c client.Client
		var err error
		select {
		case res := <-resultCh:
			c, err = res.c, res.err
		case <-time.After(6 * time.Second):
			err = context.DeadlineExceeded
		case <-ctx.Done():
			return
		}
		if err != nil {
			log.Printf("[temporal] unavailable (%v); durable audit workflows disabled", err)
			return
		}
		m.client = c
		w := worker.New(c, m.cfg.TemporalTaskQueue, worker.Options{})
		w.RegisterWorkflow(AuditWorkflow)
		w.RegisterActivity(&Activities{ch: m.ch})
		if err := w.Start(); err != nil {
			log.Printf("[temporal] worker start failed: %v", err)
			c.Close()
			m.client = nil
			return
		}
		log.Printf("[temporal] worker started (namespace=%s queue=%s host=%s)", m.cfg.TemporalNamespace, m.cfg.TemporalTaskQueue, m.cfg.TemporalHost)
		<-ctx.Done()
		w.Stop()
		c.Close()
	}()
}

// Healthy reports whether the Temporal client has been connected (best-effort).
func (m *Manager) Healthy() bool { return m.client != nil }

// StartAudit asynchronously starts an audit workflow. It is fire-and-forget by
// design: audit logging must never block or fail API responses.
func (m *Manager) StartAudit(input AuditEvent) {
	if m == nil || !m.cfg.TemporalEnabled {
		return
	}
	c := m.client
	if c == nil {
		return
	}
	if input.EventID == "" {
		input.EventID = "audit_" + uuid.NewString()
	}
	if input.CreatedAt.IsZero() {
		input.CreatedAt = time.Now().UTC()
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, err := c.ExecuteWorkflow(ctx, client.StartWorkflowOptions{
			ID:        "audit/" + input.EventID,
			TaskQueue: m.cfg.TemporalTaskQueue,
		}, AuditWorkflow, input)
		if err != nil {
			log.Printf("[temporal] start audit workflow failed: %v", err)
		}
	}()
}

func (m *Manager) Close() {
	if m.client != nil {
		m.client.Close()
	}
}

// ClickHouse returns a driver connection for reuse by the Temporal activities.
func (m *Manager) ClickHouse() driver.Conn { return m.ch }

var _ = uuid.NewString

// Package analytics buffers request metrics into ClickHouse and serves the
// analytics overview contract used by the BunBase console.
package analytics

import (
	"context"
	"errors"
	"log"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/ClickHouse/clickhouse-go/v2/lib/driver"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/apperr"
)

type Window string

const (
	Window15m Window = "15m"
	Window1h  Window = "1h"
	Window24h Window = "24h"
	Window7d  Window = "7d"
)

type windowConfig struct {
	ms       int64
	stepMs   int64
	queryUnit string // "minute" | "hour"
}

var windows = map[Window]windowConfig{
	Window15m: {ms: 15 * 60_000, stepMs: 60_000, queryUnit: "minute"},
	Window1h:  {ms: 60 * 60_000, stepMs: 5 * 60_000, queryUnit: "minute"},
	Window24h: {ms: 24 * 60 * 60_000, stepMs: 60 * 60_000, queryUnit: "hour"},
	Window7d:  {ms: 7 * 24 * 60 * 60_000, stepMs: 6 * 60 * 60_000, queryUnit: "hour"},
}

func ParseWindow(raw string) (Window, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return Window1h, nil
	}
	w := Window(raw)
	if _, ok := windows[w]; !ok {
		return "", apperr.BadRequest("window must be one of: 15m, 1h, 24h, 7d", "INVALID_WINDOW")
	}
	return w, nil
}

type RequestMetricInput struct {
	ProjectID  string
	Method     string
	Path       string
	Route      string
	StatusCode int
	DurationMs int
	CreatedAt  time.Time
}

type pendingMetric struct {
	RequestMetricInput
}

type SeriesPoint struct {
	Timestamp    string  `json:"timestamp"`
	Requests     int64   `json:"requests"`
	Errors       int64   `json:"errors"`
	AvgLatencyMs float64 `json:"avgLatencyMs"`
}

type EndpointRow struct {
	Method       string  `json:"method"`
	Path         string  `json:"path"`
	Requests     int64   `json:"requests"`
	Errors       int64   `json:"errors"`
	AvgLatencyMs float64 `json:"avgLatencyMs"`
}

type StatusCount struct {
	Status int `json:"status"`
	Count  int64 `json:"count"`
}

type RecentError struct {
	Method     string `json:"method"`
	Path       string `json:"path"`
	Status     int    `json:"status"`
	DurationMs int    `json:"durationMs"`
	CreatedAt  string `json:"createdAt"`
}

type Overview struct {
	Window              Window        `json:"window"`
	WindowMs            int64         `json:"windowMs"`
	Requests            int64         `json:"requests"`
	Errors              int64         `json:"errors"`
	ErrorRate           float64       `json:"errorRate"`
	AvgLatencyMs        float64       `json:"avgLatencyMs"`
	P95LatencyMs        float64       `json:"p95LatencyMs"`
	ActiveConnections   int           `json:"activeConnections"`
	ActiveSubscriptions int           `json:"activeSubscriptions"`
	Series              []SeriesPoint `json:"series"`
	Endpoints           []EndpointRow `json:"endpoints"`
	StatusCodes         []StatusCount `json:"statusCodes"`
	RecentErrors        []RecentError `json:"recentErrors"`
}

const (
	maxBuffer    = 1000
	clickhouseTbl = "bunbase_analytics.request_metrics"
)

type Service struct {
	ch        driver.Conn
	chEnabled bool
	pg        *pgxpool.Pool

	mu      sync.Mutex
	pending []pendingMetric

	statsFn func(projectID string) (connections int, subscriptions int)
}

func New(pg *pgxpool.Pool, addr, database, user, password string) *Service {
	s := &Service{pg: pg}
	opts := &clickhouse.Options{
		Addr: []string{addr},
		Auth: clickhouse.Auth{
			Database: database,
			Username: user,
			Password: password,
		},
		DialTimeout: 3 * time.Second,
	}
	conn, err := clickhouse.Open(opts)
	if err != nil {
		log.Printf("[analytics] ClickHouse open failed (%v); falling back to PostgreSQL request_metrics", err)
	} else {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		err = conn.Ping(ctx)
		cancel()
		if err != nil {
			log.Printf("[analytics] ClickHouse ping failed (%v); falling back to PostgreSQL", err)
			_ = conn.Close()
		} else {
			s.ch = conn
			s.chEnabled = true
			log.Printf("[analytics] ClickHouse request metrics enabled at %s", addr)
		}
	}
	return s
}

func (s *Service) SetStatsFunc(fn func(projectID string) (int, int)) { s.statsFn = fn }

// Healthy reports whether ClickHouse is connected (best-effort ping).
func (s *Service) Healthy() bool {
	if !s.chEnabled || s.ch == nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	return s.ch.Ping(ctx) == nil
}

func (s *Service) Close() {
	if s.ch != nil {
		_ = s.ch.Close()
	}
}

func (s *Service) Record(input RequestMetricInput) {
	if input.CreatedAt.IsZero() {
		input.CreatedAt = time.Now().UTC()
	}
	s.mu.Lock()
	if len(s.pending) >= maxBuffer {
		drop := len(s.pending) - maxBuffer + 1
		s.pending = s.pending[drop:]
	}
	s.pending = append(s.pending, pendingMetric{RequestMetricInput: input})
	s.mu.Unlock()
}

// StartFlusher runs the periodic batch flush (every 750 ms like the Bun backend).
func (s *Service) StartFlusher(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(750 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.FlushOnce(ctx)
			}
		}
	}()
}

func (s *Service) takeBatch() []pendingMetric {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.pending) == 0 {
		return nil
	}
	n := len(s.pending)
	if n > 200 {
		n = 200
	}
	batch := make([]pendingMetric, n)
	copy(batch, s.pending[:n])
	s.pending = s.pending[n:]
	return batch
}

func (s *Service) FlushOnce(ctx context.Context) {
	for {
		batch := s.takeBatch()
		if len(batch) == 0 {
			return
		}
		s.writeBatch(ctx, batch)
	}
}

func (s *Service) writeBatch(ctx context.Context, batch []pendingMetric) {
	if s.chEnabled && s.ch != nil {
		if err := s.writeClickHouse(ctx, batch); err == nil {
			return
		} else {
			log.Printf("[analytics] ClickHouse batch insert failed (%v); falling back to PostgreSQL", err)
		}
	}
	s.writePostgres(ctx, batch)
}

func (s *Service) writeClickHouse(ctx context.Context, batch []pendingMetric) error {
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	b, err := s.ch.PrepareBatch(cctx, "INSERT INTO "+clickhouseTbl+
		" (project_id, method, path, route, status_code, duration_ms, created_at)")
	if err != nil {
		return err
	}
	for _, m := range batch {
		if err := b.Append(
			m.ProjectID, m.Method, m.Path, m.Route,
			uint16(m.StatusCode), uint32(m.DurationMs), m.CreatedAt.UTC(),
		); err != nil {
			return err
		}
	}
	return b.Send()
}

func (s *Service) writePostgres(ctx context.Context, batch []pendingMetric) {
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	dropped := 0
	for _, m := range batch {
		_, err := s.pg.Exec(cctx, `
			insert into platform.request_metrics
				(project_id, method, path, route, status_code, duration_ms, created_at)
			values ($1,$2,$3,$4,$5,$6,$7)`,
			m.ProjectID, m.Method, m.Path, m.Route, m.StatusCode, m.DurationMs, m.CreatedAt.UTC())
		if err != nil {
			dropped++
		}
	}
	if dropped > 0 {
		log.Printf("[analytics] dropped %d metric(s) (project deleted or database unavailable)", dropped)
	}
}

func round(value float64, digits int) float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return 0
	}
	factor := math.Pow(10, float64(digits))
	return math.Round(value*factor) / factor
}

func (s *Service) Overview(ctx context.Context, projectID string, window Window) (*Overview, error) {
	cfg, ok := windows[window]
	if !ok {
		return nil, apperr.BadRequest("window must be one of: 15m, 1h, 24h, 7d", "INVALID_WINDOW")
	}
	now := time.Now().UnixMilli()
	endMs := ((now + cfg.stepMs - 1) / cfg.stepMs) * cfg.stepMs
	start := time.UnixMilli(endMs - cfg.ms).UTC()
	startMs := start.UnixMilli()
	steps := int(math.Max(1, float64(cfg.ms/cfg.stepMs)))

	series := make([]SeriesPoint, steps)
	for i := 0; i < steps; i++ {
		series[i] = SeriesPoint{Timestamp: time.UnixMilli(startMs + int64(i)*cfg.stepMs).UTC().Format("2006-01-02T15:04:05.000Z")}
	}
	totalsByBucket := make([]float64, steps)
	var totals struct {
		requests int64
		errors   int64
		avg      float64
		p95      float64
	}
	endpoints := []EndpointRow{}
	statusCodes := []StatusCount{}
	recentErrors := []RecentError{}

	var err error
	if s.chEnabled && s.ch != nil {
		err = s.queryClickHouse(ctx, projectID, window, start, startMs, cfg, series, totalsByBucket, &totals, &endpoints, &statusCodes, &recentErrors)
	} else {
		err = errors.New("clickhouse disabled")
	}
	if err != nil {
		if s.chEnabled {
			log.Printf("[analytics] ClickHouse overview query failed (%v); falling back to PostgreSQL", err)
		}
		if err2 := s.queryPostgres(ctx, projectID, window, start, cfg, series, totalsByBucket, &totals, &endpoints, &statusCodes, &recentErrors); err2 != nil {
			return nil, err2
		}
	}

	for i := 0; i < steps; i++ {
		if series[i].Requests > 0 {
			series[i].AvgLatencyMs = round(totalsByBucket[i]/float64(series[i].Requests), 2)
		}
	}

	conns, subs := 0, 0
	if s.statsFn != nil {
		conns, subs = s.statsFn(projectID)
	}
	errorRate := 0.0
	if totals.requests > 0 {
		errorRate = round(float64(totals.errors)/float64(totals.requests), 4)
	}
	return &Overview{
		Window:              window,
		WindowMs:            cfg.ms,
		Requests:            totals.requests,
		Errors:              totals.errors,
		ErrorRate:           errorRate,
		AvgLatencyMs:        round(totals.avg, 2),
		P95LatencyMs:        round(totals.p95, 2),
		ActiveConnections:   conns,
		ActiveSubscriptions: subs,
		Series:              series,
		Endpoints:           endpoints,
		StatusCodes:         statusCodes,
		RecentErrors:        recentErrors,
	}, nil
}

func (s *Service) queryClickHouse(
	ctx context.Context,
	projectID string,
	window Window,
	start time.Time,
	startMs int64,
	cfg windowConfig,
	series []SeriesPoint,
	totalsByBucket []float64,
	totals *struct {
		requests int64
		errors   int64
		avg      float64
		p95      float64
	},
	endpoints *[]EndpointRow,
	statusCodes *[]StatusCount,
	recentErrors *[]RecentError,
) error {
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	// Totals.
	row := s.ch.QueryRow(cctx, `
		SELECT count(), countIf(status_code >= 400),
		       coalesce(avg(duration_ms), 0), coalesce(quantile(0.95)(duration_ms), 0)
		FROM `+clickhouseTbl+`
		WHERE project_id = ? AND created_at >= ?`, projectID, start)
	var reqs, errs uint64
	if err := row.Scan(&reqs, &errs, &totals.avg, &totals.p95); err != nil {
		return err
	}
	totals.requests = int64(reqs)
	totals.errors = int64(errs)

	// Series buckets. Use startOfInterval-free truncation compatible with UTC.
	unitFn := "toStartOfMinute"
	if cfg.queryUnit == "hour" {
		unitFn = "toStartOfHour"
	}
	rows, err := s.ch.Query(cctx, `
		SELECT `+unitFn+`(created_at) AS bucket, count(), countIf(status_code >= 400), sum(duration_ms)
		FROM `+clickhouseTbl+`
		WHERE project_id = ? AND created_at >= ?
		GROUP BY bucket ORDER BY bucket ASC`, projectID, start)
	if err != nil {
		return err
	}
	for rows.Next() {
		var bucket time.Time
		var rCount, eCount, totalLatency uint64
		if err := rows.Scan(&bucket, &rCount, &eCount, &totalLatency); err != nil {
			rows.Close()
			return err
		}
		idx := int((bucket.UTC().UnixMilli() - startMs) / cfg.stepMs)
		if idx < 0 || idx >= len(series) {
			continue
		}
		series[idx].Requests += int64(rCount)
		series[idx].Errors += int64(eCount)
		totalsByBucket[idx] += float64(totalLatency)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	// Endpoint breakdown.
	epRows, err := s.ch.Query(cctx, `
		SELECT method, route, count(), countIf(status_code >= 400), coalesce(avg(duration_ms), 0)
		FROM `+clickhouseTbl+`
		WHERE project_id = ? AND created_at >= ?
		GROUP BY method, route
		ORDER BY count() DESC, method ASC, route ASC
		LIMIT 10`, projectID, start)
	if err != nil {
		return err
	}
	for epRows.Next() {
		var method, route string
		var rCount, eCount uint64
		var avg float64
		if err := epRows.Scan(&method, &route, &rCount, &eCount, &avg); err != nil {
			epRows.Close()
			return err
		}
		*endpoints = append(*endpoints, EndpointRow{
			Method: method, Path: route, Requests: int64(rCount), Errors: int64(eCount), AvgLatencyMs: round(avg, 2),
		})
	}
	if err := epRows.Err(); err != nil {
		epRows.Close()
		return err
	}
	epRows.Close()

	// Status code distribution.
	stRows, err := s.ch.Query(cctx, `
		SELECT status_code, count()
		FROM `+clickhouseTbl+`
		WHERE project_id = ? AND created_at >= ?
		GROUP BY status_code
		ORDER BY count() DESC, status_code ASC`, projectID, start)
	if err != nil {
		return err
	}
	for stRows.Next() {
		var status uint16
		var count uint64
		if err := stRows.Scan(&status, &count); err != nil {
			stRows.Close()
			return err
		}
		*statusCodes = append(*statusCodes, StatusCount{Status: int(status), Count: int64(count)})
	}
	if err := stRows.Err(); err != nil {
		stRows.Close()
		return err
	}
	stRows.Close()

	// Recent errors.
	erRows, err := s.ch.Query(cctx, `
		SELECT method, path, status_code, duration_ms, created_at
		FROM `+clickhouseTbl+`
		WHERE project_id = ? AND created_at >= ? AND status_code >= 400
		ORDER BY created_at DESC
		LIMIT 8`, projectID, start)
	if err != nil {
		return err
	}
	for erRows.Next() {
		var method, path string
		var status uint16
		var duration uint32
		var createdAt time.Time
		if err := erRows.Scan(&method, &path, &status, &duration, &createdAt); err != nil {
			erRows.Close()
			return err
		}
		*recentErrors = append(*recentErrors, RecentError{
			Method: method, Path: path, Status: int(status), DurationMs: int(duration),
			CreatedAt: createdAt.UTC().Format("2006-01-02T15:04:05.000Z"),
		})
	}
	if err := erRows.Err(); err != nil {
		erRows.Close()
		return err
	}
	erRows.Close()
	_ = window
	return nil
}

func (s *Service) queryPostgres(
	ctx context.Context,
	projectID string,
	window Window,
	start time.Time,
	cfg windowConfig,
	series []SeriesPoint,
	totalsByBucket []float64,
	totals *struct {
		requests int64
		errors   int64
		avg      float64
		p95      float64
	},
	endpoints *[]EndpointRow,
	statusCodes *[]StatusCount,
	recentErrors *[]RecentError,
) error {
	cctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	startIso := start.UTC().Format(time.RFC3339Nano)

	err := s.pg.QueryRow(cctx, `
		select
			count(*)::int as requests,
			count(*) filter (where status_code >= 400)::int as errors,
			coalesce(avg(duration_ms), 0)::float as avg_latency_ms,
			coalesce(percentile_cont(0.95) within group (order by duration_ms), 0)::float as p95_latency_ms
		from platform.request_metrics
		where project_id = $1 and created_at >= $2::timestamptz`, projectID, startIso).
		Scan(&totals.requests, &totals.errors, &totals.avg, &totals.p95)
	if err != nil {
		return err
	}

	// date_trunc accepts a parameter in Postgres; pass the unit explicitly selected.
	var seriesRows pgxRows
	query := `
		select date_trunc('minute', created_at) as bucket,
			count(*)::int as requests,
			count(*) filter (where status_code >= 400)::int as errors,
			coalesce(sum(duration_ms), 0)::bigint as total_latency_ms
		from platform.request_metrics
		where project_id = $1 and created_at >= $2::timestamptz
		group by 1 order by 1 asc`
	if cfg.queryUnit == "hour" {
		query = `
		select date_trunc('hour', created_at) as bucket,
			count(*)::int as requests,
			count(*) filter (where status_code >= 400)::int as errors,
			coalesce(sum(duration_ms), 0)::bigint as total_latency_ms
		from platform.request_metrics
		where project_id = $1 and created_at >= $2::timestamptz
		group by 1 order by 1 asc`
	}
	rows, err := s.pg.Query(cctx, query, projectID, startIso)
	if err != nil {
		return err
	}
	for rows.Next() {
		var bucket time.Time
		var rCount, eCount int64
		var totalLatency int64
		if err := rows.Scan(&bucket, &rCount, &eCount, &totalLatency); err != nil {
			rows.Close()
			return err
		}
		idx := int((bucket.UTC().UnixMilli() - start.UnixMilli()) / cfg.stepMs)
		if idx < 0 || idx >= len(series) {
			continue
		}
		series[idx].Requests += rCount
		series[idx].Errors += eCount
		totalsByBucket[idx] += float64(totalLatency)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	_ = seriesRows

	epRows, err := s.pg.Query(cctx, `
		select method, route as path,
			count(*)::int as requests,
			count(*) filter (where status_code >= 400)::int as errors,
			coalesce(avg(duration_ms), 0)::float as avg_latency_ms
		from platform.request_metrics
		where project_id = $1 and created_at >= $2::timestamptz
		group by method, route
		order by requests desc, method asc, route asc
		limit 10`, projectID, startIso)
	if err != nil {
		return err
	}
	for epRows.Next() {
		var method, path string
		var rCount, eCount int64
		var avg float64
		if err := epRows.Scan(&method, &path, &rCount, &eCount, &avg); err != nil {
			epRows.Close()
			return err
		}
		*endpoints = append(*endpoints, EndpointRow{Method: method, Path: path, Requests: rCount, Errors: eCount, AvgLatencyMs: round(avg, 2)})
	}
	if err := epRows.Err(); err != nil {
		epRows.Close()
		return err
	}
	epRows.Close()

	stRows, err := s.pg.Query(cctx, `
		select status_code, count(*)::int as count
		from platform.request_metrics
		where project_id = $1 and created_at >= $2::timestamptz
		group by status_code
		order by count desc, status_code asc`, projectID, startIso)
	if err != nil {
		return err
	}
	for stRows.Next() {
		var status int
		var count int64
		if err := stRows.Scan(&status, &count); err != nil {
			stRows.Close()
			return err
		}
		*statusCodes = append(*statusCodes, StatusCount{Status: status, Count: count})
	}
	if err := stRows.Err(); err != nil {
		stRows.Close()
		return err
	}
	stRows.Close()

	erRows, err := s.pg.Query(cctx, `
		select method, path, status_code, duration_ms, created_at
		from platform.request_metrics
		where project_id = $1 and created_at >= $2::timestamptz and status_code >= 400
		order by created_at desc
		limit 8`, projectID, startIso)
	if err != nil {
		return err
	}
	for erRows.Next() {
		var method, path string
		var status, duration int
		var createdAt time.Time
		if err := erRows.Scan(&method, &path, &status, &duration, &createdAt); err != nil {
			erRows.Close()
			return err
		}
		*recentErrors = append(*recentErrors, RecentError{
			Method: method, Path: path, Status: status, DurationMs: duration,
			CreatedAt: createdAt.UTC().Format("2006-01-02T15:04:05.000Z"),
		})
	}
	if err := erRows.Err(); err != nil {
		erRows.Close()
		return err
	}
	erRows.Close()
	_ = window
	return nil
}

// pgxRows is a tiny placeholder interface kept to avoid importing pgx types in
// signatures while keeping the code self-documenting.
type pgxRows = interface{}

-- ClickHouse analytics schema for the Go backend.
-- Request metrics are buffered in-process and inserted in batches every ~750 ms.

CREATE DATABASE IF NOT EXISTS bunbase_analytics;

CREATE TABLE IF NOT EXISTS bunbase_analytics.request_metrics
(
    project_id  LowCardinality(String),
    method      LowCardinality(String),
    path        String,
    route       String,
    status_code UInt16,
    duration_ms UInt32,
    created_at  DateTime64(3, 'UTC')
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(created_at)
ORDER BY (project_id, created_at)
TTL toDateTime(created_at) + INTERVAL 90 DAY;

-- Durable analytics event log mirrored from the outbox (optional audit trail).
CREATE TABLE IF NOT EXISTS bunbase_analytics.events
(
    event_id   String,
    project_id String,
    channel    String,
    event_type String,
    payload    String,
    created_at DateTime64(3, 'UTC')
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(created_at)
ORDER BY (project_id, created_at, event_id)
TTL toDateTime(created_at) + INTERVAL 90 DAY;

-- Request metrics powering the console Analytics / Usage pages.
-- Rows are written by the API request lifecycle hook and are control-plane data
-- (scoped by project_id, but not tenant-accessible through project_data RLS).

CREATE TABLE IF NOT EXISTS platform.request_metrics (
  id          bigserial PRIMARY KEY,
  project_id  text NOT NULL REFERENCES platform.projects(id) ON DELETE CASCADE,
  method      text NOT NULL,
  path        text NOT NULL,
  route       text NOT NULL,
  status_code integer NOT NULL,
  duration_ms integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS request_metrics_project_time_idx
  ON platform.request_metrics (project_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON platform.request_metrics TO bunbase_app;
GRANT USAGE, SELECT ON SEQUENCE platform.request_metrics_id_seq TO bunbase_app;

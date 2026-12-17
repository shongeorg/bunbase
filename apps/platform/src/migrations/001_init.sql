-- BunBase initial schema (project.md)
-- Two logical schemas:
--   platform      -> control plane (accounts, workspaces, projects, keys, rules, usage, outbox)
--   project_data  -> tenant data plane (collections, documents, realtime_nodes, project_users)

CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS project_data;

-- Non-superuser runtime role: RLS is bypassed by superusers/owners unless FORCE is set,
-- so the application connects as this role. Password is for local development; override in prod.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bunbase_app') THEN
    CREATE ROLE bunbase_app LOGIN PASSWORD 'bunbase_app'
      NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- platform schema (control plane)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS platform.accounts (
  id            text PRIMARY KEY,
  email         text NOT NULL,
  name          text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_lower_idx ON platform.accounts (lower(email));

CREATE TABLE IF NOT EXISTS platform.refresh_tokens (
  id         text PRIMARY KEY,
  account_id text NOT NULL REFERENCES platform.accounts(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_tokens_account_idx ON platform.refresh_tokens (account_id);

CREATE TABLE IF NOT EXISTS platform.workspaces (
  id         text PRIMARY KEY,
  account_id text NOT NULL REFERENCES platform.accounts(id) ON DELETE CASCADE,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workspaces_account_idx ON platform.workspaces (account_id);

CREATE TABLE IF NOT EXISTS platform.projects (
  id           text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES platform.workspaces(id) ON DELETE CASCADE,
  name         text NOT NULL,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projects_workspace_idx ON platform.projects (workspace_id);

CREATE TABLE IF NOT EXISTS platform.api_keys (
  id            text PRIMARY KEY,
  project_id    text NOT NULL REFERENCES platform.projects(id) ON DELETE CASCADE,
  type          text NOT NULL CHECK (type IN ('public', 'secret')),
  name          text NOT NULL DEFAULT 'default',
  key_prefix    text NOT NULL,
  key_hash      text NOT NULL UNIQUE,
  -- Public keys are not secrets and are returned in project overview/console.
  -- Secret keys are never stored in plaintext (only key_hash), shown once at creation.
  public_value  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_project_idx ON platform.api_keys (project_id);

CREATE TABLE IF NOT EXISTS platform.security_rules (
  project_id      text PRIMARY KEY REFERENCES platform.projects(id) ON DELETE CASCADE,
  draft_rules     jsonb NOT NULL DEFAULT '{}'::jsonb,
  published_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  version         integer NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz
);

CREATE TABLE IF NOT EXISTS platform.billing_usage (
  id          bigserial PRIMARY KEY,
  project_id  text NOT NULL REFERENCES platform.projects(id) ON DELETE CASCADE,
  metric      text NOT NULL,
  quantity    numeric NOT NULL DEFAULT 0,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_usage_project_time_idx
  ON platform.billing_usage (project_id, recorded_at DESC);

-- Transactional outbox: written in the same PostgreSQL transaction as the data change.
-- A relay publishes unpublished rows to Kafka at-least-once and marks published_at.
CREATE TABLE IF NOT EXISTS platform.outbox_events (
  id           bigserial PRIMARY KEY,
  event_id     text NOT NULL UNIQUE,
  project_id   text NOT NULL,
  topic        text NOT NULL,
  event_type   text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts     integer NOT NULL DEFAULT 0,
  last_error   text
);
CREATE INDEX IF NOT EXISTS outbox_unpublished_idx
  ON platform.outbox_events (id) WHERE published_at IS NULL;

-- ---------------------------------------------------------------------------
-- project_data schema (tenant data plane)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS project_data.collections (
  id         text PRIMARY KEY,
  project_id text NOT NULL REFERENCES platform.projects(id) ON DELETE CASCADE,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS project_data.documents (
  id          text NOT NULL,
  project_id  text NOT NULL REFERENCES platform.projects(id) ON DELETE CASCADE,
  collection  text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, collection, id)
);
CREATE INDEX IF NOT EXISTS documents_collection_created_idx
  ON project_data.documents (project_id, collection, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS documents_data_gin_idx
  ON project_data.documents USING GIN (data jsonb_path_ops);

CREATE TABLE IF NOT EXISTS project_data.realtime_nodes (
  project_id text NOT NULL REFERENCES platform.projects(id) ON DELETE CASCADE,
  path       text NOT NULL,
  value      jsonb,
  version    integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, path)
);

CREATE TABLE IF NOT EXISTS project_data.project_users (
  id            text PRIMARY KEY,
  project_id    text NOT NULL REFERENCES platform.projects(id) ON DELETE CASCADE,
  email         text NOT NULL,
  password_hash text NOT NULL,
  data          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS project_users_email_lower_idx
  ON project_data.project_users (project_id, lower(email));

-- ---------------------------------------------------------------------------
-- Row-Level Security: every tenant row carries project_id and is only visible
-- when app.project_id is set for the current transaction (set_config(..., true)).
-- ---------------------------------------------------------------------------

ALTER TABLE project_data.collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_data.collections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_data.collections;
CREATE POLICY tenant_isolation ON project_data.collections
  USING (project_id = current_setting('app.project_id', true))
  WITH CHECK (project_id = current_setting('app.project_id', true));

ALTER TABLE project_data.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_data.documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_data.documents;
CREATE POLICY tenant_isolation ON project_data.documents
  USING (project_id = current_setting('app.project_id', true))
  WITH CHECK (project_id = current_setting('app.project_id', true));

ALTER TABLE project_data.realtime_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_data.realtime_nodes FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_data.realtime_nodes;
CREATE POLICY tenant_isolation ON project_data.realtime_nodes
  USING (project_id = current_setting('app.project_id', true))
  WITH CHECK (project_id = current_setting('app.project_id', true));

ALTER TABLE project_data.project_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_data.project_users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON project_data.project_users;
CREATE POLICY tenant_isolation ON project_data.project_users
  USING (project_id = current_setting('app.project_id', true))
  WITH CHECK (project_id = current_setting('app.project_id', true));

-- Runtime role privileges (no DDL rights; migrations run as the admin role).
GRANT USAGE ON SCHEMA platform, project_data TO bunbase_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA platform TO bunbase_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA project_data TO bunbase_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA platform TO bunbase_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA project_data TO bunbase_app;

-- name: ListCollections :many
SELECT * FROM project_data.collections WHERE project_id = $1 ORDER BY name ASC;

-- name: CreateCollection :one
INSERT INTO project_data.collections (id, project_id, name)
VALUES ($1, $2, $3)
ON CONFLICT (project_id, name) DO NOTHING
RETURNING *;

-- name: GetCollection :one
SELECT * FROM project_data.collections WHERE project_id = $1 AND name = $2 LIMIT 1;

-- name: DeleteCollectionDocuments :exec
DELETE FROM project_data.documents WHERE project_id = $1 AND collection = $2;

-- name: DeleteCollection :exec
DELETE FROM project_data.collections WHERE project_id = $1 AND name = $2;

-- name: AutoRegisterCollection :exec
INSERT INTO project_data.collections (id, project_id, name)
VALUES ($1, $2, $3)
ON CONFLICT (project_id, name) DO NOTHING;

-- name: InsertDocument :one
INSERT INTO project_data.documents (id, project_id, collection, data)
VALUES ($1, $2, $3, $4)
ON CONFLICT (project_id, collection, id) DO NOTHING
RETURNING *;

-- name: GetDocument :one
SELECT * FROM project_data.documents
WHERE project_id = $1 AND collection = $2 AND id = $3
LIMIT 1;

-- name: ListDocumentsDesc :many
SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_created_at
FROM project_data.documents
WHERE project_id = @project_id AND collection = @collection
  AND (sqlc.narg('cursor_created_at')::text IS NULL
       OR (created_at, id) < (sqlc.narg('cursor_created_at')::text::timestamptz, sqlc.narg('cursor_id')::text))
  AND (sqlc.narg('where_data')::text IS NULL
       OR data @> sqlc.narg('where_data')::text::jsonb)
ORDER BY created_at DESC, id DESC
LIMIT @limit_count;

-- name: ListDocumentsAsc :many
SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_created_at
FROM project_data.documents
WHERE project_id = @project_id AND collection = @collection
  AND (sqlc.narg('cursor_created_at')::text IS NULL
       OR (created_at, id) > (sqlc.narg('cursor_created_at')::text::timestamptz, sqlc.narg('cursor_id')::text))
  AND (sqlc.narg('where_data')::text IS NULL
       OR data @> sqlc.narg('where_data')::text::jsonb)
ORDER BY created_at ASC, id ASC
LIMIT @limit_count;

-- name: UpdateDocument :one
UPDATE project_data.documents
SET data = @data, version = version + 1, updated_at = now()
WHERE project_id = @project_id AND collection = @collection AND id = @id
RETURNING *;

-- name: DeleteDocument :exec
DELETE FROM project_data.documents
WHERE project_id = @project_id AND collection = @collection AND id = @id;

-- name: GetRealtimeNode :one
SELECT * FROM project_data.realtime_nodes
WHERE project_id = $1 AND path = $2
LIMIT 1;

-- name: UpsertRealtimeNode :one
INSERT INTO project_data.realtime_nodes (project_id, path, value, version)
VALUES (@project_id, @path, @value, 1)
ON CONFLICT (project_id, path) DO UPDATE
  SET value = excluded.value,
      version = project_data.realtime_nodes.version + 1,
      updated_at = now()
RETURNING *;

-- name: DeleteRealtimeNode :exec
DELETE FROM project_data.realtime_nodes WHERE project_id = $1 AND path = $2;

-- name: InsertOutboxEvent :exec
INSERT INTO platform.outbox_events (event_id, project_id, topic, event_type, payload)
VALUES ($1, $2, $3, $4, $5);

-- name: SelectUnpublishedOutbox :many
SELECT id, event_id, project_id, topic, event_type, payload, created_at
FROM platform.outbox_events
WHERE published_at IS NULL
ORDER BY id ASC
LIMIT $1
FOR UPDATE SKIP LOCKED;

-- name: MarkOutboxPublished :exec
UPDATE platform.outbox_events
SET published_at = now(), attempts = attempts + 1, last_error = NULL
WHERE id = ANY($1::bigint[]);

-- name: MarkOutboxFailed :exec
UPDATE platform.outbox_events
SET attempts = attempts + 1, last_error = $2
WHERE id = $1;

-- name: GetProjectUserByEmail :one
SELECT * FROM project_data.project_users
WHERE project_id = $1 AND lower(email) = lower($2)
LIMIT 1;

-- name: CreateProjectUser :one
INSERT INTO project_data.project_users (id, project_id, email, password_hash, data)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetProjectUserByID :one
SELECT * FROM project_data.project_users
WHERE project_id = $1 AND id = $2
LIMIT 1;

-- name: GetProjectUserSummary :one
SELECT id, email, data, created_at FROM project_data.project_users
WHERE project_id = $1 AND id = $2
LIMIT 1;

-- name: ListProjectUsers :many
SELECT id, email, data, created_at FROM project_data.project_users
WHERE project_id = $1
ORDER BY created_at DESC
LIMIT $2;

-- name: UpdateProjectUserData :one
UPDATE project_data.project_users
SET data = @data
WHERE project_id = @project_id AND id = @id
RETURNING id, email, data, created_at;

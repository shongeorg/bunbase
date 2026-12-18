-- name: ListWorkspacesByAccount :many
SELECT * FROM platform.workspaces WHERE account_id = $1 ORDER BY created_at ASC;

-- name: CreateWorkspace :one
INSERT INTO platform.workspaces (id, account_id, name)
VALUES ($1, $2, $3)
RETURNING *;

-- name: GetWorkspaceOwned :one
SELECT * FROM platform.workspaces WHERE id = $1 AND account_id = $2 LIMIT 1;

-- name: ListProjectsByWorkspace :many
SELECT p.* FROM platform.projects p
JOIN platform.workspaces w ON w.id = p.workspace_id
WHERE p.workspace_id = $1 AND w.account_id = $2
ORDER BY p.created_at ASC;

-- name: CreateProject :one
INSERT INTO platform.projects (id, workspace_id, name)
VALUES ($1, $2, $3)
RETURNING *;

-- name: InsertSecurityRules :exec
INSERT INTO platform.security_rules (project_id, draft_rules, published_rules, version)
VALUES ($1, $2, $3, 0)
ON CONFLICT (project_id) DO NOTHING;

-- name: InsertAPIKey :exec
INSERT INTO platform.api_keys (id, project_id, type, name, key_prefix, key_hash, public_value)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: GetProjectOwned :one
SELECT p.* FROM platform.projects p
JOIN platform.workspaces w ON w.id = p.workspace_id
WHERE p.id = $1 AND w.account_id = $2
LIMIT 1;

-- name: ProjectDataStats :one
SELECT
  (SELECT count(*)::int FROM project_data.collections c WHERE c.project_id = $1) AS collections,
  (SELECT count(*)::int FROM project_data.documents d WHERE d.project_id = $1) AS documents,
  (SELECT count(*)::int FROM project_data.realtime_nodes r WHERE r.project_id = $1) AS realtime_nodes;

-- name: ListPublicKeys :many
SELECT id, name, public_value, created_at FROM platform.api_keys
WHERE project_id = $1 AND type = 'public' AND revoked_at IS NULL
ORDER BY created_at ASC;

-- name: ListApiKeys :many
SELECT * FROM platform.api_keys WHERE project_id = $1 ORDER BY created_at ASC;

-- name: CountActiveAPIKeys :one
SELECT count(*)::int AS api_keys FROM platform.api_keys
WHERE project_id = $1 AND revoked_at IS NULL;

-- name: GetApiKeyForResolve :one
SELECT k.id, k.type, k.project_id, p.workspace_id, p.status, w.account_id
FROM platform.api_keys k
JOIN platform.projects p ON p.id = k.project_id
JOIN platform.workspaces w ON w.id = p.workspace_id
WHERE k.key_hash = $1 AND k.revoked_at IS NULL
LIMIT 1;

-- name: RevokeApiKey :execrows
UPDATE platform.api_keys SET revoked_at = now()
WHERE id = $1 AND project_id = $2 AND revoked_at IS NULL;

-- name: TouchAPIKeyLastUsed :exec
UPDATE platform.api_keys SET last_used_at = now() WHERE id = $1;

-- name: DeleteProject :exec
DELETE FROM platform.projects WHERE id = $1;

-- name: EnsureRulesRow :exec
INSERT INTO platform.security_rules (project_id, draft_rules, published_rules, version)
VALUES ($1, $2, $3, 0)
ON CONFLICT (project_id) DO NOTHING;

-- name: GetRules :one
SELECT * FROM platform.security_rules WHERE project_id = $1 LIMIT 1;

-- name: SaveDraftRules :one
UPDATE platform.security_rules
SET draft_rules = $2, updated_at = now()
WHERE project_id = $1
RETURNING *;

-- name: PublishRules :one
UPDATE platform.security_rules
SET published_rules = draft_rules,
    version = version + 1,
    published_at = now(),
    updated_at = now()
WHERE project_id = $1
RETURNING *;

-- name: GetPublishedRules :one
SELECT published_rules FROM platform.security_rules WHERE project_id = $1 LIMIT 1;

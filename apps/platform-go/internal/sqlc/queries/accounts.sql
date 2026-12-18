-- name: CreateAccount :one
INSERT INTO platform.accounts (id, email, name, password_hash, role)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetAccountByEmail :one
SELECT * FROM platform.accounts WHERE lower(email) = lower($1) LIMIT 1;

-- name: GetAccountByID :one
SELECT * FROM platform.accounts WHERE id = $1 LIMIT 1;

-- name: InsertRefreshToken :exec
INSERT INTO platform.refresh_tokens (id, account_id, token_hash, expires_at)
VALUES ($1, $2, $3, $4);

-- name: GetRefreshTokenWithAccount :one
SELECT rt.id AS token_id, rt.expires_at, rt.revoked_at,
       a.id, a.email, a.name, a.role, a.password_hash, a.created_at
FROM platform.refresh_tokens rt
JOIN platform.accounts a ON a.id = rt.account_id
WHERE rt.token_hash = $1
LIMIT 1;

-- name: RevokeRefreshTokenByID :exec
UPDATE platform.refresh_tokens SET revoked_at = now() WHERE id = $1;

-- name: RevokeRefreshTokenByHash :exec
UPDATE platform.refresh_tokens SET revoked_at = now()
WHERE token_hash = $1 AND revoked_at IS NULL;

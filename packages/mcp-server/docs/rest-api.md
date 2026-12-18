# BunBase REST + WebSocket API cheat sheet

Base URL: Bun backend `http://localhost:3000` or Go backend `http://localhost:3100`.
Every SDK method maps 1:1 to these endpoints. Error envelope: `{ "error": { "code", "message", "details"? } }`.

## Service

| Method & path | Auth | Description |
|---|---|---|
| `GET /` | none | `{ name, version, docs }` |
| `GET /health` | none | `{ status: "ok"\|"degraded", services: { postgres, redis, kafka }, timestamp }` (+ Go: `runtime`, `backends`) |
| `GET /metrics` | none (Go) | Prometheus metrics |

## Platform auth (control plane)

| Method & path | Auth | Description |
|---|---|---|
| `POST /v1/auth/signup` | none | `{ email, password, name? }` → `AuthSession` |
| `POST /v1/auth/signin` | none | `{ email, password }` → `AuthSession` + `Set-Cookie: bb_refresh` |
| `POST /v1/auth/refresh` | `bb_refresh` cookie | new access token, rotated refresh cookie |
| `POST /v1/auth/signout` | cookie/bearer | clears session/cookie |
| `GET /v1/auth/me` | platform Bearer | `{ account }` |

Access token returned in JSON; keep in memory. Refresh token only in HttpOnly cookie `bb_refresh`
(`Path=/v1/auth`, `SameSite=Lax`, `Secure` in production).

## Workspaces / projects / keys (platform Bearer)

| Method & path | Description |
|---|---|
| `GET /v1/workspaces` | list workspaces |
| `POST /v1/workspaces` | `{ name }` → workspace |
| `GET /v1/workspaces/:workspaceId/projects` | list projects |
| `POST /v1/workspaces/:workspaceId/projects` | `{ name }` → `{ project, apiKeys: { public, secret } }` |
| `GET /v1/projects/:projectId` | overview + stats + public keys |
| `DELETE /v1/projects/:projectId` | delete project & data (204) |
| `GET /v1/projects/:projectId/api-keys` | list keys (no plaintext) |
| `POST /v1/projects/:projectId/api-keys` | `{ type: "public"\|"secret", name? }` → key shown once |
| `DELETE /v1/projects/:projectId/api-keys/:keyId` | revoke key (204) |
| `GET /v1/projects/:projectId/collections` | list collections |
| `POST /v1/projects/:projectId/collections` | `{ name }` → collection |
| `DELETE /v1/projects/:projectId/collections/:collection` | delete collection (204) |
| `GET /v1/projects/:projectId/rules` | `{ draft, published, version, ... }` |
| `PUT /v1/projects/:projectId/rules` | save draft `{ rules }` (validates) |
| `POST /v1/projects/:projectId/rules/publish` | publish draft (version+1) |
| `POST /v1/projects/:projectId/rules/test` | simulate a rule (`action`, `collection`/`path`, `auth`, `document`, `requestData`) |
| `GET /v1/projects/:projectId/auth/users?limit=` | list project end-users (owner-only) |
| `PATCH /v1/projects/:projectId/auth/users/:userId` | `{ data }` merge profile/promote role (owner-only) |
| `GET /v1/projects/:projectId/analytics/overview?window=15m\|1h\|24h\|7d` | analytics overview (owner-only) |

## Project-user auth (data plane; `x-api-key: <public key>`)

| Method & path | Description |
|---|---|
| `POST /v1/projects/:projectId/auth/signup` | `{ email, password, data? }` → `ProjectUserSession`; `role` forced `customer` |
| `POST /v1/projects/:projectId/auth/signin` | `{ email, password }` → `ProjectUserSession` |
| `GET /v1/projects/:projectId/auth/me` | Bearer project-user JWT → `{ user }` |

## Documents & collections (data plane; `x-api-key` + optional Bearer JWT)

| Method & path | Description |
|---|---|
| `GET /v1/projects/:projectId/collections/:collection/documents?limit=&cursor=&order=&where=` | list (cursor pagination, JSONB containment `where`) |
| `POST /v1/projects/:projectId/collections/:collection/documents` | `{ id?, data }` → document |
| `GET /v1/projects/:projectId/collections/:collection/documents/:docId` | get document |
| `PATCH /v1/projects/:projectId/collections/:collection/documents/:docId` | shallow merge update |
| `PUT /v1/projects/:projectId/collections/:collection/documents/:docId` | replace document data |
| `DELETE /v1/projects/:projectId/collections/:collection/documents/:docId` | delete (204) |

Auth precedence: secret key or owned platform JWT bypasses rules; otherwise published Security
Rules are enforced (default deny → `403 RULE_DENIED`). Project JWT must match the project (`aud`).

## Realtime HTTP (data plane)

| Method & path | Description |
|---|---|
| `GET /v1/projects/:projectId/realtime/path/*` | get node `{ path, value, version, updatedAt, exists }` |
| `PUT /v1/projects/:projectId/realtime/path/*` | set node value |
| `PATCH /v1/projects/:projectId/realtime/path/*` | shallow merge node value |
| `DELETE /v1/projects/:projectId/realtime/path/*` | delete node (204) |

## WebSocket

`ws(s)://<host>/v1/projects/:projectId/realtime/ws?apiKey=<key>&token=<optional JWT>`

Client messages (JSON): `{ type: "ping" }`, `{ type: "subscribe", id?, subscription: "collection:products" }`,
`{ type: "subscribe", subscription: "path:/stock/**" }`, `{ type: "unsubscribe", subscription }`,
`{ type: "get"|"set"|"update"|"delete", id?, path, value? }`.
Server messages: `ack`/`result` replies with matching `id`, `snapshot`, and `event` messages:

```json
{
  "type": "event",
  "subscription": "collection:products",
  "channel": "collection:products",
  "eventId": "evt_...",
  "eventType": "document.created",
  "data": { "documentId": "...", "document": { ... } },
  "ts": 1760000000000
}
```

Event types: `document.created|updated|deleted`, `realtime.created|updated|deleted`. Delivery is
at-least-once (dedupe by `eventId`). Pipeline: DB + outbox same tx → Kafka (Bun) / NATS JetStream
(Go) → consumer dedupe in Redis/Dragonfly → Pub/Sub → WS gateways.

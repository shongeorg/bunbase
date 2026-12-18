# Backends: Bun (`:3000`) vs Go (`:3100`)

BunBase has two interchangeable implementations of the same REST/WS/JSON API:

| | Bun (legacy reference) | Go (current dev runtime) |
|---|---|---|
| Code | `apps/platform` (Elysia + TypeScript) | `apps/platform-go` (Go + gRPC) |
| HTTP | `http://localhost:3000` | `http://localhost:3100` |
| gRPC | — | `localhost:50051` |
| Database | PostgreSQL 17 (`platform.*`, `project_data.*`, RLS) | same schema/database |
| Cache / PubSub | Redis 7 | Dragonfly (`localhost:6380`, Redis-compatible) |
| Durable event log | Kafka `bunbase.events` | NATS JetStream (`BUNBASE_EVENTS`) |
| Analytics | PostgreSQL tables | ClickHouse (`localhost:19000` native, `18123` HTTP) with PostgreSQL fallback |
| Workflows | — | Temporal (`localhost:7233`, UI `:8233`) |
| Metrics / Traces | — | Prometheus (`:9090`), Grafana (`:3001`), OTel OTLP (`:4317`) |

## Contract compatibility

Apps, SDK clients and tests must not care which backend is running:

- Same endpoints, status codes, error envelope `{ error: { code, message, details? } }`, cursor
  pagination, 204 deletes, WebSocket protocol (`/v1/projects/:id/realtime/ws?apiKey=&token=`).
- Same rules engine (default deny, published rules only) and same token/cookie semantics
  (`bb_refresh` HttpOnly cookie on `/v1/auth`).
- `/health` keeps the compatible shape:
  `{ status, services: { postgres, redis, kafka }, timestamp }` where `redis` = Dragonfly and
  `kafka` = NATS JetStream. Go adds `runtime: "go"` and `backends: { dragonfly, nats, clickhouse,
  temporal }` without breaking `services`.

## Running the Go backend

```bash
# from repo root — start shared Postgres/Redis/Kafka plus Go-stack services
docker compose -f docker-compose.yml -f docker-compose.go.yml --profile go up -d --wait \
  nats dragonfly clickhouse temporal temporal-ui otel-collector prometheus grafana

cd apps/platform-go
go run ./cmd/migrate     # idempotent; same migrations + seed admin
go run ./cmd/server      # HTTP :3100, gRPC :50051
# or prebuild: go build -o bin/bunbase-server.exe ./cmd/server && ./bin/bunbase-server.exe
```

Key env vars (root `.env`): `GO_PORT=3100` (Bun keeps `PORT=3000`), `GRPC_PORT=50051`,
`DRAGONFLY_URL=redis://localhost:6380`, `NATS_URL=nats://localhost:4222`,
`CLICKHOUSE_ADDR=localhost:19000`, `TEMPORAL_ENABLED=true`, `TEMPORAL_HOST=localhost:7233`,
`OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317`, plus existing `DATABASE_URL`,
`APP_DATABASE_URL`, `JWT_SECRET`, `SEED_ADMIN_*`.

## Pointing the existing frontends at Go (no app code changes)

```bash
# demo console (Vite dev proxy /v1 + WS + /health -> :3100)
VITE_API_PROXY_TARGET=http://localhost:3100 bun run dev:console

# Astro EcoFlow storefront (server-side BUNBASE_API_URL + dev proxy -> :3100)
BUNBASE_API_URL=http://localhost:3100 bun run --cwd apps/ecoflow-store dev
```

Browser code keeps using same-origin `createClient()`; SSR scripts use
`createClient({ baseUrl: process.env.BUNBASE_API_URL ?? "http://localhost:3000" })`.

## Realtime pipeline in Go

1. Data write (HTTP or WS) inserts/updates the row and an `outbox_events` row in one PostgreSQL
   transaction through `withProject(projectId, tx)` (RLS enforced on `project_data.*`).
2. Outbox relay publishes to NATS JetStream (`bunbase.events.>`); JetStream stores the stream.
3. The consumer dedupes by `eventId` in Dragonfly, then publishes to Dragonfly Pub/Sub.
4. Each API instance with active WebSockets fans out events to subscribed clients.

## Troubleshooting

- `/health` showing degraded: check `services.postgres/redis/kafka` and `backends.*`. Go server
  logs `[nats]`, `[analytics]`, `[temporal]` prefixes.
- Analytics shows data but `backends.clickhouse=false`: ClickHouse wasn't reachable at boot — the
  server falls back to PostgreSQL; restart ClickHouse and the Go server.
- Migrations: `go run ./cmd/migrate` (Go) vs `bun run migrate` (Bun) are both idempotent on the same
  database. Never run the Go server against an unmigrated database.
- **Never stop dev servers or infra containers** during checks; restart only when config changed
  and verify `/health` immediately after.

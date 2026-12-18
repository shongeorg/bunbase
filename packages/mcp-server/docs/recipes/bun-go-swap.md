# Recipe: switch an existing app between the Bun and Go backends

No application code changes — both backends implement the same REST/WS/JSON contract.

```bash
# Bun backend on :3000 (legacy reference)
bun run dev

# Go backend on :3100 (current runtime)
docker compose -f docker-compose.yml -f docker-compose.go.yml --profile go up -d --wait \
  nats dragonfly clickhouse temporal temporal-ui otel-collector prometheus grafana
cd apps/platform-go && go run ./cmd/migrate && go run ./cmd/server

# Console -> Go
VITE_API_PROXY_TARGET=http://localhost:3100 bun run dev:console

# EcoFlow storefront -> Go
BUNBASE_API_URL=http://localhost:3100 bun run --cwd apps/ecoflow-store dev

# Scripts / SDK tests -> Go
API_URL=http://localhost:3100 bun test packages/sdk/test/sdk.integration.test.ts
API_URL=http://localhost:3100 bun run test:console:integration
```

Checklist for an app:
1. Browser SDK client uses `createClient()` with same-origin proxy (proxy target decides backend).
2. SSR/script clients read `BUNBASE_API_URL` (or explicit `baseUrl`) from env.
3. Tokens/keys in use belong to the same PostgreSQL database (Go reuses the Bun database, so
   existing projects, API keys, users, rules and data continue to work).
4. `/health` should report `status: "ok"` and `services: { postgres: true, redis: true, kafka: true }`
   (`redis` = Dragonfly, `kafka` = NATS in Go). Go also exposes `backends` for ClickHouse/Temporal.
5. Realtime works identically over `/v1/projects/:projectId/realtime/ws`; events flow through
   NATS JetStream + Dragonfly pub/sub on Go instead of Kafka + Redis.
6. Analytics overview keeps the same JSON shape; Go stores request metrics in ClickHouse (with
   PostgreSQL fallback) and live WS counts in Dragonfly.

Troubleshooting:
- `ECONNREFUSED` / proxy errors: backend not on the expected port, or proxy env not passed when the
  dev server started — restart the dev server with the env var set (`restart` is allowed when config
  changed; verify `/health` on both ports afterwards).
- Go `404`/`422` mismatch reports: compare the Bun route behavior in `apps/platform/src/routes` with
  `apps/platform-go/internal/httpapi`; errors use `{ error: { code, message, details? } }`.
- Never stop dev servers or infra containers just as cleanup; leave Bun/Vite/Astro/Go running.

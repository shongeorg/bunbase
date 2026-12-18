# AGENTS.md

## Repository state

- BunBase is a self-hosted BaaS (backend + thin SDK + React demo console). `mermaid-diagram.png` is the architecture diagram. Local specification files (`project.md`, `project2.md`) are gitignored and not part of the public repository.
- Working code:
  - `apps/platform` — legacy **modular monolith** (Elysia + pure TypeScript) with Docker infra in `docker-compose.yml` (PostgreSQL 17, Redis 7, Kafka 4.1 KRaft). Kept as reference; dev runtime moved to Go.
  - `apps/platform-go` — **Go backend rewrite** preserving the same REST/WS/JSON contracts (HTTP `:3100`, gRPC `:50051`): gRPC/Protobuf/Buf, NATS JetStream, Dragonfly, PostgreSQL + sqlc, ClickHouse, Temporal, OpenTelemetry, Prometheus, Grafana. Infra in `docker-compose.go.yml` + `deploy/go-stack/`; env vars (`GO_PORT`, `DRAGONFLY_URL`, `NATS_URL`, `CLICKHOUSE_ADDR`, `TEMPORAL_*`). Same DB/schema/migrations/seed as Bun; `/health` keeps compatible `services` and adds `backends`.
  - `packages/sdk` — `@bunbase/sdk`, thin TypeScript wrapper over the full REST + WebSocket API.
  - `apps/demo-frontend` — React 19 + **plain JavaScript (JSX)** + Vite + React Router + plain CSS demo console, talking only through `@bunbase/sdk`/REST/WS.
  - `apps/ecoflow-store` — Astro 7 SSR EcoFlow mini-shop (Ukrainian) + manager admin, talking only through `@bunbase/sdk`/REST/WS; proxies `/v1`/WS to `BUNBASE_API_URL`.
  - `tests/k6/api-load.js` — k6 load test against the real API.
- `README.md` documents architecture, setup, API, WebSocket protocol, Rules DSL, SDK, console and test commands. Read it before changing behavior.
- **Pure TypeScript for the backend** and **no ORM / heavy DB clients**: use Bun's native `SQL` and `RedisClient`. The console is plain JavaScript.

## Hard constraints (easy to violate by default)

- **Backend: Bun + pure TypeScript only**; Elysia is the HTTP/WS framework. Do not add Next.js/Express/Fastify or an ORM (Drizzle, Prisma, `pg`, `ioredis`, `node-redis`).
- PostgreSQL via `import { SQL } from "bun"`; Redis via `import { RedisClient } from "bun"`. Kafka uses `kafkajs` because Bun 1.4 has no native Kafka client.
- `@bunbase/sdk` must stay a thin wrapper: every SDK operation must also be reachable through the raw HTTP API. No mock API/data in functional paths; frontend talks only to BunBase REST/WS, never directly to Postgres/Redis/Kafka.
- Demo console stack (`apps/demo-frontend`): React + Vite + React Router + plain CSS (variables, `@layer`, container queries), **no TypeScript**, no Next.js, no Tailwind/SCSS/CSS-in-JS/Redux, no own backend. Dev Vite proxy `/v1` (ws: true) and `/health` → `http://localhost:3000` is dev tooling, not a backend.
- Storage roles: PostgreSQL is the primary multi-tenant DB; Redis = cache/rate limiting/presence/ephemeral fan-out; Kafka = durable event log. MongoDB/DynamoDB are experimental adapters only; Python + Pandas belongs only in a separate analytics worker.

## Invariants to preserve

- **Transactional Outbox**: a Postgres data write and its outbox row must be committed in the same transaction (`insertOutboxEvent(tx, ...)`); never write to Postgres then publish to Kafka directly. Pipeline: DB → Outbox → Kafka → Realtime consumer → Redis Pub/Sub → WS gateways. Redis Pub/Sub alone is not reliable delivery.
- **Security Rules Engine** (`apps/platform/src/lib/rules.ts`) has its own lexer/parser/AST evaluator; `eval` / `new Function` are forbidden. Default deny; publish only validated `published_rules`.
- Tenant isolation: every `project_data.*` row has `project_id`; RLS + `FORCE ROW LEVEL SECURITY` are enabled. Runtime uses non-superuser role `bunbase_app`; any query touching `project_data.*` must go through `withProject(projectId, tx)` (including counts/aggregates in `projects.service.ts`). Control plane uses `appSql` with ownership checks.
- Public API keys are not secrets; access is controlled by rules, JWT, and server-side checks. Secret keys are stored hashed only and must never be returned after initial creation. Secret key / project owner platform JWT bypasses rules by design.
- Platform auth: access token returned in JSON (client keeps it in memory); refresh token only in `bb_refresh` HttpOnly cookie (`Path=/v1/auth`, `SameSite=Lax`, `Secure` in production) with rotation on refresh. Never `localStorage`.
- Seed admin (local development only): `admin@bunbase.local` / `admin!123456` (env-overridable); `bun run migrate` runs migrations and seeds admin idempotently.

## Important implementation notes

- Bun auto-loads `.env` from the CWD. Run scripts from the repo root (`bun run dev`, `bun run migrate`, etc.); `apps/platform/package.json` scripts use `--env-file=../../.env` for running inside that package.
- Elysia route params at the same position must share one name (e.g. `:collection`, not `:name` alongside `:collection`).
- Bun SQL: `tx.json(obj)` in tagged templates; `tx.unsafe(text, params)` with `$1`. For JSONB containment filters, pass the object itself (not `JSON.stringify`) to `unsafe` params, otherwise it becomes a JSON string. `tx.array(ids, "int8")` for `bigint[]`.
- Elysia WS `message(ws, raw)` may receive a string, Uint8Array/Buffer, or already-parsed object — handled in `routes/realtime.routes.ts`.
- Realtime WS path: `/v1/projects/:projectId/realtime/ws?apiKey=...&token=...`; HTTP path uses `/v1/projects/:projectId/realtime/path/*`.
- Running infra containers and dev server should stay up; do not stop them as cleanup. Restart the API only when a code change requires it, then verify `/health` immediately.

## Important frontend/SDK notes

- Console session: access token only in memory (`@bunbase/sdk` client), refresh via HttpOnly `bb_refresh` cookie (`Path=/v1/auth`, `SameSite=Lax`, `Secure` in prod), single-flight auto-refresh on 401; only `bunbase.workspaceId` goes to `localStorage`, never tokens.
- Console tests: Bun Test preload `test/setup.js` registers happy-dom but restores Bun native `fetch`/`WebSocket` so live API integration tests work. Playwright dialogs stay in DOM when closed — select `dialog[open]` or unique `data-testid`; duplicate project links exist in sidebar and tabs — scope to `.project-tabs` / `.shell__sidebar`. Cover E2E runs serially with one shared browser context to keep session state across the 14 scenarios.
- Foreign-project console error is HTTP 404 `PROJECT_NOT_FOUND` exposed as `data-testid="project-access-error"` (no existence leak).
- k6 is not installed globally in this environment; run `tests/k6/api-load.js` via Docker `grafana/k6` if needed. Don't leave test data cleanup to teardown alone: tests create unique data and clean up project/temp docs where possible.

## Commands

- `bun run infra:up` — start Postgres/Redis/Kafka (`docker compose up -d --wait`)
- `bun run migrate` — migrations + admin seed
- `bun run dev` / `bun run start` — API on `PORT` (default 3000)
- `bun run dev:console` — Vite console on `http://localhost:5173` (proxies `/v1` + WS and `/health` to :3000)
- `bun run typecheck` — `bun check` (prefer over `tsc --noEmit`)
- `bun run test` — Rules Engine unit tests (`apps/platform/test/rules.test.ts`)
- `bun run test:sdk` / `bun run test:sdk:integration` — SDK unit / live integration tests (integration needs API on :3000)
- `bun run test:console` — console unit + component tests (Bun Test + RTL/happy-dom)
- `bun run test:console:integration` — console live API integration tests (needs API on :3000; override `API_URL`)
- `bun run test:console:e2e` — Playwright Chromium 14 scenarios (needs API; Vite auto-started/reused; `E2E_BASE_URL` override)
- `bun run lint:console` / `bun run build:console` — ESLint / Vite production build for console
- `bun run smoke` — E2E smoke (`apps/platform/test/smoke.ts`) against a running server; needs Docker infra and API up

## Next steps / backlog

- Analytics worker/Pandas, billing usage writes, microservice split.
- Realtime presence/replay, Kafka DLQ/retries/idempotent producer, richer queries, CORS config, PgBouncer.
- Keep `README.md` updated when adding routes, env vars, WS messages, rules syntax, SDK methods, console pages, or test scripts.

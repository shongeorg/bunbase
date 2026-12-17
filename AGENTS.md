# AGENTS.md

## Repository state

- BunBase is being implemented from `project.md` **only**; `project2.md` (React demo frontend/console) is currently out of scope. `mermaid-diagram.png` is the reference architecture diagram.
- Working code lives in `apps/platform` as a **modular monolith** (Elysia + TypeScript) with Docker infra in `docker-compose.yml` (PostgreSQL 17, Redis 7, Kafka 4.1 KRaft).
- `README.md` documents architecture, setup, API, WebSocket protocol, Rules DSL and current limitations. Read it before changing behavior.
- The user explicitly chose **pure TypeScript** (not plain JS as written in `project.md`) and **no ORM / heavy DB clients**: use Bun's native `SQL` and `RedisClient`.

## Hard constraints (easy to violate by default)

- **Bun + pure TypeScript only**; Elysia is the HTTP/WS framework. Do not add Next.js/Express/Fastify or an ORM (Drizzle, Prisma, `pg`, `ioredis`, `node-redis`).
- PostgreSQL via `import { SQL } from "bun"`; Redis via `import { RedisClient } from "bun"`. Kafka uses `kafkajs` because Bun 1.4 has no native Kafka client.
- `@bunbase/sdk` (when added) must be a thin wrapper: every SDK operation must also be reachable through the raw HTTP API. No mock API/data in functional paths; frontend talks only to BunBase REST/WS, never directly to Postgres/Redis/Kafka.
- Demo frontend stack when started: React + Vite + React Router + plain CSS (variables, `@layer`, container queries), no Tailwind/SCSS/CSS-in-JS/Redux.
- Storage roles: PostgreSQL is the primary multi-tenant DB; Redis = cache/rate limiting/presence/ephemeral fan-out; Kafka = durable event log. MongoDB/DynamoDB are experimental adapters only; Python + Pandas belongs only in a separate analytics worker.

## Invariants to preserve

- **Transactional Outbox**: a Postgres data write and its outbox row must be committed in the same transaction (`insertOutboxEvent(tx, ...)`); never write to Postgres then publish to Kafka directly. Pipeline: DB → Outbox → Kafka → Realtime consumer → Redis Pub/Sub → WS gateways. Redis Pub/Sub alone is not reliable delivery.
- **Security Rules Engine** (`apps/platform/src/lib/rules.ts`) has its own lexer/parser/AST evaluator; `eval` / `new Function` are forbidden. Default deny; publish only validated `published_rules`.
- Tenant isolation: every `project_data.*` row has `project_id`; RLS + `FORCE ROW LEVEL SECURITY` are enabled. Runtime uses non-superuser role `bunbase_app`; any query touching `project_data.*` must go through `withProject(projectId, tx)` (including counts/aggregates in `projects.service.ts`). Control plane uses `appSql` with ownership checks.
- Public API keys are not secrets; access is controlled by rules, JWT, and server-side checks. Secret keys are stored hashed only and must never be returned after initial creation. Secret key / project owner platform JWT bypasses rules by design.
- Platform auth: access token returned in JSON (client keeps it in memory); refresh token only in `bb_refresh` HttpOnly cookie (`Path=/v1/auth`, `SameSite=Lax`, `Secure` in production) with rotation on refresh. Never `localStorage`.
- Seed admin: `admin@bunbase.local` / `admin!123456` (env-overridable). `project.md`'s `afmin/admin!123456` is treated as a typo; `bun run migrate` runs migrations and seeds admin idempotently.

## Important implementation notes

- Bun auto-loads `.env` from the CWD. Run scripts from the repo root (`bun run dev`, `bun run migrate`, etc.); `apps/platform/package.json` scripts use `--env-file=../../.env` for running inside that package.
- Elysia route params at the same position must share one name (e.g. `:collection`, not `:name` alongside `:collection`).
- Bun SQL: `tx.json(obj)` in tagged templates; `tx.unsafe(text, params)` with `$1`. For JSONB containment filters, pass the object itself (not `JSON.stringify`) to `unsafe` params, otherwise it becomes a JSON string. `tx.array(ids, "int8")` for `bigint[]`.
- Elysia WS `message(ws, raw)` may receive a string, Uint8Array/Buffer, or already-parsed object — handled in `routes/realtime.routes.ts`.
- Realtime WS path: `/v1/projects/:projectId/realtime/ws?apiKey=...&token=...`; HTTP path uses `/v1/projects/:projectId/realtime/path/*`.
- Running infra containers and dev server should stay up; do not stop them as cleanup. Restart the API only when a code change requires it, then verify `/health` immediately.

## Commands

- `bun run infra:up` — start Postgres/Redis/Kafka (`docker compose up -d --wait`)
- `bun run migrate` — migrations + admin seed
- `bun run dev` / `bun run start` — API on `PORT` (default 3000)
- `bun run typecheck` — `bun check` (prefer over `tsc --noEmit`)
- `bun run test` — Rules Engine unit tests (`apps/platform/test/rules.test.ts`)
- `bun run smoke` — E2E smoke (`apps/platform/test/smoke.ts`) against a running server; needs Docker infra and API up

## Next steps / backlog

- `@bunbase/sdk`, React console (`project2.md`), analytics worker/Pandas, billing usage writes, microservice split.
- Realtime presence/replay, Kafka DLQ/retries/idempotent producer, richer queries, CORS config, k6 load tests, PgBouncer.
- Keep `README.md` updated when adding routes, env vars, WS messages, or rules syntax.

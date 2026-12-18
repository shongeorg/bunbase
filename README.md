# BunBase

**Self-hosted Backend-as-a-Service** — власна альтернатива Firebase: контрольна площина (акаунти, workspace, проєкти, API-ключі, Security Rules), площина даних (колекції, JSON-документи, Realtime Database, WebSocket) та надійний event-пайплайн **PostgreSQL Outbox → Kafka → Redis Pub/Sub → WebSocket**.

[![Bun](https://img.shields.io/badge/Bun-1.4%2B-000000?logo=bun&logoColor=white)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](https://redis.io)
[![Kafka](https://img.shields.io/badge/Kafka-4.1-231F20?logo=apachekafka&logoColor=white)](https://kafka.apache.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![License](https://img.shields.io/badge/license-not%20specified-lightgrey)](#ліцензія)

Репозиторій містить повний стек для локальної розробки та тестування:

- **`apps/platform`** — модульний моноліт (Elysia + чистий TypeScript): REST API, WebSocket, Security Rules Engine, Outbox → Kafka → Redis → WS пайплайн, RLS-ізоляція тенантів, аналітика;
- **`packages/sdk`** (`@bunbase/sdk`) — тонка TypeScript/JavaScript-обгортка над усім REST + WebSocket API (без моків; кожна операція доступна сирим HTTP);
- **`apps/demo-frontend`** — React 19 + JavaScript (JSX) + Vite + React Router + plain CSS demo-консоль, яка працює лише через `@bunbase/sdk`/REST/WS;
- **тести** — Bun Test unit/component/API integration, Playwright E2E (14 сценаріїв), smoke та k6 load-тест (`tests/k6/api-load.js`).

## Зміст

- [Можливості](#можливості)
- [Стек](#стек)
- [Архітектура](#архітектура)
- [Структура репозиторію](#структура-репозиторію)
- [Швидкий старт](#швидкий-старт)
- [Конфігурація (`.env`)](#конфігурація-env)
- [API](#api)
- [SDK (`@bunbase/sdk`)](#sdk-bunbasesdk)
- [Demo console (`apps/demo-frontend`)](#demo-console-appsdemo-frontend)
- [Security Rules Engine](#security-rules-engine)
- [Приклади запитів (curl)](#приклади-запитів-curl)
- [Тестування](#тестування)
- [Обмеження та наступні кроки](#що-поки-не-реалізовано--наступні-кроки)
- [Ліцензія](#ліцензія)

## Можливості

### Backend (`apps/platform`)

- **Control plane:** реєстрація/вхід платформених акаунтів, refresh-token rotation, workspace, проєкти, API-ключі (public/secret), керування Security Rules (draft → publish → simulator), аналітика використання.
- **Data plane:** CRUD JSON-документів у колекціях, курсорна пагінація (`limit`, `cursor`, `order`), фільтр `where` через JSONB containment, автоматичне створення колекції при першому записі.
- **Realtime Database:** HTTP `get/set/update/delete` для шляхів, WebSocket-підписки на колекції та шляхи, `snapshot` при підписці, `requestId`-кореляція, heartbeat/pong.
- **Security Rules Engine:** власний лексер, парсер і AST-інтерпретатор без `eval`/`new Function`; default deny; публікуються лише валідовані `published_rules`.
- **Надійна доставка подій:** транзакційний outbox у PostgreSQL → Kafka → Realtime consumer → Redis Pub/Sub → WebSocket gateways (at-least-once з дедуплікацією за `eventId`).
- **Ізоляція тенантів:** `project_id` у кожному tenant-рядку, `ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`, runtime-роль `bunbase_app` без `BYPASSRLS`, усі запити до tenant-даних через `withProject(projectId, tx)`.
- **Project auth:** кінцеві користувачі проєкту з JWT (`typ: "project_user"`, `aud: projectId`), контекст `auth` для правил.
- **Безпека ключів:** secret-ключі зберігаються лише як хеш і показуються один раз; public-ключі не є секретами — доступ контролюють правила, JWT і серверні перевірки.

### SDK (`packages/sdk`)

- Повне покриття REST API контрольної та data plane, `client.raw()` для довільних запитів.
- Access token лише в пам'яті клієнта; refresh через HttpOnly cookie `bb_refresh`; single-flight auto-refresh на 401.
- Realtime WebSocket-клієнт із reconnect, експоненційним backoff і автоматичним відновленням підписок.
- Нормалізовані помилки `BunBaseError` (`status`, `code`, `details`, `body`).

### Demo console (`apps/demo-frontend`)

- Database Explorer (колекції, документи, JSON editor, пагінація, `where`, режими доступу).
- Realtime Playground (WS connect/status, підписки, журнал подій, set/update/delete).
- Security Rules lab (draft/publish + симулятор), Authentication, API Keys, Usage/аналітика.
- API Playground (`client.raw()`) та ізольований SDK Demo.
- Access token тільки в пам'яті; у `localStorage` лише `bunbase.workspaceId`; жодних власних бекендів чи моків.

### Тестування та якість

- Bun Test unit + React Testing Library component тести (109 тестів).
- Live API integration тести (auth, проєкти, ключі, правила, документи, realtime, аналітика, чужі проєкти).
- Playwright E2E: 14 наскрізних сценаріїв консолі.
- Платформенний smoke (`outbox → Kafka → Redis → WS`) і k6 load-тест.

---

## Стек

| Шар | Технологія | Примітка |
|---|---|---|
| Runtime / HTTP / WS / тести | **Bun 1.4+**, TypeScript | Elysia як HTTP/WS-фреймворк, `bun test` |
| PostgreSQL | **PostgreSQL 17** (Docker) | `Bun.SQL` (`import { SQL } from "bun"`) — без ORM, Drizzle, `pg` |
| Redis | **Redis 7** (Docker) | нативний `RedisClient` з `"bun"` — без `ioredis`/`node-redis` |
| Kafka | **Apache Kafka 4.1** (KRaft, Docker) | `kafkajs` — єдина стороння runtime-залежність для messaging, бо в Bun 1.4 немає нативного Kafka-клієнта |
| Auth | argon2id (`Bun.password`), HS256 JWT (WebCrypto) | access token у відповіді, refresh token в HttpOnly cookie |
| SDK | `packages/sdk` (`@bunbase/sdk`) | TypeScript-обгортка над REST + WS, access token лише в пам'яті, auto-refresh на 401 |
| Demo console | **React 19 + JavaScript + Vite 6 + React Router 7 + plain CSS** | `apps/demo-frontend`; CSS variables, `@layer`, container queries, без Tailwind/SCSS/Redux |
| Тести | `bun test` (Rules, SDK, unit/component/API integration), Playwright, k6 | E2E сценарії консолі, load-тест у `tests/k6/` |

> Бекенд написаний **чистим TypeScript** без ORM та важких клієнтів БД; фронтенд-консоль — **чистим JavaScript** (JSX) без TypeScript.

---

## Архітектура

```
Frontend / SDK / curl
        │  REST + WebSocket
        ▼
┌──────────────────────────── apps/platform (Elysia) ────────────────────────────┐
│  Auth routes        Workspaces / Projects / API keys / Security Rules          │
│  Project-user auth  Collections / Documents (Security Rules Engine)            │
│  Realtime HTTP+WS   Outbox relay (Kafka producer)   Realtime consumer          │
└───────┬───────────────────────┬─────────────────────────────┬──────────────────┘
        │ Bun.SQL               │ Bun RedisClient             │ kafkajs
        ▼                       ▼                             ▼
┌───────────────┐        ┌──────────────┐            ┌────────────────────────┐
│  PostgreSQL   │        │    Redis     │            │         Kafka          │
│ platform.*    │        │ rate limit   │            │ topic bunbase.events   │
│ project_data.*│        │ dedupe       │            │ (partition key=project)│
│ RLS policies  │        │ Pub/Sub      │            └───────────▲────────────┘
└───────▲───────┘        └──────▲───────┘                        │
        │                       │ publish                        │ publish
        │  1 транзакція:        │                                │
        │  data + outbox        │                                │
        └──── outbox relay ─────┴──────────── consume ───────────┘
```

### Realtime-пайплайн

1. HTTP-запит або WS-повідомлення змінює документ/вузол у PostgreSQL **і в тій самій транзакції** пише рядок у `platform.outbox_events`.
2. Outbox relay (кожні 250 мс) забирає неопубліковані рядки з `FOR UPDATE SKIP LOCKED`, публікує їх у Kafka `bunbase.events` (ключ партиції = `project_id`) і виставляє `published_at`.
3. Realtime consumer (окрема consumer group на інстанс API) читає Kafka, перевіряє дублікати через Redis `SET NX EX` за `eventId`, публікує конверт у Redis-канал `bb:realtime:<projectId>`.
4. Кожен інстанс API тримає WebSocket-клієнтів; для проєктів з активними WS він підписаний на Redis-канал і робить fan-out підписаним клієнтам.

Якщо процес впаде між записом у БД і Kafka — outbox-рядок залишиться неопублікованим і relay відправить його після рестарту. Гарантія доставки — at-least-once; клієнти дедуплікують за `eventId`.

### Ізоляція тенантів

- `project_id` є в кожному tenant-рядку (`collections`, `documents`, `realtime_nodes`, `project_users`).
- На всіх таблицях `project_data.*` увімкнено `ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`; політика порівнює `project_id` з `current_setting('app.project_id', true)`.
- Runtime підключається роллю `bunbase_app` (не superuser, `NOBYPASSRLS`). Кожен запит до tenant-даних іде через `withProject(projectId, tx)`, який виконує `set_config('app.project_id', ..., true)` у транзакції.
- Міграції/seed працюють під admin-роллю `bunbase` через `DATABASE_URL`.
- Додатково: composite primary key `(project_id, collection, id)`, tenant-aware `WHERE project_id = ...`, composite/GIN-індекси, перевірка належності API-ключа проєкту та власника проєкту.

---

## Структура репозиторію

```
docker-compose.yml              # Postgres 17 + Redis 7 + Kafka 4.1 KRaft
.env.example / .env             # конфігурація
apps/platform/
  src/
    index.ts                    # bootstrap, start outbox relay + Kafka consumer, graceful shutdown
    app.ts                      # Elysia app + error handler
    config.ts                   # env
    db/
      client.ts                 # adminSql, appSql, withProject(), pingDatabase()
      migrate.ts                # запуск SQL-міграцій з src/migrations
      seed.ts                   # ідемпотентний seed адміна + workspace
    migrations/001_init.sql     # схеми platform/project_data, RLS, індекси, outbox
    infra/
      redis.ts                  # Bun RedisClient: rate limit, dedupe, Pub/Sub
      kafka.ts                  # kafkajs: producer, consumer, topic bootstrap
    lib/
      crypto.ts                 # argon2id, HS256 JWT, sha256, random tokens
      cookies.ts                # parse/build cookie
      rules.ts                  # Security Rules: lexer + parser + AST evaluator
      errors.ts, ids.ts
    services/
      auth.service.ts           # платформні акаунти, refresh rotation
      projects.service.ts       # workspace, project, API keys, overview
      rules.service.ts          # draft/publish/test, кеш опублікованих правил
      projectAuth.service.ts    # кінцеві користувачі проєкту (JWT)
      data.service.ts           # CRUD документів/вузлів, перевірка правил, outbox
      outbox.service.ts         # запис у outbox + relay → Kafka
      realtime.service.ts       # WS hub + Kafka consumer → Redis Pub/Sub
      requestAuth.ts            # platform JWT, API key, project-user JWT, rate limit
    routes/                     # Elysia-роути
  test/
    rules.test.ts               # unit-тести Rules Engine
    smoke.ts                    # E2E smoke: REST + rules + outbox→Kafka→Redis→WS
packages/sdk/
  src/                          # client.ts, realtime.ts, errors.ts, types.ts, index.ts (@bunbase/sdk)
  test/                         # unit.test.ts + sdk.integration.test.ts
apps/demo-frontend/
  src/                          # React-консоль: app/, components/, features/, lib/, pages/, services/, styles/
  test/                         # Bun Test: setup.js, unit/, components/, api/
  e2e/                          # Playwright: console.spec.js (14 сценаріїв) + helpers.js
  vite.config.js                # dev-проксі /v1 (ws: true) і /health → localhost:3000
  playwright.config.js
tests/k6/
  api-load.js                   # k6 load-тест реального API
```

---

## Швидкий старт

**Потрібно:** [Bun 1.4+](https://bun.sh), Docker Desktop (усі сервіси піднімаються через `docker compose`), вільні порти `3000`, `5432`, `6379`, `9092`, `5173`.

```bash
# 1. Клонувати репозиторій
git clone https://github.com/<your-user>/<your-repo>.git
cd <your-repo>

# 2. Конфігурація (значення за замовчуванням підходять для локальної розробки)
cp .env.example .env

# 3. Залежності (Bun workspaces: apps/*, packages/*)
bun install

# 4. Інфраструктура (Postgres 17, Redis 7, Kafka 4.1 KRaft)
bun run infra:up          # docker compose up -d --wait

# 5. Міграції + seed адміна (ідемпотентно)
bun run migrate

# 6. Запуск API (http://localhost:3000)
bun run dev               # bun --watch apps/platform/src/index.ts
# або bun run start

# 7. Запуск demo console (http://localhost:5173) в іншому терміналі
bun run dev:console       # vite в apps/demo-frontend, проксі /v1 і /health → :3000
```

Відкрий `http://localhost:5173/signin` і увійди seed-адміном (нижче) або створи новий акаунт. Для E2E один раз встанови браузер: `bunx playwright install chromium`.

Перевірка:

```bash
curl http://localhost:3000/health
# {"status":"ok","services":{"postgres":true,"redis":true,"kafka":true},...}
```

Корисні команди:

| Команда | Що робить |
|---|---|
| `bun run infra:up` / `infra:down` / `infra:logs` / `infra:reset` | керування Docker-сервісами (`reset` видаляє volumes) |
| `bun run migrate` | застосувати нові SQL-міграції + seed адміна |
| `bun run dev` / `bun run start` | API з watch / без watch |
| `bun run dev:console` | Vite dev-сервер консолі на `http://localhost:5173` |
| `bun run build:console` / `bun run lint:console` | production build / ESLint консолі |
| `bun run typecheck` | `bun check` (TypeScript-перевірка) |
| `bun run test` | unit-тести Rules Engine (`bun test apps/platform/test`) |
| `bun run test:sdk` / `bun run test:sdk:integration` | unit / live integration тести `@bunbase/sdk` |
| `bun run test:console` | unit + component тести консолі (Bun Test + RTL/happy-dom) |
| `bun run test:console:integration` | API integration тести консолі проти запущеного API |
| `bun run test:console:e2e` | Playwright E2E (14 сценаріїв; потрібні API і Vite) |
| `bun run smoke` | E2E smoke проти запущеного API (`API_URL` за замовчуванням `http://localhost:3000`) |

### Seed-адмін

Після `bun run migrate` (або `bun run seed`) уже існує акаунт:

- email: `admin@bunbase.local`
- password: `admin!123456`
- id: `acc_admin`, workspace: `ws_admin` («Personal»)

Ці облікові дані призначені лише для локальної розробки. Seed можна перевизначити через `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` до першого запуску.

---

## Конфігурація (`.env`)

| Змінна | За замовчуванням | Призначення |
|---|---|---|
| `NODE_ENV` | `development` | `production` вмикає `Secure` на refresh-cookie |
| `PORT` | `3000` | порт API |
| `DATABASE_URL` | `postgres://bunbase:bunbase@localhost:5432/bunbase` | admin-підключення (міграції, seed) |
| `APP_DATABASE_URL` | `postgres://bunbase_app:bunbase_app@localhost:5432/bunbase` | runtime-роль з RLS |
| `REDIS_URL` | `redis://localhost:6379` | Redis |
| `KAFKA_BROKERS` | `localhost:9092` | брокери Kafka (через кому) |
| `KAFKA_CLIENT_ID` | `bunbase` | client id |
| `KAFKA_TOPIC` | `bunbase.events` | топік подій |
| `KAFKA_CONSUMER_GROUP` | `bunbase-realtime` | база group id; фактичний group = `<base>-<pid>-<ts>` |
| `JWT_SECRET` | dev-значення | **обов'язково замінити** поза локальною розробкою |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | TTL access JWT |
| `REFRESH_TOKEN_TTL_SECONDS` | `2592000` | TTL refresh token (30 днів) |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | `admin@bunbase.local` / `admin!123456` | seed-адмін |
| `RATE_LIMIT_MAX` | `600` | ліміт data-plane запитів на API-ключ за хвилину (Redis fixed window) |

---

## API

Формат помилок:

```json
{ "error": { "code": "RULE_DENIED", "message": "Permission denied: ...", "details": null } }
```

`details` присутній лише коли є. Основні коди: `VALIDATION_ERROR` (422), `INVALID_*` (400), `UNAUTHORIZED`/`INVALID_API_KEY`/`MISSING_TOKEN` (401), `RULE_DENIED`/`API_KEY_PROJECT_MISMATCH` (403), `NOT_FOUND` (404), `*_EXISTS` (409), `RATE_LIMITED` (429).

### Службові

| Метод | Шлях | Опис |
|---|---|---|
| GET | `/` | назва/версія |
| GET | `/health` | перевірка Postgres, Redis, Kafka (503 якщо щось недоступне) |

### Auth платформи (control plane)

| Метод | Шлях | Auth | Опис |
|---|---|---|---|
| POST | `/v1/auth/signup` | — | `{ email, password, name? }` → `201 { account, accessToken, tokenType, expiresIn }` + cookie `bb_refresh` |
| POST | `/v1/auth/signin` | — | `{ email, password }` → сесія + cookie |
| POST | `/v1/auth/refresh` | cookie `bb_refresh` | ротація refresh token → нова сесія + новий cookie |
| POST | `/v1/auth/signout` | cookie | відкликає refresh token, чистить cookie |
| GET | `/v1/auth/me` | Bearer platform JWT | поточний акаунт |

Refresh-cookie: `bb_refresh`, `HttpOnly`, `SameSite=Lax`, `Path=/v1/auth`, `Secure` у production. Access token **не** кладеться в cookie — клієнт тримає його в пам'яті.

### Workspaces і проєкти

Усі запити нижче — з `Authorization: Bearer <platform access token>`.

| Метод | Шлях | Опис |
|---|---|---|
| GET | `/v1/workspaces` | список workspace акаунта |
| POST | `/v1/workspaces` | `{ name }` → `201 { workspace }` |
| GET | `/v1/workspaces/:workspaceId/projects` | проєкти workspace |
| POST | `/v1/workspaces/:workspaceId/projects` | `{ name }` → `201 { project, apiKeys: { public, secret } }`; **обидва ключі в plaintext повертаються лише тут** |
| GET | `/v1/projects/:projectId` | `{ project }` зі `stats` та `publicKeys` (без secret-ключів) |
| DELETE | `/v1/projects/:projectId` | `204`, каскадно видаляє дані проєкту |
| GET | `/v1/projects/:projectId/api-keys` | список ключів; secret key не повертається (лише `prefix`) |
| POST | `/v1/projects/:projectId/api-keys` | `{ type: "public" \| "secret", name? }` → `201 { apiKey }` з одноразовим `key` |
| DELETE | `/v1/projects/:projectId/api-keys/:keyId` | `204`, відкликати ключ |
| GET | `/v1/projects/:projectId/rules` | `{ rules: { draft, published, version, updatedAt, publishedAt } }` |
| PUT | `/v1/projects/:projectId/rules` | `{ rules }` — зберегти **draft** (валідація одразу, 400 `INVALID_RULES`) |
| POST | `/v1/projects/:projectId/rules/publish` | опублікувати draft, `version + 1` |
| POST | `/v1/projects/:projectId/rules/test` | симулятор правил (див. нижче) |

`rules/test` body: `{ rules?, useDraft?, action, collection?, path?, auth?, document?, requestData?, method? }`.
Якщо `rules` не передано — беруться draft-правила (або опубліковані, якщо `useDraft: false`). Відповідь: `{ result: { allowed, reason, action, evaluated } }`.

### Кінцеві користувачі проєкту (project auth)

| Метод | Шлях | Auth | Опис |
|---|---|---|---|
| POST | `/v1/projects/:projectId/auth/signup` | `x-api-key` | `{ email, password, data? }` → `201 { user, accessToken, tokenType, expiresIn }` |
| POST | `/v1/projects/:projectId/auth/signin` | `x-api-key` | `{ email, password }` → сесія |
| GET | `/v1/projects/:projectId/auth/me` | `x-api-key` + Bearer project JWT | `{ user: { id, email } }` |

JWT кінцевого користувача має `typ: "project_user"` та `aud: projectId`; він використовується як `auth` у Security Rules (`auth.uid`, `auth.email`).

### Колекції (консоль/власник)

| Метод | Шлях | Auth | Опис |
|---|---|---|---|
| GET | `/v1/projects/:projectId/collections` | platform JWT | список колекцій |
| POST | `/v1/projects/:projectId/collections` | platform JWT | `{ name }` → `201 { collection }` |
| DELETE | `/v1/projects/:projectId/collections/:collection` | platform JWT | `204`, видаляє колекцію та її документи |

Ім'я колекції: `^[A-Za-z][A-Za-z0-9_-]{0,63}$`. Колекція також автоматично створюється при першому записі документа (для ергономіки SDK).

### Документи (data plane)

| Метод | Шлях | Опис |
|---|---|---|
| GET | `/v1/projects/:projectId/collections/:collection/documents` | список; query: `limit` (1–100, деф. 20), `cursor`, `order=asc\|desc`, `where` (JSON-об'єкт рівності, напр. `{"published":true}`) |
| POST | `.../documents` | `{ id?, data }` → `201 { document }` |
| GET | `.../documents/:docId` | `{ document }` |
| PATCH | `.../documents/:docId` | `{ data, merge? }` — за замовчуванням top-level merge; `merge:false` — заміна |
| PUT | `.../documents/:docId` | `{ data }` — повна заміна |
| DELETE | `.../documents/:docId` | `204` |

Відповідь документа: `{ id, projectId, collection, data, version, createdAt, updatedAt }`.
Список: `{ documents, nextCursor }`. Курсор — base64url `{ createdAt, id }`.

Авторизація data plane (`x-api-key` обов'язковий, крім platform-JWT-власника):

- **public key** — не секрет; запит проходить через Security Rules. Додатковий `Authorization: Bearer <project-user JWT>` дає контекст `auth` (без нього `auth = null`).
- **secret key** — серверний ключ, **обходить Security Rules** (використовувати лише на бекенді).
- **platform JWT власника проєкту** — може використовуватись замість API-ключа (або разом із ним) і також обходить правила (консоль).
- Rate limit по API-ключу: `RATE_LIMIT_MAX` запитів/хв (Redis fixed window).

### Realtime Database HTTP

| Метод | Шлях | Опис |
|---|---|---|
| GET | `/v1/projects/:projectId/realtime/path/*` | `{ node }`; якщо вузла немає — `{ path, value:null, version:0, updatedAt:null, exists:false }` |
| PUT | `.../realtime/path/*` | `{ value }` — встановити значення; `value: null` видаляє вузол |
| PATCH | `.../realtime/path/*` | `{ value }` — злити top-level поля об'єкта з існуючим значенням |
| DELETE | `.../realtime/path/*` | `204` (404, якщо вузла немає) |

Шлях нормалізується: провідний `/`, без подвійних слешів і trailing slash; допустимі символи `A-Za-z0-9_-./`. Rules для realtime: `read` (GET + subscribe) і `write` (PUT/PATCH/DELETE + WS set/update/delete).

Колекції та realtime-вузли пишуться в БД і outbox в одній транзакції; події: `document.created`, `document.updated`, `document.deleted` (канал `collection:<name>`), `realtime.updated`, `realtime.deleted` (канал `path:<path>`).

### WebSocket

```
ws://localhost:3000/v1/projects/:projectId/realtime/ws?apiKey=<public-or-secret-key>&token=<optional JWT>
```

`apiKey` обов'язковий query-параметр. `token` — опційно project-user JWT (дає `auth` для правил) або platform JWT власника (bypass). Secret key також дає bypass.

Повідомлення від сервера:

```json
{ "type": "ready", "projectId": "proj_..." }
{ "type": "subscribed", "requestId": "s1", "subscription": "collection:posts" }
{ "type": "subscribed", "requestId": "s2", "subscription": "path:/rooms/room_1", "snapshot": { "path": "/rooms/room_1", "value": {...}, "version": 3, "updatedAt": "...", "exists": true } }
{ "type": "unsubscribed", "requestId": "s3", "subscription": "collection:posts" }
{ "type": "pong", "ts": 1730000000000 }
{ "type": "ack", "requestId": "set-1", "operation": "set", "node": { ... } }
{
  "type": "event",
  "subscription": "path:/rooms/room_1",
  "channel": "path:/rooms/room_1",
  "eventId": "evt_...",
  "eventType": "realtime.updated",
  "data": { "path": "/rooms/room_1", "value": { "players": 7 }, "version": 3, "operation": "updated" },
  "createdAt": "2026-..."
}
{ "type": "error", "requestId": "s1", "error": { "code": "RULE_DENIED", "message": "..." } }
```

Повідомлення від клієнта:

| `type` | Поля | Опис |
|---|---|---|
| `ping` | — | → `pong` |
| `subscribe` | `collection` **або** `path`, `requestId?` | перевіряє rule `read`; для `path` повертає `snapshot`; підписка на `/a/b` отримує події `/a/b` і `/a/b/...` |
| `unsubscribe` | `collection` або `path`, `requestId?` | зняти підписку |
| `get` | `path`, `requestId?` | прочитати вузол → `ack` |
| `set` | `path`, `value`, `requestId?` | встановити значення → `ack` + broadcast `realtime.updated` |
| `update` | `path`, `value`, `requestId?` | merge об'єкта → `ack` + broadcast |
| `delete` | `path`, `requestId?` | видалити вузол → `ack` + broadcast `realtime.deleted` |

Кожна подія має унікальний `eventId` (клієнт може дедуплікувати) та серверний `createdAt`. Підписки живуть лише в межах з'єднання: після reconnect клієнт має підписатися знову (отримавши актуальний `snapshot`).

---

## SDK (`@bunbase/sdk`)

`packages/sdk` — тонка обгортка без власного бекенду/моків. Кожна операція SDK відповідає реальному HTTP/WS-виклику; `client.raw()` дає доступ до довільного запиту (використовується API Playground).

```js
import { createClient, BunBaseError } from "@bunbase/sdk";

const client = createClient({ baseUrl: "http://localhost:3000" }); // у браузері baseUrl можна лишити порожнім
const session = await client.auth.signIn({ email, password });    // accessToken тримається лише в пам'яті клієнта

const workspace = await client.workspaces.create({ name: "Demo" });
const { project, apiKeys } = await client.projects.create(workspace.id, { name: "App" });

const projectClient = client.project(project.id, { apiKey: apiKeys.public.key });
const posts = projectClient.documents("posts");
await posts.create({ id: "post-1", data: { title: "Hello" } });
const list = await posts.list({ limit: 20, order: "desc", where: { published: true } });

const ws = projectClient.realtime.ws({ reconnect: true });
await ws.connect();
ws.onEvent((event) => console.log(event.eventType, event.subscription));
await ws.subscribePath("/rooms/room_1");
```

Можливості:

- control plane: `auth` (signUp/signIn/refresh/signOut/me; refresh-cookie `bb_refresh` передається через `credentials: "include"`, auto-refresh один раз на 401 із single-flight), `workspaces`, `projects`, `apiKeys`, `rules` (draft/publish/test), `collections`, `analytics`, `projectUsers`;
- project client: `project(projectId, { apiKey, token? })` → `documents(collection)` CRUD + `list`, `realtime` HTTP (`get/set/update/delete`) та `realtime.ws()` із reconnect + повторною підпискою, `auth.signUp/signIn/me` для кінцевих користувачів;
- `BunBaseError` з `status`, `code`, `details`, `body`; усі помилки API нормалізуються.

---

## Demo console (`apps/demo-frontend`)

Окремий React-застосунок (лише JavaScript/JSX, без TypeScript): Vite + React Router + plain CSS (design tokens, `@layer`, container queries, responsive Grid/Flexbox, нативні transitions). Жодного власного бекенду, прямого доступу до Postgres/Redis/Kafka чи моків — усе через `@bunbase/sdk`/REST/WS. У dev режимі Vite проксіює `/v1` (включно з WebSocket) і `/health` на `http://localhost:3000`, тому HttpOnly refresh-cookie працює same-origin без CORS.

Маршрути:

| Шлях | Сторінка |
|---|---|
| `/signin`, `/signup` | вхід/реєстрація платформених акаунтів (`@bunbase/sdk` auth) |
| `/app` | Dashboard + onboarding створення workspace |
| `/app/projects` | список/створення проєкту (одноразовий показ public/secret ключів) |
| `/app/projects/:projectId` | Overview проєкту (статистика, health, ключі) |
| `/app/projects/:projectId/database` | Database Explorer: колекції, документи, JSON editor, pagination, `where`, режими доступу (public/project user/secret/platform) |
| `/app/projects/:projectId/realtime` | Realtime Playground: WS connect/status, підписки, event log, set/update/delete |
| `/app/projects/:projectId/auth` | кінцеві користувачі проєкту (signup/signin/me) |
| `/app/projects/:projectId/rules` | Security Rules: JSON editor draft/publish + симулятор правил |
| `/app/projects/:projectId/api-keys` | API-ключі (створення/відкликання, secret лише один раз) |
| `/app/projects/:projectId/usage` | Usage/аналітика (`analytics.overview`, графіки) |
| `/app/projects/:projectId/playground`, `/app/api-playground` | API Playground: довільні HTTP-запити через `client.raw()` |
| `/app/sdk-demo` | ізольований SDK Demo: свіжий клієнт, project user, CRUD, realtime, перевірка правил і помилки після видалення |

Сесія: access token зберігається лише в пам'яті React/SDK-клієнта; refresh token — тільки в HttpOnly cookie `bb_refresh` (`Path=/v1/auth`, `SameSite=Lax`, `Secure` у production). У `localStorage` зберігається лише вибраний workspace id (`bunbase.workspaceId`), ніколи JWT/токени. Після reload сесія відновлюється через `/v1/auth/refresh`. Чужий проєкт повертає `404 PROJECT_NOT_FOUND` (без витоку існування).

---

## Security Rules Engine

Власна граматика: лексер → рекурсивний спуск → AST → безпечний інтерпретатор. `eval`, `new Function` та динамічне виконання коду не використовуються.

Форма документа правил:

```json
{
  "collections": {
    "posts": {
      "read": "auth != null",
      "create": "auth != null && request.data.ownerId == auth.uid",
      "update": "auth.uid == document.ownerId",
      "delete": "auth.uid == document.ownerId"
    },
    "*": { "read": "auth != null" }
  },
  "realtime": {
    "/rooms/**": { "read": "auth != null", "write": "auth != null && request.data.players < 100" },
    "/rooms/lobby": { "read": "true", "write": "auth != null" }
  }
}
```

Синтаксис виразів:

- літерали: `null`, `true`, `false`, числа, рядки `'...'`/`"..."`, масиви `[a, b]`;
- шляхи: `auth.uid`, `auth.email`, `auth.token.<claim>`, `document.<field>`, `request.method`, `request.path`, `request.data.<field>`, `request.collection`, `request.docId`;
- оператори: `||`, `&&`, `!`, `==`, `!=`, `===`, `!==`, `<`, `<=`, `>`, `>=`, `in`, унарний `-`, дужки; коментарі `//`.

Семантика:

- **Default deny**: якщо для колекції/дії чи realtime-шляху немає правила — доступ заборонено (`RULE_DENIED`). Невідомі ключі/дії/синтаксичні помилки відхиляються при збереженні draft (`INVALID_RULES`).
- `==`/`!=` вважають `null` і `undefined` рівними; решта — строга рівність. Відсутні поля дають `undefined`, а не помилку. Правило має повернути саме `boolean`, інакше — deny.
- Колекції: `document` — поточний документ із БД для `read/update/delete` (для `create` — нові дані); `request.data` — нові дані для `create/update`, для `read` відсутні. `PATCH`: `document` — старий документ, `request.data` — результат merge, який буде записано.
- `list` для колекції повертає лише документи, що проходять `read`; якщо колекція порожня — статичне `read`-правило все одно перевіряється.
- Realtime: `document` — поточне значення вузла (для `write`), `request.data` — нове значення; для `read`/`subscribe` перевіряється існуючий вузол. Серед кількох glob-патернів вибирається найспецифічніший; `*` — один сегмент, `**` — усі нащадки.
- Колекція `"*"` — fallback, якщо для конкретної колекції правил немає.
- Публікуються лише `published_rules`; draft не впливає на трафік. Скомпільовані правила кешуються в пам'яті й інвалідуються при публікації.

---

## Приклади запитів (curl)

```bash
# 1. Логін seed-адміна
curl -s -X POST http://localhost:3000/v1/auth/signin \
  -H 'content-type: application/json' \
  -d '{"email":"admin@bunbase.local","password":"admin!123456"}'

# 2. Створити проєкт (TOKEN — accessToken з кроку 1, WS — id workspace)
curl -s -X POST http://localhost:3000/v1/workspaces/$WS/projects \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"Demo"}'
# У відповіді: project.id, apiKeys.public.key, apiKeys.secret.key (secret більше не покажуть)

# 3. Опублікувати правила
curl -s -X PUT http://localhost:3000/v1/projects/$PROJECT/rules \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"rules":{"collections":{"posts":{"read":"true","create":"auth != null","update":"auth.uid == document.ownerId","delete":"auth.uid == document.ownerId"}},"realtime":{"/rooms/**":{"read":"true","write":"auth != null"}}}}'
curl -s -X POST http://localhost:3000/v1/projects/$PROJECT/rules/publish \
  -H "authorization: Bearer $TOKEN"

# 4. Зареєструвати кінцевого користувача проєкту
curl -s -X POST http://localhost:3000/v1/projects/$PROJECT/auth/signup \
  -H "x-api-key: $PUBLIC_KEY" -H 'content-type: application/json' \
  -d '{"email":"alice@example.com","password":"password123"}'

# 5. Створити документ з project-user токеном
curl -s -X POST http://localhost:3000/v1/projects/$PROJECT/collections/posts/documents \
  -H "x-api-key: $PUBLIC_KEY" -H "authorization: Bearer $USER_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"id":"post-1","data":{"title":"Hello","ownerId":"<user id>"}}'

# 6. Realtime set через HTTP -> подія прийде WS-підписникам
curl -s -X PUT http://localhost:3000/v1/projects/$PROJECT/realtime/path/rooms/room_1 \
  -H "x-api-key: $PUBLIC_KEY" -H "authorization: Bearer $USER_TOKEN" \
  -H 'content-type: application/json' -d '{"value":{"players":5}}'
```

Повний сценарій з перевірками (правила, RLS, WebSocket-події через outbox→Kafka→Redis) — у `apps/platform/test/smoke.ts`.

---

## Тестування

Усі тести працюють проти справжнього API та інфраструктури (без моків у функціональних шляхах).

| Рівень | Інструмент | Команда | Покриття |
|---|---|---|---|
| TypeScript | `bun check` | `bun run typecheck` | платформа (30 файлів) |
| Rules Engine unit | `bun test` | `bun run test` | лексер, парсер, AST-інтерпретатор (15 тестів) |
| SDK unit | `bun test` | `bun run test:sdk` | fetch/WS інжекція, refresh, reconnect (6 тестів) |
| SDK integration | `bun test` | `bun run test:sdk:integration` | live API проти `:3000` (144 перевірки) |
| Console unit + component | Bun Test + RTL/happy-dom | `bun run test:console` | 62 unit + 47 component = 109 тестів |
| Console API integration | `bun test` | `bun run test:console:integration` | auth, проєкти, ключі, правила, документи, WS, аналітика, чужі проєкти (3 сценарії / 182 перевірки) |
| Console E2E | Playwright Chromium | `bun run test:console:e2e` | 14 сценаріїв консолі (~30 с) |
| Platform smoke | Bun | `bun run smoke` | REST + rules + `outbox → Kafka → Redis → WS` |
| Load | k6 | див. нижче | `/health`, analytics, rules simulator, document CRUD, realtime |
| Console lint/build | ESLint / Vite | `bun run lint:console` / `bun run build:console` | React/JSX статика та production build |

```bash
# Швидкий локальний прогін (API має бути запущений на :3000)
bun run typecheck
bun run test
bun run test:sdk
bun run test:sdk:integration
bun run test:console
bun run test:console:integration
bun run lint:console
bun run build:console
bun run smoke

# E2E: API на :3000 + Vite на :5173 (Playwright може підняти Vite сам)
bun run dev              # термінал 1
bun run dev:console      # термінал 2 (або дати Playwright підняти)
bun run test:console:e2e
```

Примітки:

- `bun run test:console:integration` потребує запущений API; базовий URL перевизначається через `API_URL` (деф. `http://localhost:3000`).
- `bun run test:console:e2e` потребує запущений API + Vite (Playwright сам підніме Vite, якщо порт 5173 вільний; `reuseExistingServer: true`) та встановлений браузер: `bunx playwright install chromium`. Базовий URL — `E2E_BASE_URL` (деф. `http://localhost:5173`).
- E2E створює реальні акаунти/проєкти з унікальними email у тестовій БД і проходить усі 14 сценаріїв: signup, workspace, project, collection, document create/edit/delete, realtime connect, подія в другій вкладці, security rules, заборона чужого проєкту, session restore, API Playground, SDK Demo.
- `smoke.ts` перевіряє: health, вхід seed-адміна, ротацію refresh cookie, створення проєкту, відсутність витоку secret-ключа, draft/publish/симулятор правил, реєстрацію кінцевих користувачів, заборону/дозвіл CRUD за правилами, bypass secret-ключем, пайплайн `outbox → Kafka → Redis → WS` для документів і realtime-вузлів, WS `set`, пагінацію/фільтр `where`, статистику проєкту, заборону API-ключа чужого проєкту, каскадне видалення.

### k6 load-тест

`tests/k6/api-load.js` створює тимчасовий проєкт (workspace, правила, колекція, project user, public-ключ на VU), проганяє змішане навантаження (`/health`, analytics overview, rules simulator, rule-protected CRUD документів, realtime path set/get) і прибирає проєкт у `teardown`. Порогові значення: `http_req_failed < 2%`, `p95 < 750 ms`, `checks > 98%`.

```bash
# Локально (якщо встановлено k6)
k6 run tests/k6/api-load.js
k6 run -e BASE_URL=http://localhost:3000 -e K6_PEAK_VUS=10 tests/k6/api-load.js

# Через Docker (Windows: шлях до скриптів можна передати як volume)
docker run --rm --add-host=host.docker.internal:host-gateway \
  -e BASE_URL=http://host.docker.internal:3000 \
  -v "$PWD/tests/k6:/scripts:ro" grafana/k6 run /scripts/api-load.js
```

---

## Go-бекенд (`apps/platform-go`)

Повний перепис бекенду на **Go** зі збереженням контрактів REST/WS/JSON (SDK, консоль і storefront не змінюються). Стек: Go + gRPC/Protobuf (Buf) + NATS JetStream + Dragonfly + PostgreSQL + sqlc + ClickHouse + Temporal + OpenTelemetry + Prometheus + Grafana.

```bash
# 1. Інфраструктура Go-стеку (Postgres/Redis/Kafka з docker-compose.yml вже можуть бути запущені)
docker compose -f docker-compose.yml -f docker-compose.go.yml --profile go up -d --wait \
  nats dragonfly clickhouse temporal temporal-ui otel-collector prometheus grafana

# 2. Міграції + seed (ідемпотентно, та сама БД що й у Bun-версії)
cd apps/platform-go
go run ./cmd/migrate

# 3. Сервер (HTTP :3100, gRPC :50051)
go run ./cmd/server
# або: go build -o bin/bunbase-server.exe ./cmd/server && ./bin/bunbase-server.exe
```

Порти Go-стеку (щоб не конфліктувати з Bun API :3000): HTTP `:3100` (`GO_PORT`/`PORT`), gRPC `:50051` (`GRPC_PORT`), Dragonfly `:6380`, ClickHouse HTTP `18123` / native `19000`, Temporal `:7233` (UI `:8233`), Prometheus `:9090`, Grafana `:3001`, OTLP `:4317/:4318`. Метрики Go-сервера — `GET /metrics`; Prometheus scrape-ить `host.docker.internal:3100`.

`/health` зберігає сумісний формат (`services: {postgres, redis, kafka}`, де `redis` — Dragonfly, `kafka` — NATS JetStream), а додаткові бекенди винесені в поле `backends: {dragonfly, nats, clickhouse, temporal}`. Outbox-пайплайн той самий: PostgreSQL data + outbox в одній транзакції → NATS JetStream → consumer → Dragonfly Pub/Sub → WebSocket. Rules Engine портовано 1:1 (lexer/parser/AST, без `eval`), RLS через `bunbase_app` + `withProject`. gRPC-контракт — `proto/bunbase/v1/bunbase.proto` (`ControlPlane` + `DataPlane`), генерація — `buf generate`, SQL — `sqlc generate`.

### Стек і зони відповідальності

| Технологія | За що відповідає в BunBase | Де дивитися |
|---|---|---|
| **Go** | HTTP/WebSocket API `:3100`, бізнес-логіка, авторизація, Rules Engine, outbox, realtime-хаб, gRPC-сервер і фонові воркери. | `apps/platform-go/cmd/server`, `internal/httpapi`, `internal/service` |
| **gRPC + Protobuf + Buf** | Внутрішній контракт між сервісами/майбутніми мікросервісами на `:50051` (`ControlPlane` + `DataPlane`). Зовнішній контракт для SDK/фронтендів залишається REST/WS/JSON. | `proto/bunbase/v1/bunbase.proto`, `internal/grpcapi` |
| **NATS JetStream** | Довговічний event log замість Kafka: outbox-relay публікує події в `bunbase.events.>`, JetStream зберігає їх, consumer читає та передає далі. | `internal/events/nats.go` |
| **Dragonfly** | Redis-сумісний in-memory шар: кеш, rate limiting, дедуплікація подій, лічильники активних WS-підключень/підписок і Pub/Sub для миттєвої розсилки подій між інстансами API. | `internal/realtime/hub.go`, `internal/events/nats.go`, `internal/service/requestauth.go` |
| **PostgreSQL** | Основна транзакційна БД і source of truth: `platform.*` (акаунти, workspace, проєкти, ключі, правила) та `project_data.*` (документи, realtime-вузли) з RLS. Сюди ж пишеться `outbox_events` в одній транзакції з даними. | `internal/migrations/`, `internal/database/`, `internal/service/` |
| **sqlc** | Генерація типізованого Go-коду з SQL-запитів; жодного ORM. | `sqlc.yaml`, `internal/sqlc/queries/`, `internal/sqlc/` |
| **ClickHouse** | OLAP-аналітика: `request_metrics`, агрегати для `/analytics/overview`, серії, p95, помилки та топ-ендпоінти. Якщо ClickHouse недоступний — використовується PostgreSQL-fallback. | `internal/analytics/`, `deploy/go-stack/clickhouse/init.sql` |
| **Temporal** | Durable workflows для фонових задач (аудит та інші async-процеси): retries, таймаути, відновлення після падінь. | `internal/temporalx/`, `deploy/go-stack/temporal/` |
| **OpenTelemetry** | Трейси та метрики застосунку; експорт через OTLP `:4317/:4318` у collector, далі — в observability-стек. | `internal/telemetry/`, `deploy/go-stack/otel/` |
| **Prometheus** | Scrape метрик Go-сервера з `GET /metrics` (`host.docker.internal:3100`), зберігання time-series і побудова запитів. | `deploy/go-stack/prometheus/` |
| **Grafana** | Візуалізація метрик і дашбордів; провізійний дашборд `bunbase-go.json` на `:3001`. | `deploy/go-stack/grafana/` |

Коротко про потік даних: **PostgreSQL** фіксує зміну + `outbox_events` в одній транзакції → relay публікує в **NATS JetStream** → consumer дедуплікує через **Dragonfly** і робить Pub/Sub → WebSocket-клієнти отримують подію. **ClickHouse** не бере участі в транзакційному шляху — тільки аналітика; **Temporal** — для довгих/повторюваних фонових процесів, а **OpenTelemetry + Prometheus + Grafana** — спостережуваність, не бізнес-логіка.

Направлення незмінних фронтендів на Go-бекенд:

```bash
# demo console (Vite proxy /v1 + WS -> :3100)
VITE_API_PROXY_TARGET=http://localhost:3100 bun run dev:console

# EcoFlow storefront (Astro server + dev proxy -> :3100)
BUNBASE_API_URL=http://localhost:3100 bun run --cwd apps/ecoflow-store dev
```

### EcoFlow storefront (`apps/ecoflow-store`)

Astro 7 SSR + `@bunbase/sdk` магазин EcoFlow (українською): каталог, кошик, промокоди, checkout, realtime-статус замовлення, чат з менеджером і менеджерська адмінка (`orders | chats | products | nodes | analytics`). Дані (колекції, правила, товари, чати, вузли) лежать у BunBase; бекенд можна перемикати між Bun `:3000` і Go `:3100` через `BUNBASE_API_URL` / `VITE_API_PROXY_TARGET`. Демо-акаунти: менеджер `manager@ecoflow.ua` / `EcoFlowManager#2026`, клієнт `customer@ecoflow.ua` / `EcoFlowClient#2026`; `bun run --cwd apps/ecoflow-store setup` створює/оновлює демо-дані.

---

## Що поки не реалізовано / наступні кроки

- Analytics worker (Python + Pandas), заповнення `billing_usage`, окремі мікросервіси (зараз — модульний моноліт).
- Presence, replay/відновлення підписок після reconnect, presence-облік онлайн-клієнтів.
- Автоматичні live-оновлення Dashboard/Projects через WebSocket для платформених подій (зараз Realtime Playground підключається вручну, а Dashboard/Projects оновлюються через REST/Refresh).
- Kafka retry policy/DLQ, ідемпотентний producer, дедуплікація на стороні споживача за складеним ключем (зараз `SET NX` по `eventId`).
- CORS-конфігурація для браузерного фронтенду на іншому origin (у dev консоль ходить через same-origin Vite-проксі).
- Розширені запити (`where` поки лише рівність через JSONB containment), TTL-кеш даних, PgBouncer.
- MongoDB/DynamoDB адаптери та realtime_events (журнал подій для replay) — як окремі експерименти.

---

## Ліцензія

Ліцензію не визначено. Додайте файл `LICENSE` перед публікацією, якщо потрібно обрати MIT/Apache-2.0 тощо.


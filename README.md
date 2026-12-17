# BunBase

Навчальна Backend-as-a-Service / SaaS платформа (аналог Firebase, але власний) за специфікацією `project.md`.
На цьому етапі реалізовано **модульний моноліт** `apps/platform`: контрольна площина (акаунти, workspace, проєкти, API-ключі, Security Rules) + площина даних (колекції, документи, Realtime Database, WebSocket) + event-пайплайн **PostgreSQL Outbox → Kafka → Redis Pub/Sub → WebSocket**.

`project2.md` (React-консоль/фронтенд) поки не реалізовується.

---

## Стек

| Шар | Технологія | Примітка |
|---|---|---|
| Runtime / HTTP / WS / тести | **Bun 1.4+**, TypeScript | Elysia як HTTP/WS-фреймворк, `bun test` |
| PostgreSQL | **PostgreSQL 17** (Docker) | `Bun.SQL` (`import { SQL } from "bun"`) — без ORM, Drizzle, `pg` |
| Redis | **Redis 7** (Docker) | нативний `RedisClient` з `"bun"` — без `ioredis`/`node-redis` |
| Kafka | **Apache Kafka 4.1** (KRaft, Docker) | `kafkajs` — єдина стороння runtime-залежність для messaging, бо в Bun 1.4 немає нативного Kafka-клієнта |
| Auth | argon2id (`Bun.password`), HS256 JWT (WebCrypto) | access token у відповіді, refresh token в HttpOnly cookie |

> У `project.md` стек описаний як «Bun + чистий JavaScript». За рішенням замовника проєкт пишеться **чистим TypeScript** без ORM та важких клієнтів БД.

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

### Realtime-пайплайн (інваріант з `project.md`)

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
```

---

## Швидкий старт

Потрібні Docker Desktop і Bun 1.4+.

```bash
# 1. Конфігурація
cp .env.example .env

# 2. Залежності
bun install

# 3. Інфраструктура (Postgres, Redis, Kafka)
bun run infra:up          # docker compose up -d --wait

# 4. Міграції + seed адміна (ідемпотентно)
bun run migrate

# 5. Запуск API (http://localhost:3000)
bun run dev               # bun --watch apps/platform/src/index.ts
# або bun run start
```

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
| `bun run typecheck` | `bun check` (TypeScript-перевірка) |
| `bun run test` | unit-тести (`bun test apps/platform/test`) |
| `bun run smoke` | E2E smoke проти запущеного API (`API_URL` за замовчуванням `http://localhost:3000`) |

### Seed-адмін

Після `bun run migrate` (або `bun run seed`) уже існує акаунт:

- email: `admin@bunbase.local`
- password: `admin!123456`
- id: `acc_admin`, workspace: `ws_admin` («Personal»)

У `project.md` рядок 9 буквально вказує `afmin/admin!123456`; це трактується як друкарська помилка в логіні. Seed можна перевизначити через `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` до першого запуску.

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

```bash
bun run typecheck                   # bun check
bun run test                        # unit: Rules Engine (lexer/parser/evaluator)
bun run dev                         # в іншому терміналі
bun run smoke                       # E2E проти запущеного API + Docker-інфраструктури
```

`smoke.ts` перевіряє: health, вхід seed-адміна, ротацію refresh cookie, створення проєкту, відсутність витоку secret-ключа, draft/publish/симулятор правил, реєстрацію кінцевих користувачів, заборону/дозвіл CRUD за правилами, bypass secret-ключем, пайплайн `outbox → Kafka → Redis → WS` для документів і realtime-вузлів, WS `set`, пагінацію/фільтр `where`, статистику проєкту, заборону API-ключа чужого проєкту, каскадне видалення.

---

## Що поки не реалізовано / наступні кроки

- `@bunbase/sdk` (тонка обгортка над HTTP/WS API) та React-консоль з `project2.md`.
- Analytics worker (Python + Pandas), заповнення `billing_usage`, окремі мікросервіси (зараз — модульний моноліт згідно з рекомендацією `project.md`).
- Presence, replay/відновлення підписок після reconnect, presence-облік онлайн-клієнтів.
- Kafka retry policy/DLQ, ідемпотентний producer, дедуплікація на стороні споживача за складеним ключем (зараз `SET NX` по `eventId`).
- CORS-конфігурація для браузерного фронтенду на іншому origin.
- Розширені запити (`where` поки лише рівність через JSONB containment), TTL-кеш даних, PgBouncer, load-тести k6.
- MongoDB/DynamoDB адаптери та realtime_events (журнал подій для replay) — згідно з `project.md` як окремі експерименти.

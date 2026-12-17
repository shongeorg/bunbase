Поняв. Ти хочеш створити **навчальний Backend-as-a-Service / Software-as-a-Service (BaaS/SaaS), аналог Firebase, але власний**, щоб розібратися, як подібні платформи працюють під капотом.

Це не просто REST API з авторизацією. Це платформа, в якій користувач реєструється, створює проєкт, отримує ключі доступу, створює власну базу даних і використовує її зі свого фронтенду через SDK або HTTP API.

# 1. Концепція проєкту

Назвемо умовно `BunBase`.

одразу в міграціі сіди де є готовий зареєстрований сервіс адмін - логін.пароль (afmin/admin!123456) 

  email: admin@bunbase.local
- password: admin!123456


(Навчальний BaaS)

Користувач платформи:

1. Реєструється у BunBase.
2. Створює workspace.
3. Створює проєкт.
4. Отримує `Project ID` та API keys.
5. Створює колекції або таблиці.
6. Підключає frontend SDK.
7. Читає, записує, видаляє дані.
8. Підписується на зміни даних через Realtime.
9. Налаштовує правила доступу.
10. Використовує платформу без написання власного backend.

Наприклад, користувач створив React/Vue/Vanilla JS застосунок і підключив:

```
import { createClient } from "@bunbase/sdk";

const client = createClient({
  projectId: "my-project",
  apiKey: "public-project-key"
});

const users = await client.db
  .collection("users")
  .get();

const unsubscribe = client.realtime
  .subscribe("users", (event) => {
    console.log(event);
  });
```

Фронтенд безпосередньо звертається до твоєї платформи. Власний сервер користувачу не потрібен.

Важливий момент: публічний ключ не повинен давати необмежений доступ до бази. Доступ визначають Security Rules, JWT та серверна перевірка дозволів.

# 2. Стек технологій

Я б не намагався впихнути абсолютно всі технології в кожен сервіс. Це буде не навчання архітектури, а навчання обслуговування зоопарку.

Краще побудувати систему, де кожна технологія має конкретну роль.

**Bun + чистий JavaScript**

Runtime, HTTP, WebSocket, package manager, тестування

---

**PostgreSQL**

Основна база SaaS, транзакції, tenant isolation, SQL, JSONB, індекси

---

**Redis**

Кеш, rate limiting, presence, ephemeral Pub/Sub

---

**Apache Kafka**

Event streaming, durable event log, асинхронні мікросервіси

---

**MongoDB**

Окремий експеримент із document storage, не основна БД

---

**DynamoDB**

Навчальний адаптер для NoSQL key-value моделі

Для аналітики можна окремо використати Python + Pandas. Наприклад, worker читає Kafka events, агрегує usage metrics і записує звіти. Pandas не потрібно тягнути в основний Bun backend.

Bun підтримує JavaScript/TypeScript, HTTP та WebSocket API, власний test runner і package manager. Для цього проєкту він достатній як основний runtime.

## 3. Архітектура системи

Орієнтовна архітектура:

\#chatgpt-mermaid-\_r_ho\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_ho\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_ho\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_ho\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_ho\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_ho\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_ho\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_ho\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_ho\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_ho\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_ho\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_ho\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_ho\_ p{margin:0;}#chatgpt-mermaid-\_r_ho\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_ho\_ .label text,#chatgpt-mermaid-\_r_ho\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ .node rect,#chatgpt-mermaid-\_r_ho\_ .node circle,#chatgpt-mermaid-\_r_ho\_ .node ellipse,#chatgpt-mermaid-\_r_ho\_ .node polygon,#chatgpt-mermaid-\_r_ho\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ .rough-node .label text,#chatgpt-mermaid-\_r_ho\_ .node .label text,#chatgpt-mermaid-\_r_ho\_ .image-shape .label,#chatgpt-mermaid-\_r_ho\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_ho\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ .rough-node .label,#chatgpt-mermaid-\_r_ho\_ .node .label,#chatgpt-mermaid-\_r_ho\_ .image-shape .label,#chatgpt-mermaid-\_r_ho\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_ho\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_ho\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_ho\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_ho\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_ho\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_ho\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_ho\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_ho\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_ho\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_ho\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_ho\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_ho\_ .icon-shape,#chatgpt-mermaid-\_r_ho\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_ho\_ .icon-shape p,#chatgpt-mermaid-\_r_ho\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_ho\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_ho\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_ho\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_ho\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_ho\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_ho\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_ho\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_ho\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_ho\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_ho\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_ho\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_ho\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_ho\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_ho\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_ho\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_ho\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ .node rect,#chatgpt-mermaid-\_r_ho\_ .node circle,#chatgpt-mermaid-\_r_ho\_ .node ellipse,#chatgpt-mermaid-\_r_ho\_ .node polygon,#chatgpt-mermaid-\_r_ho\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_ho\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_ho\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_ho\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_ho\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_ho\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Frontend: Vue / React / VanillaJS\@bunbase/sdkREST APIRealtime WebSocket GatewayAPI GatewayAuth ServiceDatabase API ServiceProject ManagementSecurity Rules EnginePostgreSQLTransactional OutboxKafkaRealtime Event ServiceAnalytics WorkerNotification ServiceRedis Pub/Sub

Тут є ключова особливість: **запис у PostgreSQL і публікація події мають бути узгоджені через Transactional Outbox**.

Не можна просто записати дані в PostgreSQL, а потім надіслати повідомлення в Kafka. Якщо процес впаде між цими операціями, frontend не отримає realtime update.

Outbox дозволить навчитися:

- Event-driven architecture.
- At-least-once delivery.
- Idempotent consumers.
- Event ordering.
- Retry та dead-letter queues.
- Eventual consistency.

# 4. Як організувати власні бази користувачів

Це, мабуть, найважливіша частина проєкту.

Уявімо, що у BunBase зареєструвалися 100 користувачів SaaS. Кожен створив 3 проєкти. У кожному проєкті власні користувачі, таблиці, документи та правила.

Не можна допустити, щоб користувач одного проєкту читав дані іншого.

Я пропоную на початку використовувати PostgreSQL з multi-tenancy.

```
PostgreSQL
│
├── platform
│   ├── accounts
│   ├── workspaces
│   ├── projects
│   ├── api_keys
│   ├── billing_usage
│   └── security_rules
│
└── project_data
    ├── collections
    ├── documents
    ├── realtime_nodes
    ├── realtime_events
    └── indexes
```

У кожного запису даних є `project_id`.

Наприклад:

```
project_id: proj_123
collection: users
document_id: user_001
data: {"name":"Alex","age":25}
```

Для ізоляції застосовуються:

- PostgreSQL Row-Level Security.
- Tenant-aware запити.
- Composite indexes.
- Foreign keys.
- Transaction boundaries.
- Обмеження доступу на рівні API.

PostgreSQL RLS — це не просто перевірка в коді, а додатковий бар'єр на рівні бази даних.

Для навчального проєкту це хороший фундамент. Пізніше можна реалізувати Database Provisioning Service, який автоматично створюватиме окрему базу даних або схему для кожного проєкту.

# 5. Realtime Database як у Firebase

Тут я б реалізував дві моделі.

**Document Database API:**

```
await client.db.collection("users").insert({
  name: "Alex"
});

await client.db.collection("users").get();

await client.db.collection("users").doc("user_1").update({
  name: "John"
});
```

**Realtime Database API:**

```
await client.realtime.set("/rooms/room_1", {
  players: 5
});

const unsubscribe = client.realtime.subscribe(
  "/rooms/room_1",
  (event) => {
    console.log(event);
  }
);
```

Реалізація realtime:

1. Frontend підключається через WebSocket.
2. Авторизація перевіряє Project ID, JWT і правила доступу.
3. Клієнт підписується на конкретний path.
4. Запис у БД генерує event.
5. Event потрапляє в Outbox.
6. Kafka передає його Realtime Service.
7. Redis Pub/Sub розподіляє подію між WebSocket Gateway.
8. Підписані клієнти отримують update.

Redis Pub/Sub сам по собі не забезпечує гарантованої доставки. Kafka тут відповідає за збереження та повторне читання подій, а Redis — за швидке розповсюдження між gateway.

Realtime має підтримувати:

- Subscribe / Unsubscribe.
- Path-based subscriptions.
- Presence — хто онлайн.
- Server timestamps.
- Reconnection.
- Event IDs.
- Client-side deduplication.
- Initial snapshot.
- Permission checks.
- Перепідключення з відновленням підписок.

Firebase має механізм Security Rules, який обмежує читання, запис і валідацію даних. У твоєму проєкті необхідно створити аналогічний Rules Engine.

# 6. Які мікросервіси створити

| Сервіс               | Відповідальність                       |
| -------------------- | -------------------------------------- |
| API Gateway          | Маршрутизація, rate limiting           |
| Identity Service     | Реєстрація, login, JWT, refresh tokens |
| Project Service      | Workspace, проєкти, API keys           |
| Database Service     | CRUD, queries, indexes                 |
| Realtime Service     | WebSocket, subscriptions               |
| Rules Service        | Перевірка permissions                  |
| Event Service        | Kafka producers, consumers, outbox     |
| Analytics Service    | Usage metrics, Pandas                  |
| Notification Service | Event-based notifications              |
| Admin Service        | Dashboard, monitoring                  |

Мікросервіси запускаються окремими процесами. Для локального навчання — Docker Compose.

# 7. Всі оптимізації, які варто дослідити

Не просто «зробити швидко», а реалізувати та вимірювати конкретні оптимізації.

**Backend**

- Bun native HTTP server.
- Connection pooling.
- Async I/O.
- Backpressure.
- Batching.
- Streaming.
- Request validation.
- Efficient JSON serialization.
- Caching.
- Rate limiting.
- Idempotency keys.
- Query optimization.
- Prepared statements.
- Pagination: cursor-based.
- Composite indexes.
- N+1 query prevention.

**Distributed systems**

- Kafka partitioning.
- Consumer groups.
- Outbox pattern.
- Retry policies.
- Circuit breakers.
- Dead-letter queues.
- Distributed locks.
- Eventual consistency.
- Horizontal scaling.
- Load balancing.
- Graceful shutdown.
- Service discovery.

**Database**

- PostgreSQL EXPLAIN ANALYZE.
- B-tree / GIN indexes.
- JSONB.
- WAL.
- MVCC.
- RLS.
- PgBouncer.
- Redis caching.
- Cache invalidation.
- Partitioning.
- Vacuum / Analyze.
- Replication як окремий етап.

# 8. SDK для frontend

Це одна з основних цілей проєкту.

Можна зробити npm-пакет:

`@bunbase/sdk`

Він повинен підтримувати:

```
const client = createClient({
  projectId: "proj_123",
  apiKey: "public_key"
});

await client.auth.signUp({
  email: "user@example.com",
  password: "password"
});

await client.auth.signIn({
  email: "user@example.com",
  password: "password"
});

await client.db.collection("posts").insert({
  title: "Hello"
});

await client.db.collection("posts").where("published", "==", true).get();

client.realtime.subscribe("posts", callback);
```

І важливо: SDK — це лише зручна обгортка над API. Усі операції повинні бути доступні також через HTTP API, щоб можна було підключатися без SDK.

# 9. Як я бачу порядок розробки

\#chatgpt-mermaid-\_r_j4\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_j4\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_j4\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_j4\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_j4\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_j4\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_j4\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_j4\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_j4\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_j4\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_j4\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_j4\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_j4\_ p{margin:0;}#chatgpt-mermaid-\_r_j4\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_j4\_ .label text,#chatgpt-mermaid-\_r_j4\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ .node rect,#chatgpt-mermaid-\_r_j4\_ .node circle,#chatgpt-mermaid-\_r_j4\_ .node ellipse,#chatgpt-mermaid-\_r_j4\_ .node polygon,#chatgpt-mermaid-\_r_j4\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ .rough-node .label text,#chatgpt-mermaid-\_r_j4\_ .node .label text,#chatgpt-mermaid-\_r_j4\_ .image-shape .label,#chatgpt-mermaid-\_r_j4\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_j4\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ .rough-node .label,#chatgpt-mermaid-\_r_j4\_ .node .label,#chatgpt-mermaid-\_r_j4\_ .image-shape .label,#chatgpt-mermaid-\_r_j4\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_j4\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_j4\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_j4\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_j4\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_j4\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_j4\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_j4\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_j4\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_j4\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_j4\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_j4\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_j4\_ .icon-shape,#chatgpt-mermaid-\_r_j4\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_j4\_ .icon-shape p,#chatgpt-mermaid-\_r_j4\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_j4\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_j4\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_j4\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_j4\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_j4\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_j4\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_j4\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_j4\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_j4\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_j4\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_j4\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_j4\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_j4\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_j4\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_j4\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_j4\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ .node rect,#chatgpt-mermaid-\_r_j4\_ .node circle,#chatgpt-mermaid-\_r_j4\_ .node ellipse,#chatgpt-mermaid-\_r_j4\_ .node polygon,#chatgpt-mermaid-\_r_j4\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_j4\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_j4\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_j4\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_j4\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_j4\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}1. Bun Core + PostgreSQL2. Auth + Multi-tenancy3. Project Management4. Document Database API5. Security Rules6. Realtime WebSocket7. Redis + Kafka + Outbox8. Microservices9. Analytics + Pandas10. SDK + Dashboard11. Load Testing12. Scaling + Optimization

Моя рекомендація: **не починати з 10 мікросервісів**. Почати з модульного ядра, щоб довести працездатність Auth, CRUD, Rules та Realtime. Потім винести компоненти в окремі процеси. Це дасть змогу реально вивчити distributed systems, а не просто розкласти код по папках.

В результаті в тебе буде навчальна платформа, де ти зможеш підключити будь-який frontend, створити проєкт, отримати власне сховище, авторизацію, realtime subscriptions та SDK.

Це вже повноцінний великий навчальний проєкт рівня backend infrastructure, а не CRUD-пісочниця.

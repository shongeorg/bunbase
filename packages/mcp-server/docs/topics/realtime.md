# Realtime — HTTP nodes + WebSocket subscriptions

Realtime has two related parts:

1. **Realtime nodes** — JSON values at paths like `/stock/delta-2` or `/chat/usr_123/stream`,
   accessible over HTTP or WebSocket messages.
2. **Collection events** — `document.created` / `document.updated` / `document.deleted` emitted when
   documents change through the API or WebSocket.

Both flow through the same reliable pipeline: **PostgreSQL data + outbox in one transaction → relay
→ durable log (Kafka in Bun, NATS JetStream in Go) → Pub/Sub (Redis/Dragonfly) → WebSocket fan-out**.
Delivery is at-least-once; dedupe by `eventId`.

## HTTP realtime API

```ts
const node = await app.realtime.get("/stock/delta-2");
// { path, value, version, updatedAt, exists }  (missing node -> exists: false, value: null)

await app.realtime.set("/stock/delta-2", { status: "low_stock", count: 5 }); // replace value
await app.realtime.update("/stock/delta-2", { count: 4 });                  // shallow merge (PATCH)
await app.realtime.delete("/stock/delta-2");
```

HTTP paths:
`GET/PUT/PATCH/DELETE /v1/projects/:projectId/realtime/path/*` (SDK handles leading slash and URL
encoding). Rules apply to public keys; `read`/`write` must be allowed for the path.

## WebSocket client

```ts
const ws = app.realtime.ws({ reconnect: true });

ws.onStatus((status) => console.log("ws", status)); // idle|connecting|connected|reconnecting|disconnected|error
ws.onEvent((event) => console.log(event.eventType, event.subscription, event.data));
ws.onError((err) => console.warn(err.code, err.message));

await ws.connect();
await ws.ping(); // { ts }

// Subscribe to a collection (document.created/updated/deleted)
const col = await ws.subscribeCollection("products");

// Subscribe to a realtime node or glob (snapshot + live events)
const sub = await ws.subscribePath("/stock/**", {
  onSnapshot: (snapshot) => renderStock(snapshot),
  onEvent: (event) => applyStockEvent(event),
});
// sub.subscription === "path:/stock/**"; sub.snapshot = { exists, value, version, updatedAt } (single node paths)

// Writes over the socket (same RPC-like acks as HTTP)
await ws.set("/store/banner", { title: "Winter sale", active: true });
await ws.update("/store/banner", { active: false });
await ws.delete("/store/banner");

// Unsubscribe / close
await ws.unsubscribeCollection("products");
await ws.unsubscribePath("/stock/**");
await ws.unsubscribeSubscription("path:/stock/**");
ws.disconnect();
```

Notes:

- `subscriptionsCount`, `activeSubscriptions`, `connected`, `status` are available on the client.
- With `reconnect: true`, the socket reconnects with backoff and **re-subscribes** remembered
  subscriptions, forwarding fresh snapshots. `unsubscribe*` removes them from the remembered set.
- Subscription requests are authorized against the current API key + user token at subscribe time.
  If rules deny a subscription, the SDK emits a `BunBaseError` (`RULE_DENIED`).
- Event message shape:

```ts
{
  type: "event",
  subscription: "collection:products" | "path:/stock/**",
  channel: "collection:products" | "path:/stock/**",
  eventId: string,
  eventType: "document.created" | "document.updated" | "document.deleted"
             | "realtime.created" | "realtime.updated" | "realtime.deleted",
  data: { ... },
  ts: number
}
```

- WebSocket URL used by the SDK:
  `/v1/projects/:projectId/realtime/ws?apiKey=<key>&token=<optional JWT>` (ws/wss derived from
  `baseUrl`). In browsers, use the same-origin dev proxy with `ws: true`.
- The WS endpoint accepts string, `Uint8Array`/`Buffer`, or pre-parsed JSON frames and supports
  `ping`, `subscribe`, `unsubscribe`, `get`, `set`, `update`, `delete` messages.

## Common patterns

### Live stock / banner nodes

1. Manager writes `/stock/<productId>` via `app.realtime.set` (or through WS).
2. Storefront subscribes `/stock/**` and `/store/banner` with the public key + optional customer
   token; rules allow anonymous reads on those paths.
3. Every write creates a snapshot for new subscribers and an event for live ones.

### Live order status

1. Customer creates an `orders` document and subscribes to `/order-status/<orderId>`.
2. Manager updates the order document (`PATCH`) and writes `/order-status/<orderId>` with
   `{ status, updatedAt }`.
3. Customer receives both the collection event and the path update in real time.

### Chat (hybrid persistence + instant push)

1. Messages are stored in a `messages` collection via REST/SDK (`documents("messages").create(...)`).
2. To make delivery instant, also write the message (or a lightweight notification) to
   `/chat/<customerId>/stream` via `app.realtime.set(...)`.
3. Manager subscribes to `/chat` (or `/chat/**`) plus the `messages` collection; the customer
   subscribes to `/chat/<customerId>/stream` and their own `messages` rows.
4. Rules decide who may read/write `/chat/**` and messages (e.g. customer reads own stream, manager
   role bypasses via token claim).

### Reconnect and cleanup (SPAs/Astro islands)

```ts
const ws = app.realtime.ws({ reconnect: true });
await ws.connect();
// on route unmount:
ws.destroy(); // closes socket and drops listeners/subscriptions — use for teardown
```

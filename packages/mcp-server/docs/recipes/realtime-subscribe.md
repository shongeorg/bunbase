# Recipe: subscribe to realtime collections and paths

```ts
import { createClient } from "@bunbase/sdk";

const client = createClient({ baseUrl: "http://localhost:3000" });
const app = client.project(projectId, {
  apiKey: publicKey,
  token: () => currentCustomerToken, // optional; needed if rules require auth
});

// 1. WebSocket client with auto-reconnect + re-subscribe
const ws = app.realtime.ws({ reconnect: true });

ws.onStatus((status) => console.log("[ws]", status));
ws.onError((err) => console.warn("[ws error]", err.code, err.message));

ws.onEvent((event) => {
  if (event.subscription === "collection:products") {
    if (event.eventType === "document.created") addProduct(event.data.document ?? event.data);
    if (event.eventType === "document.updated") upsertProduct(event.data.document ?? event.data);
    if (event.eventType === "document.deleted") removeProduct(event.data.documentId ?? event.data.id);
  }
  if (event.subscription === "path:/stock/**") {
    console.log("stock update", event.eventType, event.data);
  }
});

await ws.connect();
await ws.ping();

// 2. Collection subscription (document.created/updated/deleted)
await ws.subscribeCollection("products");

// 3. Realtime path subscription with snapshot + per-subscription handlers
const stockSub = await ws.subscribePath("/stock/**", {
  onSnapshot: (snapshot) => console.log("snapshot", snapshot),
  onEvent: (event) => console.log("stock event", event.eventType, event.data),
});

// Every node's initial snapshot also arrives via explicit get if needed
const delta = await app.realtime.get("/stock/delta-2");

// 4. Writes over the socket (ack = updated node)
await ws.set("/presence/customer-1", { online: true, at: Date.now() });

// 5. Cleanup on route change/unmount
await ws.unsubscribeCollection("products");
await ws.unsubscribePath("/stock/**");
ws.disconnect();
// or ws.destroy() to close and drop all listeners/subscriptions
```

Key points:
- `subscribePath("/stock/**")` matches descendants; `*` matches one segment.
- Subscription snapshots reflect current node values; collection subscriptions deliver changes
  after you subscribe (fetch initial list over REST).
- `event.eventType` for documents: `document.created`, `document.updated`, `document.deleted`.
  For realtime nodes: `realtime.created`, `realtime.updated`, `realtime.deleted`.
- Events carry a unique `eventId`; delivery is at-least-once, so dedupe if you mutate lists by
  event.
- Rules are checked at subscribe time; unauthorized subscriptions raise `RULE_DENIED` and the SDK
  forgets them. Get a fresh token via the `token` getter after sign-in/promotion.
- In Astro/React, instantiate the WS inside a client-side effect (`useEffect` or `<script>`) and
  keep a single instance per page.

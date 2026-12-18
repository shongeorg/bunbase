# Recipe: manager admin panel (orders, chats, products, stock nodes, analytics)

The EcoFlow manager panel is one page with tabs: `orders | chats | products | nodes | analytics`.
Everything is reached through `@bunbase/sdk` / REST / WS with a project-user token whose
`role === "manager"` (promoted via `client.projectUsers.update`).

```ts
import { createClient } from "@bunbase/sdk";

const client = createClient(); // same-origin proxy
let managerToken: string | null = sessionStorage.getItem("ecoflow_manager_token");
const app = client.project(projectId, {
  apiKey: publicKey,
  token: () => managerToken,
});

// Sign in; verify role before showing the admin UI (UI guard only — rules enforce on server)
const session = await app.auth.signIn({ email, password });
if (session.user.data.role !== "manager") throw new Error("Manager access required");
managerToken = session.accessToken;

// --- Orders tab ------------------------------------------------------------
const orders = await app.documents("orders").list({ limit: 50, order: "desc" });
async function setOrderStatus(orderId: string, status: string) {
  await app.documents("orders").update(orderId, {
    status,
    history: [...(existingHistory ?? []), { status, at: new Date().toISOString() }],
  });
  // Push instant status to the customer page:
  await app.realtime.set(`/order-status/${orderId}`, {
    status,
    updatedAt: new Date().toISOString(),
  });
}

// --- Chats tab -------------------------------------------------------------
const messages = await app.documents("messages").list({ limit: 100, order: "desc" });
const ws = app.realtime.ws({ reconnect: true });
ws.onEvent((event) => {
  if (event.subscription === "collection:messages") refreshThread(event.data);
  if (event.subscription === "path:/chat/**") highlightConversation(event.data);
});
await ws.connect();
await ws.subscribeCollection("messages");
await ws.subscribePath("/chat/**");

// --- Products tab (CRUD) ---------------------------------------------------
async function saveProduct(product: { id?: string; data: Record<string, unknown> }) {
  const docs = app.documents("products");
  if (product.id) return docs.update(product.id, product.data);
  return docs.create({ data: product.data });
}
async function deleteProduct(id: string) {
  await app.documents("products").delete(id);
  await app.realtime.delete(`/stock/${id}`);
}

// --- Realtime nodes tab (stock + storefront banner) ------------------------
const stock = await app.realtime.get("/stock"); // or subscribe /stock/**
await app.realtime.set("/stock/delta-2", { status: "low_stock", count: 5 });
await app.realtime.set("/store/banner", {
  title: "Winter sale",
  subtitle: "Backup power for home and travel",
  discountText: "-15%",
  active: true,
});
await app.realtime.delete("/stock/old-model");

const nodesWs = app.realtime.ws({ reconnect: true });
nodesWs.onEvent((e) => {
  if (e.subscription === "path:/stock/**") renderStockTree(e);
});
await nodesWs.connect();
await nodesWs.subscribePath("/stock/**");

// --- Analytics tab ---------------------------------------------------------
const overview = await client.analytics.overview(projectId, { window: "24h" });
// overview.requests / errors / errorRate / avgLatencyMs / p95LatencyMs /
// activeConnections / activeSubscriptions / series / endpoints / statusCodes / recentErrors
```

Security notes:
- Rules for manager-only writes:
  `update/delete: "auth != null && auth.token.role == \"manager\""`.
- The manager's project-user token is scoped to this project (`aud = projectId`).
- If a session was created before promotion, sign out/in to get a new JWT with `role: "manager"`.
- Analytics is a platform-owner endpoint (`client.analytics`, platform JWT), not the project-user
  token. In the EcoFlow demo, owner-level platform auth is used for the analytics tab; if the
  manager is a project user only, route analytics through your own server/owner script or extend
  the app with an owner login.
- Handle `RULE_DENIED` with a visible toast; it usually means the token lacks the manager claim or
  rules were not republished.

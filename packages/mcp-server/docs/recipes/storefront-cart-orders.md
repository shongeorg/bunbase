# Recipe: storefront catalog, cart and order status (EcoFlow pattern)

Assumed collections: `products` (public read), `orders` (customer creates/reads own, manager
updates), optional `promo_codes`. Realtime paths: `/stock/<productId>`, `/store/banner`,
`/order-status/<orderId>`.

```ts
import { createClient } from "@bunbase/sdk";

const client = createClient(); // browser: same-origin proxy -> BunBase

// --- Anonymous catalog (public key only) -----------------------------------
const catalog = client.project(projectId, { apiKey: publicKey });
const products = await catalog.documents("products").list({ limit: 100, order: "asc" });

// Live stock status nodes (public read per rules)
const publicWs = catalog.realtime.ws({ reconnect: true });
publicWs.onEvent((event) => {
  if (event.subscription === "path:/stock/**") updateStockBadge(event.data);
  if (event.subscription === "path:/store/banner") updateBanner(event.data);
});
await publicWs.connect();
await publicWs.subscribePath("/stock/**");
await publicWs.subscribePath("/store/banner");

// --- Authenticated customer ------------------------------------------------
let token: string | null = sessionStorage.getItem("ecoflow_token");
const shop = client.project(projectId, { apiKey: publicKey, token: () => token });

// Sign in or sign up (returns ProjectUserSession with user + accessToken)
const session = await shop.auth.signIn({ email, password });
token = session.accessToken;
const customerId = session.user.id;

// Apply promo code by fetching it with the public catalog client (if promo_codes allow read)
// or via a server-side function; validate `active`, `expiresAt`, `minSubtotal` in app code.
const subtotal = cart.reduce((sum, line) => sum + line.price * line.qty, 0);
const discount = typeof promo?.percent === "number" ? Math.round(subtotal * promo.percent / 100) : 0;

// Create the order (rules require request.data.customerId == auth.uid)
const order = await shop.documents("orders").create({
  data: {
    customerId,
    customerEmail: session.user.email,
    items: cart.map((l) => ({ productId: l.productId, name: l.name, price: l.price, qty: l.qty })),
    subtotal,
    discount,
    total: Math.max(0, subtotal - discount),
    promoCode: promo?.code ?? null,
    status: "pending",
    createdAt: new Date().toISOString(),
  },
});
const orderId = order.id;

// Manager pushes status updates to the realtime node:
//   await managerApp.realtime.set(`/order-status/${orderId}`, { status, updatedAt })
await shop.realtime.set(`/order-status/${orderId}`, { status: "pending", updatedAt: Date.now() });

// Customer subscribes to live order status (+ own orders collection)
const orderWs = shop.realtime.ws({ reconnect: true });
orderWs.onEvent((event) => {
  if (event.subscription === `path:/order-status/${orderId}`) renderStatus(event.data?.value);
  if (event.subscription === "collection:orders") renderOrders(event.data);
});
await orderWs.connect();
await orderWs.subscribePath(`/order-status/${orderId}`);
await orderWs.subscribeCollection("orders");

// My orders (rules filter rows to customerId == auth.uid, or manager sees all)
const myOrders = await shop.documents("orders").list({ limit: 20, order: "desc" });
```

Checklist:
- Cart/promo state can live in `localStorage` (non-secret); the customer token in the EcoFlow
  storefront lives in `sessionStorage`, never the platform access token.
- Checkout must compute totals server-side too if you add a trusted function; browser totals are
  only UI. With public keys, a malicious client could write arbitrary order fields unless you
  validate them in a trusted server/manager step.
- Products created/updated by manager trigger `document.*` events for live catalog subscribers.
- `/stock/*` rule for writes should require `auth.token.role == "manager"`.
- Manager UI reads `orders` via its project-user token with role `manager`; legacy seeded orders
  without a matching project user remain manager-only.

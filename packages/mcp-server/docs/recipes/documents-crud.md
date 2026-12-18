# Recipe: documents CRUD, filtering and pagination

```ts
import { createClient } from "@bunbase/sdk";

const client = createClient({ baseUrl: "http://localhost:3000" });
const app = client.project(projectId, {
  apiKey: publicKey,
  token: () => userToken, // optional
});

const products = app.documents("products");

// Create (id optional; if given must be a valid document id)
const created = await products.create({
  id: "delta-2",
  data: {
    name: "EcoFlow DELTA 2",
    categoryId: "portable",
    price: 42000,
    featured: true,
    specs: { capacityWh: 1024 },
  },
});
console.log(created.version); // 1

// Get one
const one = await products.get("delta-2");

// List page 1 (newest first by default)
const page1 = await products.list({ limit: 20, order: "desc" });

// Next page with cursor (same options/order!)
const page2 = page1.nextCursor
  ? await products.list({ limit: 20, order: "desc", cursor: page1.nextCursor })
  : null;

// Equality filter via JSONB containment (top-level keys)
const featured = await products.list({ where: { featured: true, categoryId: "portable" } });

// PATCH: shallow merge into existing data -> version + 1
const patched = await products.update("delta-2", { price: 39999 });
// patched.data keeps name/categoryId/specs; patched.version === 2

// PUT: full replacement of data -> version + 1
const replaced = await products.replace("delta-2", {
  name: "EcoFlow DELTA 2",
  categoryId: "portable",
  price: 39999,
  featured: false,
});
// replaced.data no longer has specs; replaced.version === 3

// Delete
await products.delete("delta-2");
```

Calendar / list pitfalls:
- `limit` max 100; default 20.
- `where` supports equality/containment only; no comparison operators. Fetch and filter client-side
  for ranges.
- A missing document that the caller cannot read returns `404 DOCUMENT_NOT_FOUND` when the rule
  hides it (or `403 RULE_DENIED` when the rule rejects outright).
- With a public key, create/update/delete are checked against published rules; with a secret key
  they bypass rules.
- Every mutation also emits realtime events (`document.created` etc.) to `subscribeCollection`
  subscribers.

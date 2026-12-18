# Collections & documents (data plane + owner management)

## Collections (owner JWT)

Collections are created implicitly on first document create, or explicitly by the owner:

```ts
const collections = await client.collections.list(projectId);     // GET    /v1/projects/:id/collections
const c = await client.collections.create(projectId, "products"); // POST   /v1/projects/:id/collections
await client.collections.delete(projectId, "products");           // DELETE /v1/projects/:id/collections/:name
```

`collections.create` accepts either a string or `{ name }`. Names must be valid identifiers
(lowercase letters, digits, underscores). Deleting a collection deletes its documents.

## Documents API

Obtain a project client with an API key (public + optional user token, or secret key for full access):

```ts
const app = client.project(projectId, {
  apiKey: publicKey,
  token: () => currentUserToken, // optional; getter is re-read on every request
});

const products = app.documents("products");
```

| Method | HTTP | Notes |
|---|---|---|
| `products.list(options?)` | `GET .../collections/products/documents` | `{ limit?, cursor?, order?: "asc"\|"desc", where? }` → `{ documents, nextCursor }` |
| `products.create({ data, id? })` | `POST .../documents` | `id` optional (server generates one) |
| `products.get(id)` | `GET .../documents/:docId` | `404 DOCUMENT_NOT_FOUND` when missing/denied by filter |
| `products.update(id, partial)` | `PATCH .../documents/:docId` | **Shallow merge** into existing `data`; returns new doc + bumped `version` |
| `products.replace(id, data)` | `PUT .../documents/:docId` | Full replacement of `data` |
| `products.delete(id)` | `DELETE .../documents/:docId` | `204` |

Document shape:

```ts
type DocumentRecord = {
  id: string;
  projectId: string;
  collection: string;
  data: Record<string, unknown>;
  version: number;      // starts at 1, increments on every update/replace
  createdAt: string;    // ISO
  updatedAt: string;    // ISO
};
```

### Pagination

```ts
const first = await products.list({ limit: 20, order: "asc" });
const second = first.nextCursor
  ? await products.list({ limit: 20, order: "asc", cursor: first.nextCursor })
  : { documents: [], nextCursor: null };
```

- `limit` default 20 (max 100), `order` default `"desc"` (by creation/id ordering).
- `nextCursor` is `null` on the last page.
- Cursor pagination is stable for keyset-style browsing; do not mix `order` between pages.

### Filtering (`where`)

`where` is a JSON object matched with **JSONB containment** — top-level keys must equal the given
values exactly (`{ categoryId: "portable", featured: true }`). Nested objects match recursively as
containment; arrays match if the stored array contains provided elements. There are no operators
(`$gt`, `$in`, etc.). For ranges/sorting beyond equality, fetch the collection or use analytics.

### Rules enforcement

- Public key + no/another user token: every create/read/update/delete/list row is checked against
  **published Security Rules** (default deny → `403 RULE_DENIED`).
- `list` returns only documents that pass the `read` rule; the static `read` rule is still checked
  when the collection is empty.
- Secret key, default `createClient()` session bearer, or project owner platform JWT (on a project
  client without API key) bypass rules.
- `PATCH` evaluates the `update` rule with `document` = existing document and `request.data` = the
  merged result that will be written.
- `version` increments atomically; the same transaction writes an outbox row so subscribers receive
  `document.created` / `document.updated` / `document.deleted` events.

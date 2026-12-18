# Security Rules Engine

BunBase uses its own safe expression engine (lexer → recursive-descent parser → AST →
interpreter). `eval` / `new Function` are never used.

## Lifecycle (control plane)

```ts
const state = await client.rules.get(projectId);
// { projectId, draft, published, version, updatedAt, publishedAt }

await client.rules.saveDraft(projectId, rulesObject); // PUT  /v1/projects/:id/rules  (validates syntax/shape)
await client.rules.publish(projectId);                // POST /v1/projects/:id/rules/publish -> version + 1
const result = await client.rules.test(projectId, {    // POST /v1/projects/:id/rules/test
  action: "read",
  collection: "posts",
  auth: { uid: "u1", email: "u1@example.com" }, // null / omitted = anonymous
  document: { ownerId: "u1" },
  requestData: { ... },
  method: "GET",
});
// -> { allowed, reason, action, evaluated: "collection" | "realtime" }
```

- **Only `published` rules affect live traffic.** Draft changes are ignored until published.
- Invalid rules fail the draft save with `400 INVALID_RULES` and `details` explaining the issue.
  `rules.test` can optionally evaluate the draft without publishing.
- `rules.test` also accepts a raw `rules` object to try a candidate without saving.

## Rule document shape

```json
{
  "collections": {
    "products": { "read": "true" },
    "orders": {
      "read": "auth != null && (document.customerId == auth.uid || auth.token.role == \"manager\")",
      "create": "auth != null && request.data.customerId == auth.uid",
      "update": "auth != null && auth.token.role == \"manager\"",
      "delete": "false"
    },
    "posts": {
      "read": "auth != null",
      "create": "auth != null && request.data.ownerId == auth.uid",
      "update": "auth.uid == document.ownerId",
      "delete": "auth.uid == document.ownerId"
    },
    "*": { "read": "auth != null" }
  },
  "realtime": {
    "/rooms/**": { "read": "auth != null", "write": "auth != null" },
    "/stock/*": { "read": "true", "write": "auth != null && auth.token.role == \"manager\"" },
    "/chat/**": { "read": "auth != null", "write": "auth != null" },
    "/store/banner": { "read": "true", "write": "auth != null && auth.token.role == \"manager\"" }
  }
}
```

Each collection entry has four actions: `read`, `create`, `update`, `delete`. Realtime paths have
`read` and `write`. Omitted collection/action or path → **deny** (default deny). `"*"` is a fallback
collection for rules not defined on a specific collection.

## Expression syntax

- Literals: `null`, `true`, `false`, numbers, strings (`'...'` or `"..."`), arrays `[a, b]`.
- Paths: `auth.uid`, `auth.email`, `auth.token.<claim>`, `document.<field>`,
  `request.method`, `request.path`, `request.data.<field>`, `request.collection`, `request.docId`.
- Operators: `||`, `&&`, `!`, `==`, `!=`, `===`, `!==`, `<`, `<=`, `>`, `>=`, `in`, unary `-`,
  parentheses, `//` comments.
- No function calls, no arbitrary property access, no assignment.

## Semantics you must remember

- `==` / `!=` treat `null` and `undefined` as equal; other comparisons are strict.
- Missing fields evaluate to `undefined`, not an error. Accessing a property of `null` must be
  guarded (`auth != null && ...`) — short-circuit `&&`/`||` protects it.
- The rule must return exactly a boolean; any other value (including `undefined`) denies.
- Documents: `document` is the stored document for `read`/`update`/`delete` (for `create` it is the
  new data). `request.data` is the incoming data for `create`/`update`; absent on `read` (for
  `PATCH`, `document` = old document and `request.data` = merged result to be written).
- `list`: rows failing `read` are filtered out; the static `read` rule is still checked even when
  the collection is empty (so `false` rejects the whole request with `RULE_DENIED`).
- Realtime: `document` is the current node value; `request.data` is the new value for writes.
  Multiple glob patterns: the most specific one wins. `*` matches one path segment, `**` matches
  all descendants (e.g. `/chat/**` covers `/chat/abc/stream`).
- Context by caller: anonymous = `auth == null`; public key + project-user JWT = `auth.uid`,
  `auth.email`, `auth.token.*` claims (including top-level JWT claims such as
  `auth.token.role` for project roles); secret key / platform owner = rules bypassed entirely.

## Testing rules before publishing

```ts
const checks = [
  { action: "read", collection: "orders", auth: null },
  { action: "read", collection: "orders", auth: { uid: "usr_1" }, document: { customerId: "usr_1" } },
  { action: "update", collection: "orders", auth: { uid: "usr_mgr" }, document: { customerId: "usr_1" } },
  { action: "write", path: "/stock/delta-2", auth: null },
];
for (const input of checks) {
  const res = await client.rules.test(projectId, input);
  console.log(input.action, res.allowed, res.reason);
}
```

# Recipe: save, test and publish Security Rules

```ts
import { createClient } from "@bunbase/sdk";

const owner = createClient({ baseUrl: "http://localhost:3000" });
await owner.auth.signIn({ email: "admin@bunbase.local", password: "admin!123456" });

const rules = {
  collections: {
    products: { read: "true", create: "auth != null && auth.token.role == \"manager\"",
      update: "auth != null && auth.token.role == \"manager\"",
      delete: "auth != null && auth.token.role == \"manager\"" },
    orders: {
      read: "auth != null && (document.customerId == auth.uid || auth.token.role == \"manager\")",
      create: "auth != null && request.data.customerId == auth.uid",
      update: "auth != null && auth.token.role == \"manager\"",
      delete: "auth != null && auth.token.role == \"manager\"",
    },
    messages: {
      read: "auth != null && (document.customerId == auth.uid || auth.token.role == \"manager\")",
      create: "auth != null && request.data.senderId == auth.uid",
      update: "auth != null && auth.token.role == \"manager\"",
      delete: "false",
    },
  },
  realtime: {
    "/stock/*": { read: "true", write: "auth != null && auth.token.role == \"manager\"" },
    "/store/banner": { read: "true", write: "auth != null && auth.token.role == \"manager\"" },
    "/order-status/*": { read: "true", write: "auth != null && auth.token.role == \"manager\"" },
    "/chat/**": { read: "auth != null", write: "auth != null" },
  },
};

// 1. Save draft (validates syntax & shape; 400 INVALID_RULES on failure)
const draft = await owner.rules.saveDraft(projectId, rules);
console.log("draft version", draft.version);

// 2. Simulate before publishing (tests draft by default)
const checks = [
  { action: "read", collection: "products", auth: null },
  { action: "read", collection: "orders", auth: null, document: { customerId: "u1" } },
  { action: "create", collection: "orders", auth: { uid: "u1" },
    requestData: { customerId: "u1" } },
  { action: "update", collection: "orders", auth: { uid: "u1" },
    document: { customerId: "u1" }, requestData: { status: "paid" } },
  { action: "write", path: "/stock/delta-2", auth: null, requestData: { count: 1 } },
];
for (const input of checks) {
  const result = await owner.rules.test(projectId, input);
  console.log(input.action, input.collection ?? input.path, "->", result.allowed, result.reason);
}

// 3. Publish — only now do the rules affect live traffic
const published = await owner.rules.publish(projectId);
console.log("live rules version", published.version, published.publishedAt);
```

Checklist:
- Draft is ignored by traffic; only `published` rules are enforced.
- Default deny: if a collection action / realtime path is missing, access is denied.
- To let a test simulate a JWT claim like `role`, note `rules.test` auth input supports `uid`/`email`;
  for claim-sensitive rules, verify end-to-end with an actual project-user token (sign in and call
  the API) or craft the test using `rules` with an `auth` object if supported by your backend.
- `auth != null && ...` short-circuits, so accessing `auth.token.role` is safe for anonymous users
  when guarded.
- Re-run `saveDraft` + `publish` after changes; the version increments.

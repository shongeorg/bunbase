# Recipe: bootstrap a project from a script

Use a platform account to create a workspace, a project, save the secret key once, and publish
initial Security Rules. Run with `bun run scripts/bootstrap.ts` (import `@bunbase/sdk` from this
monorepo or install it in your app).

```ts
import { createClient } from "@bunbase/sdk";

const baseUrl = process.env.BUNBASE_API_URL ?? "http://localhost:3000";
const client = createClient({ baseUrl });

await client.auth.signIn({
  email: process.env.BUNBASE_EMAIL ?? "admin@bunbase.local",
  password: process.env.BUNBASE_PASSWORD ?? "admin!123456",
});

const workspace = await client.workspaces.create({ name: "EcoFlow" });
const { project, apiKeys } = await client.projects.create(workspace.id, {
  name: "EcoFlow Shop",
});

// Secret key is returned ONLY here — persist it in your server env right now.
console.log("projectId =", project.id);
console.log("publicKey =", apiKeys.public.key);
console.log("secretKey =", apiKeys.secret.key);

await client.rules.saveDraft(project.id, {
  collections: {
    products: { read: "true" },
    orders: {
      read: "auth != null && document.customerId == auth.uid",
      create: "auth != null && request.data.customerId == auth.uid",
      update: "auth != null && auth.token.role == \"manager\"",
      delete: "auth != null && auth.token.role == \"manager\"",
    },
  },
  realtime: {
    "/stock/*": { read: "true", write: "auth != null && auth.token.role == \"manager\"" },
  },
});
const published = await client.rules.publish(project.id);
console.log("rules version", published.version);
```

Notes:
- Collections are auto-created by the first `documents(collection).create(...)`; you can also call
  `client.collections.create(project.id, "products")`.
- Publish rules **before** exposing the public key to a browser app; default deny returns
  `403 RULE_DENIED`.
- `projects.create` always issues one public and one secret key. Create extra keys later with
  `client.apiKeys.create(project.id, { type: "public", name: "web" })`.

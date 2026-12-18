# Workspaces, projects and API keys (control plane)

All of these require an authenticated platform client (`client.auth.signIn` / `restoreSession`).

## Workspaces

```ts
const workspaces = await client.workspaces.list();        // GET /v1/workspaces
const workspace = await client.workspaces.create({ name: "My SaaS" });
// POST /v1/workspaces -> { id, accountId, name, createdAt }
```

Helper to list/create projects in a workspace:

```ts
const projectsApi = client.workspaces.projects(workspace.id);
const list = await projectsApi.list();
const created = await projectsApi.create({ name: "My App" });
```

## Projects

```ts
const { project, apiKeys } = await client.projects.create(workspace.id, { name: "My App" });
// POST /v1/workspaces/:workspaceId/projects

const overview = await client.projects.get(project.id); // GET /v1/projects/:projectId
const projects = await client.projects.list(workspace.id); // GET /v1/workspaces/:workspaceId/projects
await client.projects.delete(project.id); // DELETE /v1/projects/:projectId (cascades data)
```

`projects.create` returns:

```ts
{
  project: { id, workspaceId, name, status, createdAt, updatedAt },
  apiKeys: {
    public: ApiKeyRecord, // key: "bb_pk_live_..."
    secret: ApiKeyRecord, // key: "bb_sk_live_..." shown ONLY here
  }
}
```

`projects.get` returns the project plus:

```ts
{
  stats: { collections, documents, realtimeNodes, apiKeys },
  publicKeys: [{ id, name, key, createdAt }]
}
```

A foreign project (owned by another account) returns `404 PROJECT_NOT_FOUND` — the API never leaks
whether it exists.

## API keys

```ts
const keys = await client.apiKeys.list(projectId);       // GET    /v1/projects/:projectId/api-keys
const extra = await client.apiKeys.create(projectId, { type: "public", name: "storefront" });
// POST /v1/projects/:projectId/api-keys  -> ApiKeyRecord with `key` once
await client.apiKeys.revoke(projectId, extra.id);        // DELETE /v1/projects/:projectId/api-keys/:keyId
```

Key semantics:

| Type | Prefix | Stored | Rules / RLS | Where it may live |
|---|---|---|---|---|
| `public` | `bb_pk_live_` | hash + prefix | **Enforced** (default deny) | Browser, SSR, mobile app |
| `secret` | `bb_sk_live_` | hash + prefix | **Bypassed** (trusted server) | Server-only env vars / secret store |

- Secret key plaintext is returned **only once** at creation. Later responses contain prefix/metadata
  only. It is stored hashed.
- Revoked keys immediately fail with `INVALID_API_KEY` (401).
- A key issued for another project fails with `API_KEY_PROJECT_MISMATCH` (403).
- Public keys are rate-limited per key per minute (`RATE_LIMIT_MAX`, default 600) and can trigger
  `429 RATE_LIMITED`.
- Each project is created with one public + one secret key automatically.

## Typical bootstrap script

```ts
const client = createClient({ baseUrl: "http://localhost:3000" });
await client.auth.signIn({ email, password });

const ws = await client.workspaces.create({ name: "Acme" });
const { project, apiKeys } = await client.projects.create(ws.id, { name: "Storefront" });

console.log({ projectId: project.id, publicKey: apiKeys.public.key });
// Save `apiKeys.secret.key` in your server env NOW — it is never shown again.
```

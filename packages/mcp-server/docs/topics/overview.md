# BunBase SDK — Overview

BunBase is a self-hosted Backend-as-a-Service. Applications talk to it **only** through the
`@bunbase/sdk` client (or the same REST + WebSocket API directly). There is no mock layer: every
SDK call is a thin wrapper over a real HTTP/WS request.

## Two planes

| Plane | Who uses it | SDK surface | Auth |
|---|---|---|---|
| **Control plane** | You / the project owner (dashboard, scripts) | `client.auth`, `client.workspaces`, `client.projects`, `client.apiKeys`, `client.collections`, `client.rules`, `client.projectUsers`, `client.analytics` | Platform access token (`Authorization: Bearer <accessToken>`) stored **only in memory** by the SDK |
| **Data plane** | Your application (browser, SSR, mobile, AI agents) | `client.project(projectId, { apiKey, token? })` → `documents`, `realtime`, `auth`, `projectUsers` (no — users are owner-only) | `x-api-key: <public or secret key>` + optional project-user JWT (or platform owner JWT) |

## Client setup

```ts
import { createClient, isBunBaseError } from "@bunbase/sdk";

// Browser with same-origin proxy (Vite/Astro): omit baseUrl -> uses window.location.origin.
const browserClient = createClient();

// Server / scripts: explicit base URL (Bun :3000 legacy or Go :3100).
const serverClient = createClient({ baseUrl: "http://localhost:3000" });
```

- `baseUrl` is the API origin. Empty/omitted in a browser means "same origin" (use a dev proxy for
  `/v1` + WS + `/health` so the HttpOnly refresh cookie works without CORS).
- `credentials` defaults to `"include"`, so the `bb_refresh` HttpOnly cookie is sent on
  `/v1/auth/*` requests.
- Optional `fetch`, `WebSocket`, `credentials` overrides exist for tests, SSR and Node/Bun polyfills.

## Golden rules for agents

1. **Never invent methods.** Read the SDK source (`packages/sdk/src/client.ts`, `realtime.ts`,
   `types.ts`) or call the `bunbase_sdk_search` / `bunbase_sdk_guide` tools.
2. **Never persist access tokens** in `localStorage` / `sessionStorage` for platform accounts.
   Keep the platform session in memory; the SDK restores it from the HttpOnly refresh cookie via
   `client.auth.restoreSession()`. (Project-user tokens returned by `project.auth.signIn` are
   application-owned; the EcoFlow storefront stores its customer token in `sessionStorage`.)
3. **Every data-plane request needs an API key** (`x-api-key`). Public keys are not secrets;
   access is controlled by Security Rules + optional user JWT. Secret keys bypass rules and must
   never ship to a browser.
4. **Rules are default-deny** and only `published` rules apply. Draft + publish via `client.rules`.
5. **Realtime has two layers:** HTTP `realtime.get/set/update/delete` for one-shot writes and
   WebSocket subscriptions for live fan-out. Persisted collection changes and realtime nodes both
   travel through the transactional outbox → log → Pub/Sub → WebSocket pipeline.
6. **Errors are normalized** into `BunBaseError` (`status`, `code`, `details`, `body`). Switch on
   `error.code`, not on message text.

## Minimal end-to-end example

```ts
import { createClient } from "@bunbase/sdk";

const owner = createClient({ baseUrl: "http://localhost:3000" });

// 1. Platform session (control plane)
await owner.auth.signIn({ email: "admin@bunbase.local", password: "admin!123456" });
const workspace = await owner.workspaces.create({ name: "My App" });
const { project, apiKeys } = await owner.projects.create(workspace.id, { name: "Shop" });
const publicKey = apiKeys.public.key!; // shown once — store it in your app config

// 2. Publish Security Rules before serving traffic
await owner.rules.saveDraft(project.id, {
  collections: {
    products: { read: "true" },
  },
});
await owner.rules.publish(project.id);

// 3. Data plane (web app / storefront)
const app = owner.project(project.id, { apiKey: publicKey });
const products = app.documents("products");
await products.create({ id: "p1", data: { name: "Delta 2", price: 42000 } });
const page = await products.list({ limit: 20, order: "desc" });

// 4. Realtime
const ws = app.realtime.ws({ reconnect: true });
ws.onEvent((event) => console.log(event.eventType, event.data));
await ws.connect();
await ws.subscribeCollection("products");
```

Next: `topic:auth`, `topic:projects`, `topic:data`, `topic:rules`, `topic:realtime`,
`topic:project-users`, `topic:analytics`, `topic:errors`, `topic:backends`.

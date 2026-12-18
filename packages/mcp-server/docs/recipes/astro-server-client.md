# Recipe: Astro SSR storefront client (EcoFlow pattern)

The EcoFlow storefront (`apps/ecoflow-store`) is Astro 7 SSR with `@astrojs/node`. It talks to
BunBase only through `@bunbase/sdk` — server-side via a Bun/Node client, browser-side via the
same-origin dev proxy.

## Astro config proxy (same-origin browser calls + refresh cookie)

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import node from "@astrojs/node";

const API_TARGET = process.env.BUNBASE_API_URL ?? "http://localhost:3000";

export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  server: { port: 4321 },
  vite: {
    server: {
      proxy: {
        "/v1": { target: API_TARGET, changeOrigin: true, ws: true },
        "/health": { target: API_TARGET, changeOrigin: true },
      },
    },
  },
});
```

Switch backends with `BUNBASE_API_URL=http://localhost:3100 bun run --cwd apps/ecoflow-store dev`.

## Server-side client (.astro frontmatter / API routes / endpoints)

```ts
// src/lib/server/bunbase.ts
import { createClient } from "@bunbase/sdk";

const baseUrl = process.env.BUNBASE_API_URL ?? "http://localhost:3000";

export function createServerClient() {
  // No cookies needed for public-key catalog reads.
  return createClient({ baseUrl });
}

export function serverProject(projectId: string, apiKey: string, token?: string) {
  return createServerClient().project(projectId, { apiKey, token });
}
```

```astro
---
// src/pages/index.astro
import { createServerClient } from "../lib/server/bunbase";
import { PROJECT_ID, PUBLIC_KEY } from "../lib/config";

const client = createServerClient();
const app = client.project(PROJECT_ID, { apiKey: PUBLIC_KEY });
const { documents: products } = await app.documents("products").list({ limit: 100, order: "asc" });
---
<ul>
  {products.map((p) => (
    <li data-id={p.id}>{String(p.data.name)} — {String(p.data.price)}</li>
  ))}
</ul>
```

## Browser-side project client (customer session)

```ts
// Browser <script> in an Astro page / island
import { createClient } from "@bunbase/sdk";

const SESSION_KEY = "ecoflow_session";
let token: string | null = sessionStorage.getItem(SESSION_KEY);

const client = createClient(); // same-origin -> Astro proxy -> BunBase
const app = client.project(PROJECT_ID, { apiKey: PUBLIC_KEY, token: () => token });

const session = await app.auth.signIn({ email, password });
token = session.accessToken;
sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, user: session.user }));

// Realtime: use the same project client so the token getter is shared
const ws = app.realtime.ws({ reconnect: true });
await ws.connect();
await ws.subscribePath("/stock/**");
```

Notes:
- Never put the secret key or `BUNBASE_API_URL` server internals into `PUBLIC_*` variables.
- `PUBLIC_BUNBASE_API_URL` is optional only if you intentionally call BunBase cross-origin; the
  default same-origin proxy avoids CORS and keeps `/v1/auth` refresh-cookie behavior intact.
- Use `import.meta.env.SSR` guards for browser-only APIs (`sessionStorage`, `WebSocket`).
- Await every `create/update/delete` call before redirecting/rerendering; errors are `BunBaseError`.
- Astro `client:only`/island scripts should destroy their WebSocket (`ws.destroy()`) on route leave.

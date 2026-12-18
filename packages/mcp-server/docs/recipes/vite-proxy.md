# Recipe: Vite + React dev proxy (memory-only platform session)

The demo console (`apps/demo-frontend`) keeps the platform access token in memory and relies on the
`bb_refresh` HttpOnly cookie. Same-origin `/v1` proxying makes the cookie work without CORS.

```js
// vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const API_TARGET = process.env.VITE_API_PROXY_TARGET ?? "http://localhost:3000";
const proxy = {
  "/v1": { target: API_TARGET, changeOrigin: true, ws: true },
  "/health": { target: API_TARGET, changeOrigin: true },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
});
```

Point the console at the Go backend without code changes:

```bash
VITE_API_PROXY_TARGET=http://localhost:3100 bun run dev:console
```

Client setup in React:

```js
// apps/demo-frontend/src/services/sdk.js
import { createClient } from "@bunbase/sdk";

const baseUrl = import.meta.env.VITE_API_URL?.trim(); // optional direct URL
export const bunbase = createClient(baseUrl ? { baseUrl } : {});
```

Rules of thumb:
- With the proxy, leave `baseUrl` empty in browser code (`createClient()`) so requests go to the
  Vite origin (`/v1/...`); `ws: true` is required for `/v1/projects/:id/realtime/ws`.
- Never expose `VITE_*` secrets in Vite env (they are embedded in the bundle). Only public keys
  belong in browser env.
- On page load, call `await bunbase.auth.restoreSession()` to recover the platform session from
  the HttpOnly cookie; keep the returned access token in memory only.
- For a production static build, either serve the SPA behind a reverse proxy that forwards `/v1`
  + WS + `/health` to BunBase, or configure CORS/cookie settings explicitly.
- After changing `.env` or proxy target, restart the dev server (never leave it stopped).

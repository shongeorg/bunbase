# Prompt: BunBase SDK onboarding

Use the BunBase MCP tools to answer accurately:

1. Call `bunbase_sdk_guide` with topic `overview`, then the relevant topic(s):
   `auth`, `projects`, `data`, `project-users`, `rules`, `realtime`, `analytics`, `errors`,
   `backends`.
2. Use `bunbase_sdk_search` to check exact SDK method names/signatures before writing code —
   never invent methods.
3. Use `bunbase_sdk_example` for a runnable snippet (e.g. `browser-session`, `documents-crud`,
   `realtime-subscribe`, `storefront-cart-orders`).
4. Read resources `bunbase://docs/quickstart`, `bunbase://docs/sdk-reference`,
   `bunbase://docs/rest-api` when you need the complete surface.

Project context (optional): **{{projectType}}**

Deliver:
- A short architecture summary (control plane vs data plane; public vs secret key; rules default
  deny; memory-only platform session).
- The exact `@bunbase/sdk` calls needed, with imports and TypeScript types.
- Security Rules draft for the collections/paths you use, and how to test + publish them.
- Error-handling notes for the likely error codes.
- Reminder: tokens never in `localStorage`; project-user tokens passed via the `token` getter on
  `client.project(...)`; public key only in browser code.

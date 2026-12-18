# Platform auth (control plane)

`client.auth` manages platform accounts (the people who create workspaces and projects).

## Methods

| Method | Request | Returns |
|---|---|---|
| `client.auth.signUp({ email, password, name? })` | `POST /v1/auth/signup` | `AuthSession` |
| `client.auth.signIn({ email, password })` | `POST /v1/auth/signin` | `AuthSession` |
| `client.auth.restoreSession()` | `POST /v1/auth/refresh` (cookie) | `AuthSession \| null` |
| `client.auth.refresh()` | `POST /v1/auth/refresh` | `AuthSession` |
| `client.auth.signOut()` | `POST /v1/auth/signout` | `void` |
| `client.auth.me()` | `GET /v1/auth/me` | `Account` |
| `client.getSession()` / `client.getAccessToken()` / `client.isAuthenticated()` | in-memory session | — |
| `client.onAuthChange(listener)` | subscribe to session changes | unsubscribe fn |
| `client.setSession(session)` / `client.clearSession()` | manual session control | — |

`AuthSession` shape:

```ts
{
  account: { id, email, name, role: "admin" | "user", createdAt },
  accessToken: string,
  tokenType: "Bearer",
  expiresIn: number // seconds
}
```

## Token lifecycle — important rules

- The **access token lives only in SDK/client memory**. Never write it to `localStorage` or
  `sessionStorage`.
- The **refresh token is an HttpOnly cookie** named `bb_refresh` (`Path=/v1/auth`,
  `SameSite=Lax`, `Secure` in production). JavaScript cannot read it.
- On a `401` for an authenticated platform request, the SDK performs **single-flight auto-refresh**
  (one `POST /v1/auth/refresh` even for concurrent 401s) and retries the original request once.
- After a page reload, call `await client.auth.restoreSession()`. It returns `null` when there is no
  valid refresh cookie.
- `signOut()` clears the in-memory session and revokes/clears the refresh cookie server-side.
- In a browser, use a **same-origin dev proxy** for `/v1` and `/health` so the refresh cookie is
  sent automatically. In Bun/Node scripts, `credentials: "include"` is the default; when a custom
  `fetch` is injected (SSR proxy), forward `Cookie` headers yourself.

## Browser reload pattern

```ts
import { createClient } from "@bunbase/sdk";

export const client = createClient(); // same-origin (proxy -> API)

let session = await client.auth.restoreSession();
if (!session) {
  // show sign-in screen
}

client.onAuthChange((next) => {
  session = next;
  updateUi(next?.account ?? null);
});

async function signIn(email: string, password: string) {
  const result = await client.auth.signIn({ email, password });
  return result.account;
}

async function signOut() {
  await client.auth.signOut();
}
```

## Seed admin (local development)

`admin@bunbase.local` / `admin!123456` after `bun run migrate` (Bun) or `go run ./cmd/migrate`
(Go). Never hardcode these credentials in production code.

## Errors

- `INVALID_CREDENTIALS` (401) — wrong email/password.
- `INVALID_TOKEN` / `MISSING_TOKEN` (401) — expired/absent access token.
- `EMAIL_TAKEN` (409) — sign-up with existing email.
- `VALIDATION_ERROR` (422) — malformed payload.

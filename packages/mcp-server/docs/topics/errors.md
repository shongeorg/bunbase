# Errors & debugging

Every failed SDK call throws a normalized `BunBaseError`:

```ts
import { BunBaseError, isBunBaseError } from "@bunbase/sdk";

try {
  await app.documents("orders").create({ data: { total: 100 } });
} catch (error) {
  if (isBunBaseError(error)) {
    console.error(error.status, error.code, error.message, error.details);
    if (error.code === "RULE_DENIED") {
      // show "not allowed" state — check published rules / token claims
    }
  } else {
    throw error;
  }
}
```

Properties:

- `status` — HTTP status (0 for network/transport failures)
- `code` — stable machine-readable string (e.g. `RULE_DENIED`, `VALIDATION_ERROR`)
- `message` — human-readable server message
- `details` — optional structured details (e.g. rules validation errors)
- `body` — raw parsed response body

## API error envelope

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Expected email to be string", "details": {} } }
```

## Common codes

| Code | Status | Meaning / fix |
|---|---|---|
| `MISSING_API_KEY` | 401 | Send `x-api-key` on data-plane calls (pass `apiKey` to `client.project`) |
| `INVALID_API_KEY` | 401 | Key revoked or mistyped — create a new key or re-check config |
| `API_KEY_PROJECT_MISMATCH` | 403 | Key belongs to another project |
| `MISSING_TOKEN` | 401 | Missing `Authorization: Bearer` (platform call not signed in, or project `me()` without token) |
| `INVALID_TOKEN` / `INVALID_TOKEN_TYPE` | 401 | Expired/wrong-type JWT; restore session or sign in again |
| `INVALID_PROJECT_TOKEN` | 401 | Project-user JWT used against another project (`aud` mismatch) |
| `INVALID_CREDENTIALS` | 401 | Wrong email/password |
| `RULE_DENIED` | 403 | Security Rules denied the operation (default deny or condition false). Test with `rules.test` |
| `EMAIL_TAKEN` | 409 | Email already registered |
| `NOT_FOUND` / `DOCUMENT_NOT_FOUND` / `PROJECT_NOT_FOUND` / `USER_NOT_FOUND` | 404 | Resource missing, or project doesn't belong to you (no existence leak) |
| `VALIDATION_ERROR` | 422 | Malformed body/params; see `details` |
| `INVALID_RULES` | 400 | Draft rules failed validation; see `details` message/position |
| `RATE_LIMITED` | 429 | Public key exceeded `RATE_LIMIT_MAX`/min — back off |
| `INVALID_DOCUMENT_DATA` / `INVALID_DOCUMENT_ID` / `INVALID_COLLECTION_NAME` | 400 | Bad identifier/payload shape |
| `INVALID_PATH` | 400 | Bad realtime node path (must start with `/`) |
| `METHOD_NOT_ALLOWED` | 405 | Unsupported HTTP method for route |
| `INTERNAL_ERROR` | 500 | Server failure — check API logs / `/health` |

## Debugging checklist

1. **`client.health()`** — returns `{ status, services: { postgres, redis, kafka }, timestamp }`.
   `status: "degraded"` means one backing service is down (503).
2. **Owner check** — control-plane `404 PROJECT_NOT_FOUND` on a project that exists usually means
   you're signed in as a different platform account.
3. **Rules** — `rules.get` shows `version`/`publishedAt`; remember only **published** rules apply.
   Draft is not live. `rules.test` with explicit `auth`/`document`/`requestData` explains `reason`.
4. **Token context** — project-user JWT must be passed via `token` on `client.project(...)`, and
   must be for the same project (`aud`). Manager-only rules need `auth.token.role == "manager"`.
5. **Collection exists** — reading a collection with no published `read` rule fails even if empty.
6. **Realtime channel** — subscription must be allowed by `realtime` rules for the path; check
   `ws.onError` and the `RULE_DENIED` code.
7. **CORS/cookies** — browser refresh cookie (`bb_refresh`) is only sent to same-origin `/v1/auth`
   (use the Vite/Astro dev proxy). In SSR/custom fetch, forward cookies manually.
8. **Backend switch** — if the app points at the Go backend (`:3100`), ensure migrations ran and
   `/health` backends are healthy; see `topic:backends`.

## `client.raw()` for ad-hoc HTTP

Every SDK operation maps to an HTTP call; use `client.raw(path, options)` for endpoints not wrapped
by a helper (e.g. playgrounds):

```ts
const res = await client.raw("/v1/workspaces", { method: "GET", auth: true });
// { status, statusText, ok, headers, body, text, durationMs, url, method }
```

`client.fetchResponse(path, options)` returns the raw `Response` (useful for streaming/binary).
`auth: true` attaches the in-memory platform token with single-flight refresh on 401.

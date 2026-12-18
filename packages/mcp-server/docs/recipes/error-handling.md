# Recipe: typed error handling in apps and libraries

```ts
import { BunBaseError, isBunBaseError } from "@bunbase/sdk";

export type UiError = { code: string; message: string; status: number };

export function toUiError(error: unknown): UiError {
  if (isBunBaseError(error)) {
    switch (error.code) {
      case "RULE_DENIED":
        return { code: error.code, status: error.status, message: "You don't have access to this action." };
      case "INVALID_CREDENTIALS":
        return { code: error.code, status: error.status, message: "Wrong email or password." };
      case "EMAIL_TAKEN":
        return { code: error.code, status: error.status, message: "This email is already registered." };
      case "RATE_LIMITED":
        return { code: error.code, status: error.status, message: "Too many requests — try again later." };
      case "MISSING_TOKEN":
      case "INVALID_TOKEN":
      case "INVALID_PROJECT_TOKEN":
        return { code: error.code, status: error.status, message: "Session expired — please sign in again." };
      case "DOCUMENT_NOT_FOUND":
      case "PROJECT_NOT_FOUND":
        return { code: error.code, status: error.status, message: "Not found." };
      default:
        return { code: error.code, status: error.status, message: error.message };
    }
  }
  if (error instanceof Error) {
    return { code: "CLIENT_ERROR", status: 0, message: error.message };
  }
  return { code: "UNKNOWN", status: 0, message: "Unexpected error." };
}
```

Patterns:
- Re-throw after logging if the caller needs to handle it; never swallow auth errors silently.
- Inspect `error.details` for `VALIDATION_ERROR` and `INVALID_RULES` (field/position info).
- Don't parse `error.message` to detect conditions — use `error.code`/`status`.
- Network failures/timeouts surface as `BunBaseError` with status 0 or a `fetch` TypeError; wrap
  custom fetch calls accordingly.
- `BunBaseError` is exported from `@bunbase/sdk`; `error instanceof BunBaseError` works, but
  `isBunBaseError` is safe across duplicated module instances.
- For realtime, use `ws.onError((err) => ...)`; subscription `RULE_DENIED` errors also remove the
  invalid subscription from the reconnect set.

# Recipe: browser client with memory-only session

Rule: the platform access token stays in memory; the refresh token is the HttpOnly `bb_refresh`
cookie. On reload, restore from the cookie with `restoreSession()`.

```ts
// src/lib/bunbase.js (framework-agnostic, works in React / Astro islands / vanilla)
import { createClient } from "@bunbase/sdk";

export const client = createClient(); // same-origin (dev proxy -> API)

export async function initAuth() {
  try {
    const session = await client.auth.restoreSession();
    return session?.account ?? null;
  } catch {
    return null;
  }
}

export async function signIn(email, password) {
  const session = await client.auth.signIn({ email, password });
  return session.account;
}

export async function signOut() {
  await client.auth.signOut();
}
```

React wiring with `onAuthChange`:

```jsx
import { useEffect, useState } from "react";
import { client, initAuth, signIn, signOut } from "../lib/bunbase.js";

export function useSession() {
  const [account, setAccount] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    const off = client.onAuthChange((session) => alive && setAccount(session?.account ?? null));
    initAuth().then((acc) => {
      if (!alive) return;
      setAccount(acc);
      setReady(true);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  return { account, ready, signIn, signOut };
}
```

Why not `localStorage` for tokens?
- Access tokens are short-lived (`ACCESS_TOKEN_TTL_SECONDS`, default 900s).
- The refresh token is deliberately HttpOnly and not readable by JS; the SDK keeps refresh
  single-flight and retries a failed authenticated request once after refresh.
- Anything persisted in `localStorage` is readable by any XSS; BunBase's design avoids that for
  platform sessions.

For a project-user (customer/manager) token, the SDK does not store it; your app decides where to
keep it. The EcoFlow storefront uses `sessionStorage` for the customer token and passes it via
`token` on `client.project(...)`.

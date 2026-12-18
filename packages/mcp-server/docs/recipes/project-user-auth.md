# Recipe: project-user sign up / sign in / roles

```ts
import { createClient } from "@bunbase/sdk";

const baseUrl = "http://localhost:3000";
const projectId = "proj_...";
const publicKey = "bb_pk_live_...";

// Anonymous project client (public key only) for auth endpoints
const anon = createClient({ baseUrl }).project(projectId, { apiKey: publicKey });

// 1. Self-service signup — server always forces data.role = "customer"
const session = await anon.auth.signUp({
  email: "customer@example.com",
  password: "EcoFlowClient#2026",
  data: { fullName: "Olena", phone: "+380..." },
});

// 2. Sign in later
const signedIn = await anon.auth.signIn({
  email: "customer@example.com",
  password: "EcoFlowClient#2026",
});
console.log(signedIn.user.data.role); // "customer" (until owner promotes)

// 3. Remember the token in your app (e.g. sessionStorage) and build a token-aware client
let token: string | null = signedIn.accessToken;
const app = createClient({ baseUrl }).project(projectId, {
  apiKey: publicKey,
  token: () => token, // getter: always uses the freshest token
});

const me = await app.auth.me(); // { id, projectId, email, data, createdAt }
```

Owner promotes a user to manager (control plane, owner JWT):

```ts
const owner = createClient({ baseUrl });
await owner.auth.signIn({ email: "admin@bunbase.local", password: "admin!123456" });

const users = await owner.projectUsers.list(projectId);
const target = users.find((u) => u.email === "customer@example.com")!;

await owner.projectUsers.update(projectId, target.id, {
  data: { role: "manager" },
});
```

Important:
- The promoted user must sign in again to receive a JWT with `role: "manager"`.
- Only the owner (platform JWT) can list users or patch profiles; the PATCH shallow-merges `data`.
- Rules can use `auth.token.role == "manager"` because the project JWT carries the top-level `role`
  claim derived from `user.data.role`.
- Never include password hashes in your UI; `projectUsers.list` already omits them.
- Wrong/missing tokens yield `401 MISSING_TOKEN` / `INVALID_TOKEN`; wrong project yields
  `401 INVALID_PROJECT_TOKEN`.

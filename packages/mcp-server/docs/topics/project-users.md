# Project end-users, roles and owner management

Project end-users are **separate** from platform accounts. They belong to one project, sign up with
an email + password, and authenticate with a project-user JWT (`typ: "project_user"`, `aud: projectId`).

## End-user auth (data plane, uses the public API key)

```ts
const app = createClient({ baseUrl }).project(projectId, { apiKey: publicKey });

const session = await app.auth.signUp({
  email: "customer@example.com",
  password: "strong-password",
  data: { fullName: "Olena", role: "customer" },
});
// POST /v1/projects/:projectId/auth/signup
// -> { user: { id, projectId, email, data, createdAt }, accessToken, tokenType, expiresIn }

const signedIn = await app.auth.signIn({ email, password });
// POST /v1/projects/:projectId/auth/signin  -> same ProjectUserSession shape

const me = await app.auth.me();
// GET /v1/projects/:projectId/auth/me  (needs token in project client OR explicit arg)
const meExplicit = await app.auth.me(signedIn.accessToken);
```

### Roles — enforced convention

- New users always get `data.role = "customer"`, even if the sign-up body tries to request another
  role. The server sets this field.
- To create the data-plane client with the user's identity:

```ts
let currentToken: string | null = signedIn.accessToken;

const userApp = client.project(projectId, {
  apiKey: publicKey,
  token: () => currentToken, // getter is re-evaluated on each request
});
```

- Platform owners (JWT from `client.auth`, `typ: "platform"`) can also be passed as `token` on a
  project client — they bypass rules like a secret key, scoped only to projects they own.
- Project-user JWTs are scoped to their `aud` project; using one for another project yields
  `401 INVALID_PROJECT_TOKEN`.
- In the EcoFlow storefront, `data.role` distinguishes `customer` from `manager`. The storefront's
  session token is kept in `sessionStorage`; this is an application choice for project-user tokens
  (platform access tokens must never be persisted).

## Owner-only user management (control plane)

```ts
const users = await client.projectUsers.list(projectId); // GET /v1/projects/:id/auth/users?limit=...
// -> ProjectUserSummary[] : { id, email, data, createdAt } (never includes password hash)

const promoted = await client.projectUsers.update(projectId, userId, {
  data: { role: "manager" },
});
// PATCH /v1/projects/:id/auth/users/:userId  ({ data }) — shallow merges profile data
```

- `list` returns summaries without password hashes.
- `update` is owner-only (`client.auth` JWT + ownership check), shallow-merges `data`, and returns
  the updated summary. It cannot change `id`/`projectId`/`email`.
- After promotion, the user must sign in again (or refresh) to obtain a JWT carrying the new
  `role` claim (`auth.token.role` in Security Rules).
- Unknown / foreign project → `404 PROJECT_NOT_FOUND`; unknown user → `404 USER_NOT_FOUND`.

## Recommended manager pattern (EcoFlow storefront)

1. Customer signs up → `role: "customer"`.
2. Store owner promotes a user: `client.projectUsers.update(projectId, userId, { data: { role: "manager" } })`.
3. Manager signs in → project JWT includes `data.role = "manager"`.
4. Security Rules grant manager access using the JWT claim `auth.token.role == "manager"`
   (the auth context exposes `auth.uid`, `auth.email`, and `auth.token.*` claims; test with
   `owner.rules.test` using `auth: { uid, email }` for basic checks or in the Rules Playground).
5. Manager dashboard calls documented REST/SDK methods only — never Postgres directly.

## Errors

- `INVALID_CREDENTIALS` (401), `EMAIL_TAKEN` (409), `MISSING_TOKEN` (401), `INVALID_TOKEN` (401),
  `INVALID_PROJECT_TOKEN` (401), `RULE_DENIED` (403), `VALIDATION_ERROR` (422).

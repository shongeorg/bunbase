# `@bunbase/sdk` API surface reference

Import:

```ts
import { createClient, BunBaseError, isBunBaseError, RealtimeWsClient } from "@bunbase/sdk";
```

## `createClient(options?) -> BunBaseClient`

`BunBaseClientOptions`: `{ baseUrl?: string; fetch?: FetchLike; WebSocket?: typeof WebSocket; credentials?: RequestCredentials }`

| Member | Description |
|---|---|
| `client.baseUrl` | Normalized API origin (no trailing slash) |
| `client.auth` | `AuthApi` — platform accounts |
| `client.workspaces` | `WorkspacesApi` |
| `client.projects` | `ProjectsApi` |
| `client.apiKeys` | `ApiKeysApi` |
| `client.rules` | `RulesApi` |
| `client.collections` | `CollectionsApi` |
| `client.analytics` | `AnalyticsApi` |
| `client.projectUsers` | `ProjectUsersApi` (owner-only) |
| `client.health()` | `Promise<HealthStatus>` |
| `client.getSession()` / `getAccessToken()` / `isAuthenticated()` | in-memory session inspection |
| `client.onAuthChange(fn)` | subscribe to session changes; returns unsubscribe |
| `client.setSession(session)` / `clearSession()` | manual session control |
| `client.project(projectId, { apiKey?, token? })` | returns `ProjectClient` |
| `client.raw(path, options?)` | arbitrary HTTP request → `RawResponse` |
| `client.fetchResponse(path, options?)` | arbitrary HTTP → raw `Response` |
| `client.request<T>(path, options?)` | typed internal-style request helper (used by APIs) |
| `client.resolveUrl(pathOrUrl)` | resolve relative path against `baseUrl` |
| `client.requestRefresh()` | manually trigger refresh endpoint |

## Control-plane APIs

```ts
client.auth.signUp({ email, password, name? }): Promise<AuthSession>
client.auth.signIn({ email, password }): Promise<AuthSession>
client.auth.refresh(): Promise<AuthSession>
client.auth.restoreSession(): Promise<AuthSession | null>
client.auth.signOut(): Promise<void>
client.auth.me(): Promise<Account>

client.workspaces.list(): Promise<Workspace[]>
client.workspaces.create({ name }): Promise<Workspace>
client.workspaces.projects(workspaceId): { list(): Promise<Project[]>; create({ name }): Promise<CreatedProject> }

client.projects.list(workspaceId): Promise<Project[]>
client.projects.create(workspaceId, { name }): Promise<CreatedProject>
client.projects.get(projectId): Promise<ProjectOverview>
client.projects.delete(projectId): Promise<void>

client.apiKeys.list(projectId): Promise<ApiKeyRecord[]>
client.apiKeys.create(projectId, { type: "public" | "secret", name? }): Promise<ApiKeyRecord>
client.apiKeys.revoke(projectId, keyId): Promise<void>

client.collections.list(projectId): Promise<CollectionRecord[]>
client.collections.create(projectId, name | { name }): Promise<CollectionRecord>
client.collections.delete(projectId, name): Promise<void>

client.rules.get(projectId): Promise<RulesState>
client.rules.saveDraft(projectId, rules): Promise<RulesState>
client.rules.publish(projectId): Promise<RulesState>
client.rules.test(projectId, input: RuleTestInput): Promise<RuleTestResult>

client.projectUsers.list(projectId, { limit? }?): Promise<ProjectUserSummary[]>
client.projectUsers.update(projectId, userId, { data }): Promise<ProjectUserSummary>

client.analytics.overview(projectId, { window?: "15m"|"1h"|"24h"|"7d", signal? }): Promise<AnalyticsOverview>
```

## `ProjectClient` (data plane)

`client.project(projectId, { apiKey, token? })` — `apiKey` and `token` may be getters
(`() => string | null | undefined`) so tokens can change over time.

| Member | Description |
|---|---|
| `project.projectId` | Project id |
| `project.auth` | `ProjectAuthApi` |
| `project.realtime` | `ProjectRealtimeApi` |
| `project.documents(collection)` | `DocumentsApi` |
| `project.data` | `{ documents(collection), realtime }` alias |
| `project.bunbase` | Underlying `BunBaseClient` |

```ts
project.auth.signUp({ email, password, data? }): Promise<ProjectUserSession>
project.auth.signIn({ email, password }): Promise<ProjectUserSession>
project.auth.me(token?): Promise<ProjectUser>

const docs = project.documents("collection");
docs.list({ limit?, cursor?, order?: "asc"|"desc", where? }): Promise<{ documents, nextCursor }>
docs.create({ data, id? }): Promise<DocumentRecord>
docs.get(id): Promise<DocumentRecord>
docs.update(id, partialData): Promise<DocumentRecord>   // PATCH shallow merge
docs.replace(id, data): Promise<DocumentRecord>          // PUT replace
docs.delete(id): Promise<void>

project.realtime.get(path): Promise<RealtimeNode>
project.realtime.set(path, value): Promise<RealtimeNode>     // PUT
project.realtime.update(path, value): Promise<RealtimeNode>  // PATCH shallow merge
project.realtime.delete(path): Promise<void>
project.realtime.ws(options?): RealtimeWsClient
```

## `RealtimeWsClient`

`project.realtime.ws({ reconnect?, token?, maxReconnectDelayMs?, requestTimeoutMs?, baseUrl?, wsUrl?, WebSocket? })`

| Member | Description |
|---|---|
| `connect()` / `disconnect()` / `destroy()` | lifecycle (`destroy` also drops listeners/subscriptions) |
| `status` / `connected` / `subscriptionsCount` / `activeSubscriptions` | state |
| `onEvent(fn)` / `onStatus(fn)` / `onMessage(fn)` / `onError(fn)` | listeners; each returns unsubscribe |
| `ping()` | `Promise<{ ts }>` |
| `subscribeCollection(collection, handlers?)` | `Promise<{ subscription, ... }>` (`"collection:<name>"`) |
| `subscribePath(path, handlers?)` | `Promise<{ subscription, snapshot, ... }>` (`"path:<normalized>"`) |
| `unsubscribeCollection(collection)` / `unsubscribePath(path)` / `unsubscribeSubscription(sub)` | unsubscribe |
| `get(path)` / `set(path, value)` / `update(path, value)` / `delete(path)` | WS RPC-like ops with acks |

`RealtimeSubscriptionHandlers`: `{ onSnapshot?, onEvent?, onError? }`.

## Types (selected)

```ts
AuthSession = { account: Account; accessToken: string; tokenType: "Bearer"; expiresIn: number }
Account = { id; email; name; role: "admin" | "user"; createdAt }
Workspace = { id; accountId; name; createdAt }
Project = { id; workspaceId; name; status: "active" | "suspended" | "deleted"; createdAt; updatedAt }
ProjectOverview = Project & { stats: { collections; documents; realtimeNodes; apiKeys }; publicKeys: {...}[] }
CreatedProject = { project: Project; apiKeys: { public: ApiKeyRecord; secret: ApiKeyRecord } }
ApiKeyRecord = { id; projectId; type: "public" | "secret"; name; prefix; publicKey?; key?; createdAt; revokedAt; lastUsedAt }
ProjectUserSession = { user: ProjectUser; accessToken: string; tokenType: "Bearer"; expiresIn: number }
ProjectUser = { id; projectId; email; data: Record<string, unknown>; createdAt }
DocumentRecord = { id; projectId; collection; data; version; createdAt; updatedAt }
RealtimeNode = { path; value; version; updatedAt; exists }
RealtimeEventMessage = { type: "event"; subscription; channel; eventId; eventType; data; ts }
BunBaseError = Error & { status; code; details?; body? }
```

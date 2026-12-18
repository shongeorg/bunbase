/**
 * End-to-end smoke test against a running BunBase server + Docker infra.
 * Usage: bun run smoke   (requires `bun run dev` or `bun run start` in another terminal)
 * Env: API_URL=http://localhost:3000
 */
const API_URL = process.env.API_URL ?? "http://localhost:3000";
const WS_URL = API_URL.replace(/^http/, "ws");

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function jsonRequest(
  method: string,
  path: string,
  options: { token?: string; apiKey?: string; body?: unknown; cookie?: string } = {},
): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.apiKey) headers["x-api-key"] = options.apiKey;
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: response.headers };
}

function waitForWsMessage(
  ws: WebSocket,
  predicate: (message: any) => boolean,
  timeoutMs = 8000,
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener("message", onMessage);
      reject(new Error("Timed out waiting for WebSocket message"));
    }, timeoutMs);
    const onMessage = (event: MessageEvent) => {
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (predicate(message)) {
        clearTimeout(timer);
        ws.removeEventListener("message", onMessage);
        resolve(message);
      }
    };
    ws.addEventListener("message", onMessage);
  });
}

async function main() {
  console.log(`[smoke] target ${API_URL}`);

  // 0. Health
  const health = await jsonRequest("GET", "/health");
  assert(health.status === 200, `health status ${health.status}: ${JSON.stringify(health.body)}`);
  assert(health.body.services.postgres && health.body.services.redis && health.body.services.kafka, "all services healthy");

  // 1. Seed admin sign-in
  const adminSignIn = await jsonRequest("POST", "/v1/auth/signin", {
    body: { email: process.env.SEED_ADMIN_EMAIL ?? "admin@bunbase.local", password: process.env.SEED_ADMIN_PASSWORD ?? "admin!123456" },
  });
  assert(adminSignIn.status === 200, `admin signin ${adminSignIn.status}: ${JSON.stringify(adminSignIn.body)}`);
  const adminToken: string = adminSignIn.body.accessToken;
  const adminCookie = adminSignIn.headers.get("set-cookie") ?? "";
  assert(adminCookie.includes("bb_refresh="), "refresh cookie set");

  // Refresh rotation
  const refresh = await jsonRequest("POST", "/v1/auth/refresh", { cookie: adminCookie.split(";")[0]! });
  assert(refresh.status === 200, `refresh ${refresh.status}: ${JSON.stringify(refresh.body)}`);
  const freshAdminToken: string = refresh.body.accessToken;

  // 2. Workspaces + project creation
  const workspaces = await jsonRequest("GET", "/v1/workspaces", { token: freshAdminToken });
  assert(workspaces.status === 200 && workspaces.body.workspaces.length > 0, "workspaces listed");
  const workspaceId = workspaces.body.workspaces[0].id;

  const createdProject = await jsonRequest("POST", `/v1/workspaces/${workspaceId}/projects`, {
    token: freshAdminToken,
    body: { name: `Smoke ${Date.now()}` },
  });
  assert(createdProject.status === 201, `project create ${createdProject.status}: ${JSON.stringify(createdProject.body)}`);
  const projectId: string = createdProject.body.project.id;
  const publicKey: string = createdProject.body.apiKeys.public.key;
  const secretKey: string = createdProject.body.apiKeys.secret.key;
  console.log(`[smoke] created project ${projectId}`);

  const overview = await jsonRequest("GET", `/v1/projects/${projectId}`, { token: freshAdminToken });
  assert(overview.status === 200 && overview.body.project.publicKeys.length === 1, "overview exposes public key");
  assert(!JSON.stringify(overview.body).includes(secretKey), "overview never leaks secret key");

  const keys = await jsonRequest("GET", `/v1/projects/${projectId}/api-keys`, { token: freshAdminToken });
  assert(keys.status === 200 && !JSON.stringify(keys.body).includes(secretKey), "secret key not returned after creation");

  // 3. Rules: draft + publish
  const rules = {
    collections: {
      posts: {
        read: "auth != null",
        create: "auth != null",
        update: "auth.uid == document.ownerId",
        delete: "auth.uid == document.ownerId",
      },
      staff: {
        read: "auth != null && auth.token.role == 'manager'",
        create: "auth != null && auth.token.role == 'manager'",
      },
    },
    realtime: {
      "/rooms/**": {
        read: "auth != null",
        write: "auth != null",
      },
    },
  };
  const draft = await jsonRequest("PUT", `/v1/projects/${projectId}/rules`, {
    token: freshAdminToken,
    body: { rules },
  });
  assert(draft.status === 200 && draft.body.rules.version === 0, "draft saved");
  const publish = await jsonRequest("POST", `/v1/projects/${projectId}/rules/publish`, { token: freshAdminToken });
  assert(publish.status === 200 && publish.body.rules.version === 1, "rules published");

  // invalid rules rejected
  const badRules = await jsonRequest("PUT", `/v1/projects/${projectId}/rules`, {
    token: freshAdminToken,
    body: { rules: { collections: { posts: { read: "auth === " } } } },
  });
  assert(badRules.status === 400 && badRules.body.error.code === "INVALID_RULES", "invalid rules rejected");

  // rule test simulator
  const tested = await jsonRequest("POST", `/v1/projects/${projectId}/rules/test`, {
    token: freshAdminToken,
    body: { action: "update", collection: "posts", auth: { uid: "u1" }, document: { ownerId: "u1" } },
  });
  assert(tested.status === 200 && tested.body.result.allowed === true, "rule simulator allows owner");

  // 4. Project end-user auth (SDK-style)
  const user1 = await jsonRequest("POST", `/v1/projects/${projectId}/auth/signup`, {
    apiKey: publicKey,
    body: { email: "alice@example.com", password: "password123" },
  });
  assert(user1.status === 201, `project user signup ${user1.status}: ${JSON.stringify(user1.body)}`);
  const user1Token: string = user1.body.accessToken;
  const uid1: string = user1.body.user.id;

  const user2 = await jsonRequest("POST", `/v1/projects/${projectId}/auth/signup`, {
    apiKey: publicKey,
    body: { email: "bob@example.com", password: "password123" },
  });
  assert(user2.status === 201, "second project user signup");
  const user2Token: string = user2.body.accessToken;

  // Project-user roles: self-signup cannot pick a privileged role; owner promotes explicitly.
  const selfPromoted = await jsonRequest("POST", `/v1/projects/${projectId}/auth/signup`, {
    apiKey: publicKey,
    body: { email: "mallory@example.com", password: "password123", data: { role: "manager" } },
  });
  assert(selfPromoted.status === 201 && selfPromoted.body.user.data.role === "customer", "signup forces customer role");
  const staffDeniedBefore = await jsonRequest("POST", `/v1/projects/${projectId}/collections/staff/documents`, {
    apiKey: publicKey,
    token: user1Token,
    body: { data: { note: "denied" } },
  });
  assert(staffDeniedBefore.status === 403, `customer cannot use manager rules, got ${staffDeniedBefore.status}`);
  const patchUserAnon = await jsonRequest("PATCH", `/v1/projects/${projectId}/auth/users/${uid1}`, {
    body: { data: { role: "manager" } },
  });
  assert(patchUserAnon.status === 401, `user role update requires platform auth, got ${patchUserAnon.status}`);
  const promoted = await jsonRequest("PATCH", `/v1/projects/${projectId}/auth/users/${uid1}`, {
    token: freshAdminToken,
    body: { data: { role: "manager", displayName: "Alice Manager" } },
  });
  assert(promoted.status === 200 && promoted.body.user.data.role === "manager", "owner promotes user");
  const user1ManagerSignIn = await jsonRequest("POST", `/v1/projects/${projectId}/auth/signin`, {
    apiKey: publicKey,
    body: { email: "alice@example.com", password: "password123" },
  });
  assert(user1ManagerSignIn.status === 200, "promoted user signs in");
  const user1ManagerToken: string = user1ManagerSignIn.body.accessToken;
  const meManager = await jsonRequest("GET", `/v1/projects/${projectId}/auth/me`, {
    apiKey: publicKey,
    token: user1ManagerToken,
  });
  assert(meManager.status === 200 && meManager.body.user.data.role === "manager", "project auth me exposes role data");
  const staffAllowed = await jsonRequest("POST", `/v1/projects/${projectId}/collections/staff/documents`, {
    apiKey: publicKey,
    token: user1ManagerToken,
    body: { data: { note: "allowed" } },
  });
  assert(staffAllowed.status === 201, `manager role claim passes rules, got ${staffAllowed.status}`);

  // 5. Documents + rules enforcement
  const anonCreate = await jsonRequest("POST", `/v1/projects/${projectId}/collections/posts/documents`, {
    apiKey: publicKey,
    body: { data: { title: "Anon", ownerId: "x" } },
  });
  assert(anonCreate.status === 403 && anonCreate.body.error.code === "RULE_DENIED", `anonymous create denied, got ${anonCreate.status}`);

  const createDoc = await jsonRequest("POST", `/v1/projects/${projectId}/collections/posts/documents`, {
    apiKey: publicKey,
    token: user1Token,
    body: { id: "post-1", data: { title: "Hello", ownerId: uid1 } },
  });
  assert(createDoc.status === 201, `create doc ${createDoc.status}: ${JSON.stringify(createDoc.body)}`);
  assert(createDoc.body.document.data.title === "Hello", "doc data persisted");

  const getAnon = await jsonRequest("GET", `/v1/projects/${projectId}/collections/posts/documents/post-1`, { apiKey: publicKey });
  assert(getAnon.status === 403, `anonymous read denied, got ${getAnon.status}`);

  const getDoc = await jsonRequest("GET", `/v1/projects/${projectId}/collections/posts/documents/post-1`, {
    apiKey: publicKey,
    token: user2Token,
  });
  assert(getDoc.status === 200 && getDoc.body.document.id === "post-1", "authenticated read allowed");

  const forbiddenPatch = await jsonRequest("PATCH", `/v1/projects/${projectId}/collections/posts/documents/post-1`, {
    apiKey: publicKey,
    token: user2Token,
    body: { data: { title: "Hacked" } },
  });
  assert(forbiddenPatch.status === 403, `non-owner update denied, got ${forbiddenPatch.status}`);

  // Console/admin (platform owner) bypasses rules without API key
  const adminList = await jsonRequest("GET", `/v1/projects/${projectId}/collections/posts/documents`, {
    token: freshAdminToken,
  });
  assert(adminList.status === 200 && adminList.body.documents.length === 1, "admin list works");

  // 6. Realtime WebSocket: subscribe -> event through outbox -> Kafka -> Redis -> WS
  const ws = new WebSocket(
    `${WS_URL}/v1/projects/${projectId}/realtime/ws?apiKey=${encodeURIComponent(publicKey)}&token=${encodeURIComponent(user1Token)}`,
  );
  const ready = await waitForWsMessage(ws, (m) => m.type === "ready" || m.type === "error");
  assert(ready.type === "ready", `ws ready expected, got ${JSON.stringify(ready)}`);

  ws.send(JSON.stringify({ type: "subscribe", collection: "posts", requestId: "sub-posts" }));
  const subPosts = await waitForWsMessage(ws, (m) => m.type === "subscribed" && m.requestId === "sub-posts");
  assert(subPosts.subscription === "collection:posts", "subscribed to collection");

  ws.send(JSON.stringify({ type: "subscribe", path: "/rooms/room_1", requestId: "sub-path" }));
  const subPath = await waitForWsMessage(ws, (m) => m.type === "subscribed" && m.requestId === "sub-path");
  assert(subPath.subscription === "path:/rooms/room_1", "subscribed to path");

  // Wait for event triggered by document PATCH
  const docEventPromise = waitForWsMessage(
    ws,
    (m) => m.type === "event" && m.subscription === "collection:posts" && m.eventType === "document.updated",
    10000,
  );

  const patchDoc = await jsonRequest("PATCH", `/v1/projects/${projectId}/collections/posts/documents/post-1`, {
    apiKey: publicKey,
    token: user1Token,
    body: { data: { title: "Updated via outbox" } },
  });
  assert(patchDoc.status === 200 && patchDoc.body.document.data.title === "Updated via outbox", "owner update works");
  assert(patchDoc.body.document.data.ownerId === uid1, "PATCH merges fields");

  const docEvent = await docEventPromise;
  assert(docEvent.data.document.data.title === "Updated via outbox", "document event delivered through pipeline");
  console.log("[smoke] collection event delivered via outbox -> Kafka -> Redis -> WS");

  // Realtime path write via HTTP triggers path event over WS
  const pathEventPromise = waitForWsMessage(
    ws,
    (m) => m.type === "event" && m.subscription === "path:/rooms/room_1" && m.eventType === "realtime.updated",
    10000,
  );

  const setNode = await jsonRequest("PUT", `/v1/projects/${projectId}/realtime/path/rooms/room_1`, {
    apiKey: publicKey,
    token: user1Token,
    body: { value: { players: 5 } },
  });
  assert(setNode.status === 200 && setNode.body.node.value.players === 5, `realtime set ${setNode.status}`);

  const pathEvent = await pathEventPromise;
  assert(pathEvent.data.value.players === 5, "realtime path event delivered through pipeline");
  console.log("[smoke] realtime path event delivered via outbox -> Kafka -> Redis -> WS");

  // PATCH merges realtime node
  const patchNode = await jsonRequest("PATCH", `/v1/projects/${projectId}/realtime/path/rooms/room_1`, {
    apiKey: publicKey,
    token: user1Token,
    body: { value: { players: 6 } },
  });
  assert(patchNode.status === 200 && patchNode.body.node.value.players === 6, "realtime PATCH merge");

  // WS set message also works and is broadcast to subscribers
  const wsSetEventPromise = waitForWsMessage(
    ws,
    (m) => m.type === "event" && m.subscription === "path:/rooms/room_1" && m.data?.version === 3,
    10000,
  );
  ws.send(JSON.stringify({ type: "set", path: "/rooms/room_1", value: { players: 7 }, requestId: "set-1" }));
  const wsAck = await waitForWsMessage(ws, (m) => m.type === "ack" && m.requestId === "set-1");
  assert(wsAck.node.value.players === 7, "ws set ack");
  await wsSetEventPromise;

  ws.close();

  // 7. Secret key bypasses rules (server-side key)
  const secretCreate = await jsonRequest("POST", `/v1/projects/${projectId}/collections/notes/documents`, {
    apiKey: secretKey,
    body: { data: { text: "server-side" } },
  });
  assert(secretCreate.status === 201, `secret key bypasses rules, got ${secretCreate.status}: ${JSON.stringify(secretCreate.body)}`);

  // 8. Pagination / filtering
  const list = await jsonRequest(
    "GET",
    `/v1/projects/${projectId}/collections/posts/documents?limit=1&order=asc&where=${encodeURIComponent(JSON.stringify({ ownerId: uid1 }))}`,
    { token: freshAdminToken },
  );
  assert(list.status === 200 && list.body.documents.length === 1, "list with where filter works");

  // Project overview stats must count tenant rows through RLS context.
  const statsOverview = await jsonRequest("GET", `/v1/projects/${projectId}`, { token: freshAdminToken });
  assert(statsOverview.status === 200, `overview stats ${statsOverview.status}`);
  assert(statsOverview.body.project.stats.documents === 3, `stats documents=3, got ${statsOverview.body.project.stats.documents}`);
  assert(statsOverview.body.project.stats.collections === 3, `stats collections=3, got ${statsOverview.body.project.stats.collections}`);
  assert(statsOverview.body.project.stats.realtimeNodes === 1, `stats realtimeNodes=1, got ${statsOverview.body.project.stats.realtimeNodes}`);
  assert(statsOverview.body.project.stats.apiKeys === 2, `stats apiKeys=2, got ${statsOverview.body.project.stats.apiKeys}`);

  // 9. Delete doc (owner) + WS event maybe; just check 204
  const del = await jsonRequest("DELETE", `/v1/projects/${projectId}/collections/posts/documents/post-1`, {
    apiKey: publicKey,
    token: user1Token,
  });
  assert(del.status === 204, `delete doc ${del.status}: ${JSON.stringify(del.body)}`);

  // 9b. Project users list (owner-only, no password hashes)
  const usersList = await jsonRequest("GET", `/v1/projects/${projectId}/auth/users`, {
    token: freshAdminToken,
  });
  assert(usersList.status === 200 && usersList.body.users.length === 3, `project users listed, got ${usersList.status}`);
  assert(!JSON.stringify(usersList.body).includes("password"), "project users response hides password hash");
  const usersAnon = await jsonRequest("GET", `/v1/projects/${projectId}/auth/users`);
  assert(usersAnon.status === 401, `project users list requires platform auth, got ${usersAnon.status}`);

  // 9c. Analytics overview (request metrics are flushed asynchronously)
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const analytics = await jsonRequest("GET", `/v1/projects/${projectId}/analytics/overview?window=15m`, {
    token: freshAdminToken,
  });
  assert(analytics.status === 200, `analytics overview ${analytics.status}: ${JSON.stringify(analytics.body)}`);
  const overviewData = analytics.body.analytics;
  assert(overviewData.window === "15m" && overviewData.series.length === 15, "analytics window series generated");
  assert(overviewData.requests >= 10, `analytics recorded requests=${overviewData.requests}`);
  assert(overviewData.errors >= 3, `analytics recorded errors=${overviewData.errors}`);
  assert(overviewData.endpoints.length > 0, "analytics endpoint breakdown present");
  assert(overviewData.statusCodes.some((s: any) => s.status === 403), "analytics captures 403 requests");
  assert(overviewData.recentErrors.length > 0, "analytics recent errors present");
  const badWindow = await jsonRequest("GET", `/v1/projects/${projectId}/analytics/overview?window=42y`, {
    token: freshAdminToken,
  });
  assert(badWindow.status === 400 && badWindow.body.error.code === "INVALID_WINDOW", "invalid analytics window rejected");

  // 10. Tenant isolation via API key mismatch
  const otherProject = await jsonRequest("POST", `/v1/workspaces/${workspaceId}/projects`, {
    token: freshAdminToken,
    body: { name: `Isolation ${Date.now()}` },
  });
  const otherId = otherProject.body.project.id;
  const mismatch = await jsonRequest("GET", `/v1/projects/${otherId}/collections/posts/documents`, {
    apiKey: publicKey,
    token: freshAdminToken,
  });
  assert(mismatch.status === 403, `API key for another project rejected, got ${mismatch.status}`);

  // 11. Cleanup projects (and verify cascade delete succeeds for tenant data)
  const delProject = await jsonRequest("DELETE", `/v1/projects/${projectId}`, { token: freshAdminToken });
  assert(delProject.status === 204, `delete project ${delProject.status}: ${JSON.stringify(delProject.body)}`);
  await jsonRequest("DELETE", `/v1/projects/${otherId}`, { token: freshAdminToken });
  const gone = await jsonRequest("GET", `/v1/projects/${projectId}`, { token: freshAdminToken });
  assert(gone.status === 404, `deleted project returns 404, got ${gone.status}`);

  console.log("[smoke] ALL CHECKS PASSED");
}

main().catch((error) => {
  console.error("[smoke] FAILED:", error);
  process.exit(1);
});

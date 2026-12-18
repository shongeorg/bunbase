import { describe, expect, test } from "bun:test";
import { BunBaseError, createClient, isBunBaseError, type FetchLike } from "../src/index";

const API_URL = (process.env.API_URL ?? "http://localhost:3000").replace(/\/+$/, "");

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(
  check: () => T | undefined | null | false,
  timeoutMs = 10_000,
  description = "condition",
): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = check();
    if (value) return value as T;
    await sleep(40);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function createCookieFetch(): {
  fetch: FetchLike;
  getRefreshCookie: () => string | null;
  expireNextWorkspaces: () => void;
  refreshCalls: () => number;
} {
  let refreshCookie: string | null = null;
  let expireNext = false;
  let refreshCount = 0;

  const cookieFetch: FetchLike = async (input: any, init: any = {}) => {
    const url = String(input);
    if (url.endsWith("/v1/auth/refresh")) refreshCount++;
    const headers = new Headers(init.headers);
    if (refreshCookie && !headers.has("cookie")) headers.set("cookie", refreshCookie);

    // Simulate an expired access token once: the SDK must refresh and retry.
    if (expireNext && url.endsWith("/v1/workspaces") && (init.method ?? "GET").toUpperCase() === "GET") {
      expireNext = false;
      headers.set("authorization", "Bearer expired.access.token");
    }

    const response = await fetch(input, { ...init, headers });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) {
      const match = /bb_refresh=([^;]*)/.exec(setCookie);
      if (match) {
        refreshCookie = match[1] ? `bb_refresh=${match[1]}` : null;
      }
    }
    return response;
  };

  return {
    fetch: cookieFetch,
    getRefreshCookie: () => refreshCookie,
    expireNextWorkspaces: () => {
      expireNext = true;
    },
    refreshCalls: () => refreshCount,
  };
}

async function expectBunBaseError(
  promise: Promise<unknown>,
  expected: { status?: number; code?: string },
): Promise<BunBaseError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BunBaseError);
    const typed = error as BunBaseError;
    if (expected.status !== undefined) expect(typed.status).toBe(expected.status);
    if (expected.code !== undefined) expect(typed.code).toBe(expected.code);
    return typed;
  }
  throw new Error(`Expected BunBaseError ${JSON.stringify(expected)} but the promise resolved`);
}

describe("BunBase SDK (integration against a running API)", () => {
  test(
    "covers auth, workspaces, projects, keys, rules, data, realtime, WS and analytics",
    async () => {
      const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const email = `sdk-${suffix}@example.com`;
      const password = "password123";
      const jar = createCookieFetch();
      const client = createClient({ baseUrl: API_URL, fetch: jar.fetch });

      let projectId: string | null = null;
      let owner: ReturnType<typeof createClient> | null = null;

      try {
        // --- Health + platform auth ---------------------------------------
        const health = await client.health();
        expect(health.status).toBe("ok");
        expect(health.services).toEqual({ postgres: true, redis: true, kafka: true });

        const session = await client.auth.signUp({ email, password, name: "SDK Tester" });
        expect(session.account.email).toBe(email);
        expect(session.tokenType).toBe("Bearer");
        expect(typeof session.accessToken).toBe("string");
        expect(client.isAuthenticated()).toBe(true);
        expect(jar.getRefreshCookie()).toContain("bb_refresh=");
        expect((await client.auth.me()).email).toBe(email);

        // --- Workspaces + transparent refresh on 401 -----------------------
        expect(await client.workspaces.list()).toEqual([]);
        const workspace = await client.workspaces.create({ name: `SDK Workspace ${suffix}` });
        expect(workspace.name).toContain("SDK Workspace");

        const firstToken = client.getAccessToken();
        const cookieBeforeRefresh = jar.getRefreshCookie();
        expect(jar.refreshCalls()).toBe(0);
        jar.expireNextWorkspaces();
        const afterRefresh = await client.workspaces.list();
        expect(afterRefresh).toHaveLength(1);
        expect(afterRefresh[0]!.id).toBe(workspace.id);
        // One forced 401 must trigger exactly one refresh and a retry.
        expect(jar.refreshCalls()).toBe(1);
        expect(jar.getRefreshCookie()).not.toBe(cookieBeforeRefresh);
        expect(client.getAccessToken()).toBeTruthy();
        expect(typeof firstToken).toBe("string");

        // Session restore from the HttpOnly refresh cookie (page reload flow).
        const restoredClient = createClient({ baseUrl: API_URL, fetch: jar.fetch });
        expect(restoredClient.isAuthenticated()).toBe(false);
        const restored = await restoredClient.auth.restoreSession();
        expect(restored?.account.email).toBe(email);
        expect(restoredClient.isAuthenticated()).toBe(true);
        owner = restoredClient;

        // Invalid credentials produce a typed BunBaseError.
        const badLogin = createClient({ baseUrl: API_URL });
        await expect(
          badLogin.auth.signIn({ email, password: "wrong-password" }),
        ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });

        // --- Projects + API keys ------------------------------------------
        const created = await owner.projects.create(workspace.id, { name: `SDK Project ${suffix}` });
        projectId = created.project.id;
        const publicKey = created.apiKeys.public.key!;
        const secretKey = created.apiKeys.secret.key!;
        expect(publicKey.startsWith("bb_pk_live_")).toBe(true);
        expect(secretKey.startsWith("bb_sk_live_")).toBe(true);
        expect(created.apiKeys.public.publicKey).toBe(publicKey);

        const overview = await owner.projects.get(projectId);
        expect(overview.id).toBe(projectId);
        expect(overview.stats).toEqual({ collections: 0, documents: 0, realtimeNodes: 0, apiKeys: 2 });
        expect(overview.publicKeys[0]!.key).toBe(publicKey);
        expect(JSON.stringify(overview)).not.toContain(secretKey);

        const listedKeys = await owner.apiKeys.list(projectId);
        expect(listedKeys).toHaveLength(2);
        expect(JSON.stringify(listedKeys)).not.toContain(secretKey);
        expect(listedKeys.every((key) => key.key === undefined)).toBe(true);

        const extraKey = await owner.apiKeys.create(projectId, { type: "public", name: "extra" });
        expect(extraKey.key?.startsWith("bb_pk_live_")).toBe(true);
        await owner.apiKeys.revoke(projectId, extraKey.id);
        const afterRevoke = await owner.apiKeys.list(projectId);
        expect(afterRevoke.find((key) => key.id === extraKey.id)?.revokedAt).not.toBeNull();

        // Workspace -> projects helper mirrors projects API.
        expect((await owner.workspaces.projects(workspace.id).list()).some((p) => p.id === projectId)).toBe(true);

        // --- Security rules -----------------------------------------------
        const rulesState = await owner.rules.get(projectId);
        expect(rulesState.version).toBe(0);
        const invalidSave = owner.rules.saveDraft(projectId, {
          collections: { posts: { read: "auth === " } },
        });
        const invalidRulesError = await expectBunBaseError(invalidSave, {
          status: 400,
          code: "INVALID_RULES",
        });
        expect(invalidRulesError.details).toBeTruthy();

        const rules = {
          collections: {
            posts: {
              read: "auth != null",
              create: "auth != null && request.data.ownerId == auth.uid",
              update: "auth.uid == document.ownerId",
              delete: "auth.uid == document.ownerId",
            },
            private_notes: {
              read: "false",
              create: "false",
              update: "false",
              delete: "false",
            },
          },
          realtime: {
            "/rooms/**": { read: "auth != null", write: "auth != null" },
          },
        };
        const draft = await owner.rules.saveDraft(projectId, rules);
        expect(draft.version).toBe(0);
        expect((await owner.rules.get(projectId)).draft).toEqual(rules);
        const published = await owner.rules.publish(projectId);
        expect(published.version).toBe(1);
        expect(published.publishedAt).toBeTruthy();

        const allowOwner = await owner.rules.test(projectId, {
          action: "update",
          collection: "posts",
          auth: { uid: "u1" },
          document: { ownerId: "u1" },
        });
        expect(allowOwner.allowed).toBe(true);
        const denyAnon = await owner.rules.test(projectId, {
          action: "read",
          collection: "posts",
          auth: null,
        });
        expect(denyAnon.allowed).toBe(false);
        expect(denyAnon.reason.length).toBeGreaterThan(0);

        // --- Project end-user auth ----------------------------------------
        const anonProject = owner.project(projectId, { apiKey: publicKey });
        expect(await owner.projectUsers.list(projectId)).toEqual([]);

        const aliceEmail = `alice-${suffix}@example.com`;
        const bobEmail = `bob-${suffix}@example.com`;
        const aliceSession = await anonProject.auth.signUp({
          email: aliceEmail,
          password,
          data: { plan: "free" },
        });
        expect(aliceSession.user.email).toBe(aliceEmail);
        expect(aliceSession.user.data.plan).toBe("free");

        const bobSession = await anonProject.auth.signUp({ email: bobEmail, password });

        const listedUsers = await owner.projectUsers.list(projectId);
        expect(listedUsers).toHaveLength(2);
        expect(JSON.stringify(listedUsers)).not.toContain("password");

        const signedInAlice = await anonProject.auth.signIn({ email: aliceEmail, password });
        expect(signedInAlice.user.id).toBe(aliceSession.user.id);
        expect(signedInAlice.user.data.role).toBe("customer");
        expect((await anonProject.auth.me(signedInAlice.accessToken)).email).toBe(aliceEmail);
        await expect(anonProject.auth.me()).rejects.toMatchObject({ code: "MISSING_TOKEN" });

        const promoted = await owner.projectUsers.update(projectId, aliceSession.user.id, {
          data: { role: "manager" },
        });
        expect(promoted.data.role).toBe("manager");
        const managerSignIn = await anonProject.auth.signIn({ email: aliceEmail, password });
        expect(managerSignIn.user.data.role).toBe("manager");
        expect((await anonProject.auth.me(managerSignIn.accessToken)).data.role).toBe("manager");

        const aliceProject = owner.project(projectId, {
          apiKey: publicKey,
          token: aliceSession.accessToken,
        });
        const bobProject = owner.project(projectId, {
          apiKey: publicKey,
          token: bobSession.accessToken,
        });
        const anonymousData = owner.project(projectId, { apiKey: publicKey });
        const secretData = owner.project(projectId, { apiKey: secretKey });

        // --- Documents CRUD + rules enforcement ----------------------------
        await expect(
          anonymousData.documents("posts").create({ data: { title: "Anon", ownerId: aliceSession.user.id } }),
        ).rejects.toMatchObject({ code: "RULE_DENIED", status: 403 });

        const post1 = await aliceProject.documents("posts").create({
          id: "post-1",
          data: { title: "Hello", ownerId: aliceSession.user.id },
        });
        expect(post1.id).toBe("post-1");
        expect(post1.version).toBe(1);
        const post2 = await aliceProject.documents("posts").create({
          id: "post-2",
          data: { title: "Second", ownerId: aliceSession.user.id },
        });
        expect(post2.id).toBe("post-2");

        expect((await bobProject.documents("posts").get("post-1")).data.title).toBe("Hello");
        await expect(
          bobProject.documents("posts").update("post-1", { title: "Hacked" }),
        ).rejects.toMatchObject({ code: "RULE_DENIED", status: 403 });
        await expect(
          anonymousData.documents("posts").get("post-1"),
        ).rejects.toMatchObject({ code: "RULE_DENIED", status: 403 });
        await expect(
          aliceProject.documents("private_notes").create({ data: { text: "secret" } }),
        ).rejects.toMatchObject({ code: "RULE_DENIED", status: 403 });

        const page1 = await aliceProject.documents("posts").list({ limit: 1, order: "asc" });
        expect(page1.documents).toHaveLength(1);
        expect(page1.nextCursor).toBeTruthy();
        const page2 = await aliceProject.documents("posts").list({
          limit: 1,
          order: "asc",
          cursor: page1.nextCursor!,
        });
        expect(page2.documents).toHaveLength(1);
        expect(page2.documents[0]!.id).not.toBe(page1.documents[0]!.id);

        const filtered = await aliceProject
          .documents("posts")
          .list({ where: { ownerId: aliceSession.user.id }, order: "asc" });
        expect(filtered.documents).toHaveLength(2);

        const merged = await aliceProject.documents("posts").update("post-1", { title: "Updated" });
        expect(merged.data).toEqual({ title: "Updated", ownerId: aliceSession.user.id });
        expect(merged.version).toBe(2);

        const replaced = await aliceProject
          .documents("posts")
          .replace("post-1", { title: "Replaced", ownerId: aliceSession.user.id, tags: ["sdk"] });
        expect(replaced.data.tags).toEqual(["sdk"]);
        expect(replaced.version).toBe(3);

        await expect(bobProject.documents("posts").delete("post-1")).rejects.toMatchObject({
          code: "RULE_DENIED",
          status: 403,
        });
        await aliceProject.documents("posts").delete("post-1");
        await expect(aliceProject.documents("posts").get("post-1")).rejects.toMatchObject({
          code: "DOCUMENT_NOT_FOUND",
          status: 404,
        });

        // Collections management (owner JWT) + secret key bypass.
        const collections = await owner.collections.list(projectId);
        expect(collections.map((c) => c.name)).toContain("posts");
        const tempCollection = await owner.collections.create(projectId, "sdk_things");
        expect(tempCollection.name).toBe("sdk_things");
        await owner.collections.delete(projectId, "sdk_things");
        expect((await owner.collections.list(projectId)).map((c) => c.name)).not.toContain("sdk_things");

        const bypassDoc = await secretData
          .documents("private_notes")
          .create({ id: "server-note", data: { text: "server-side" } });
        expect(bypassDoc.data.text).toBe("server-side");

        // --- Realtime HTTP --------------------------------------------------
        const emptyNode = await aliceProject.realtime.get("/rooms/room_1");
        expect(emptyNode.exists).toBe(false);
        expect(emptyNode.value).toBeNull();

        const setNode = await aliceProject.realtime.set("/rooms/room_1", {
          players: 5,
          meta: { map: "arena" },
        });
        expect(setNode.exists).toBe(true);
        expect((setNode.value as any).players).toBe(5);

        const mergedNode = await aliceProject.realtime.update("/rooms/room_1", { players: 6 });
        expect(mergedNode.value).toEqual({ players: 6, meta: { map: "arena" } });

        await expect(anonymousData.realtime.get("/rooms/room_1")).rejects.toMatchObject({
          code: "RULE_DENIED",
          status: 403,
        });

        // --- Realtime WebSocket --------------------------------------------
        const ws1 = aliceProject.realtime.ws();
        const statuses: string[] = [];
        ws1.onStatus((status) => statuses.push(status));
        const collectionEvents: any[] = [];
        const pathEvents: any[] = [];
        ws1.onEvent((event) => {
          if (event.eventType.startsWith("document.")) collectionEvents.push(event);
          if (event.eventType.startsWith("realtime.")) pathEvents.push(event);
        });

        expect(ws1.status).toBe("idle");
        await ws1.connect();
        expect(ws1.connected).toBe(true);
        expect(ws1.status).toBe("connected");
        expect(statuses).toEqual(["connecting", "connected"]);
        expect((await ws1.ping()).ts).toBeGreaterThan(0);

        const collectionSub = await ws1.subscribeCollection("posts");
        expect(collectionSub.subscription).toBe("collection:posts");
        const pathSub = await ws1.subscribePath("/rooms/room_2");
        expect(pathSub.subscription).toBe("path:/rooms/room_2");
        expect(pathSub.snapshot?.exists).toBe(false);
        expect(ws1.subscriptionsCount).toBe(2);

        // HTTP write -> outbox -> Kafka -> Redis -> WS event.
        const wsDoc = await aliceProject.documents("posts").create({
          id: "post-ws",
          data: { title: "WS event", ownerId: aliceSession.user.id },
        });
        const delivered = await waitFor(
          () => collectionEvents.find((event) => event.data?.documentId === wsDoc.id),
          10_000,
          "collection event over SDK WebSocket",
        );
        expect(delivered.eventType).toBe("document.created");
        expect(delivered.subscription).toBe("collection:posts");
        expect(typeof delivered.eventId).toBe("string");

        // WS set on path broadcast to subscribers.
        const setAck = await ws1.set("/rooms/room_2", { players: 3 });
        expect((setAck.value as any).players).toBe(3);
        await waitFor(
          () => pathEvents.find((event) => event.eventType === "realtime.updated" && event.data?.value?.players === 3),
          10_000,
          "realtime.updated event from WS set",
        );

        // Second WS client sees live updates made by the first tab.
        const ws2 = bobProject.realtime.ws();
        const ws2Events: any[] = [];
        ws2.onEvent((event) => ws2Events.push(event));
        await ws2.connect();
        const ws2Path = await ws2.subscribePath("/rooms/room_2");
        expect(ws2Path.snapshot?.value).toEqual({ players: 3 });
        expect(ws2Path.snapshot?.version).toBe(1);

        const ws2GotUpdate = new Promise<any>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("ws2 did not receive update")), 10_000);
          const off = ws2.onEvent((event) => {
            if (event.eventType === "realtime.updated" && event.data?.value?.players === 7) {
              clearTimeout(timer);
              off();
              resolve(event);
            }
          });
        });
        await ws1.update("/rooms/room_2", { players: 7 });
        const updateEvent = await ws2GotUpdate;
        expect(updateEvent.data.value).toEqual({ players: 7 });
        expect(ws2Events.some((event) => event.data?.value?.players === 7)).toBe(true);

        const gotNode = await ws2.get("/rooms/room_2");
        expect((gotNode.value as any).players).toBe(7);
        await ws2.delete("/rooms/room_2");
        await waitFor(
          () => ws2Events.find((event) => event.eventType === "realtime.deleted"),
          10_000,
          "realtime.deleted event on ws2",
        );
        ws2.disconnect();
        expect(ws2.status).toBe("disconnected");
        expect(ws2.connected).toBe(false);

        // Analytics sees the live WS connection + subscriptions while ws1 is open.
        await sleep(1100);
        const liveAnalytics = await owner.analytics.overview(projectId, { window: "15m" });
        expect(liveAnalytics.window).toBe("15m");
        expect(liveAnalytics.series).toHaveLength(15);
        expect(liveAnalytics.activeConnections).toBe(1);
        expect(liveAnalytics.activeSubscriptions).toBe(2);

        // Manual reconnect keeps subscriptions and re-subscribes them.
        ws1.disconnect();
        expect(ws1.status).toBe("disconnected");
        const pathEventsBeforeReconnect = pathEvents.length;
        await ws1.connect();
        expect(ws1.status).toBe("connected");
        expect(ws1.subscriptionsCount).toBe(2);
        // connect() resolves only after retained subscriptions are re-established.
        await ws1.set("/rooms/room_2", { players: 9 });
        await waitFor(
          () =>
            pathEvents
              .slice(pathEventsBeforeReconnect)
              .find((event) => event.eventType === "realtime.updated" && event.data?.value?.players === 9),
          10_000,
          "resubscribed path events after reconnect",
        );
        await aliceProject.documents("posts").create({
          id: "post-ws-2",
          data: { title: "After reconnect", ownerId: aliceSession.user.id },
        });
        await waitFor(
          () => collectionEvents.find((event) => event.data?.documentId === "post-ws-2"),
          10_000,
          "collection event after reconnect",
        );

        await pathSub.unsubscribe();
        expect(pathSub.subscription).toBe("path:/rooms/room_2");
        expect(ws1.subscriptionsCount).toBe(1);
        await collectionSub.unsubscribe();
        expect(ws1.subscriptionsCount).toBe(0);
        ws1.disconnect();

        // The reconnect test recreated /rooms/room_2 via ws1.set() — clean it up.
        await aliceProject.realtime.delete("/rooms/room_2");

        // Realtime HTTP delete.
        await aliceProject.realtime.delete("/rooms/room_1");
        expect((await aliceProject.realtime.get("/rooms/room_1")).exists).toBe(false);
        await expect(anonymousData.realtime.delete("/rooms/room_1")).rejects.toBeTruthy();

        // --- Raw HTTP helper (API Playground) -------------------------------
        const rawOk = await owner.raw("/v1/workspaces", { auth: true });
        expect(rawOk.status).toBe(200);
        expect(rawOk.ok).toBe(true);
        expect(rawOk.headers["content-type"]).toContain("application/json");
        expect(Array.isArray((rawOk.body as any).workspaces)).toBe(true);
        expect(rawOk.durationMs).toBeGreaterThanOrEqual(0);

        const rawError = await owner.raw("/v1/does-not-exist");
        expect(rawError.status).toBe(404);
        expect(rawError.ok).toBe(false);
        expect((rawError.body as any).error.code).toBe("NOT_FOUND");

        const rawPost = await owner.raw(`/v1/projects/${projectId}/auth/signin`, {
          method: "POST",
          headers: { "x-api-key": publicKey },
          body: { email: aliceEmail, password },
        });
        expect(rawPost.status).toBe(200);
        expect((rawPost.body as any).accessToken).toBeTruthy();

        // --- Project overview stats + analytics -----------------------------
        const finalOverview = await owner.projects.get(projectId);
        expect(finalOverview.stats.collections).toBeGreaterThanOrEqual(2);
        expect(finalOverview.stats.documents).toBeGreaterThanOrEqual(3); // post-2, post-ws, post-ws-2 (+ server-note in private_notes)
        expect(finalOverview.stats.realtimeNodes).toBe(0);

        await sleep(1100);
        const analytics = await owner.analytics.overview(projectId, { window: "15m" });
        expect(analytics.requests).toBeGreaterThan(10);
        expect(analytics.errors).toBeGreaterThan(0);
        expect(analytics.errorRate).toBeGreaterThan(0);
        expect(analytics.avgLatencyMs).toBeGreaterThanOrEqual(0);
        expect(analytics.p95LatencyMs).toBeGreaterThanOrEqual(0);
        expect(analytics.endpoints.length).toBeGreaterThan(0);
        expect(analytics.statusCodes.some((entry) => entry.status === 403)).toBe(true);
        expect(analytics.recentErrors.length).toBeGreaterThan(0);
        expect(analytics.activeConnections).toBe(0);

        // --- Cleanup + typed errors ------------------------------------------
        await owner.projects.delete(projectId);
        const deletedId = projectId;
        projectId = null;
        const goneError = await expectBunBaseError(owner.projects.get(deletedId), {
          status: 404,
          code: "PROJECT_NOT_FOUND",
        });
        expect(isBunBaseError(goneError)).toBe(true);

        await owner.auth.signOut();
        expect(owner.isAuthenticated()).toBe(false);
        expect(jar.getRefreshCookie()).toBeNull();
        const afterSignOut = createClient({ baseUrl: API_URL, fetch: jar.fetch });
        expect(await afterSignOut.auth.restoreSession()).toBeNull();
      } finally {
        if (projectId && owner?.isAuthenticated()) {
          await owner.projects.delete(projectId).catch(() => {});
        }
      }
    },
    90_000,
  );
});

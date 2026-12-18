import { describe, expect, test } from "bun:test";
import {
  API_URL,
  PASSWORD,
  createOwnerWithProject,
  expectBunBaseError,
  sleep,
  uniqueSuffix,
  waitFor,
} from "./helpers";

describe("console API integration: data plane, rules, auth, realtime and analytics", () => {
  test(
    "enforces Security Rules, serves CRUD via SDK, streams realtime events and reports analytics",
    async () => {
      const owner = await createOwnerWithProject("data");
      const suffix = uniqueSuffix();
      const { projectId, publicKey, secretKey, client: ownerClient } = owner;
      let ws1 = null;
      let ws2 = null;

      try {
        // --- Rules: draft validation, publish, test simulator ----------------
        const initialRules = await ownerClient.rules.get(projectId);
        expect(initialRules.version).toBe(0);
        expect(initialRules.draft).toEqual({});

        const invalid = await expectBunBaseError(
          ownerClient.rules.saveDraft(projectId, { collections: { posts: { read: "auth === " } } }),
          { status: 400, code: "INVALID_RULES" },
        );
        expect(invalid.details).toBeTruthy();

        const rules = {
          collections: {
            posts: {
              read: "auth != null",
              create: "auth != null && request.data.ownerId == auth.uid",
              update: "auth.uid == document.ownerId",
              delete: "auth.uid == document.ownerId",
            },
            private_notes: { read: "false", create: "false", update: "false", delete: "false" },
            sdk_demo: {
              read: "auth != null",
              create: "auth != null && request.data.ownerId == auth.uid",
              update: "auth.uid == document.ownerId",
              delete: "auth.uid == document.ownerId",
            },
          },
          realtime: {
            "/rooms/**": { read: "auth != null", write: "auth != null" },
            "/sdk_demo/**": { read: "auth != null", write: "auth != null" },
          },
        };
        const draft = await ownerClient.rules.saveDraft(projectId, rules);
        expect(draft.version).toBe(0);
        expect(draft.draft).toEqual(rules);
        expect((await ownerClient.rules.get(projectId)).published).toEqual({});

        const published = await ownerClient.rules.publish(projectId);
        expect(published.version).toBe(1);
        expect(published.published).toEqual(rules);
        expect(published.publishedAt).toBeTruthy();

        const inlineTest = await ownerClient.rules.test(projectId, {
          rules: { collections: { items: { read: "auth.uid == document.ownerId" } } },
          action: "read",
          collection: "items",
          auth: { uid: "u1" },
          document: { ownerId: "u1" },
        });
        expect(inlineTest.allowed).toBe(true);
        expect(inlineTest.evaluated).toBe("collection");
        expect(inlineTest.reason).toBeTruthy();

        const draftAllow = await ownerClient.rules.test(projectId, {
          useDraft: true,
          action: "update",
          collection: "posts",
          auth: { uid: "u1" },
          document: { ownerId: "u1" },
        });
        expect(draftAllow.allowed).toBe(true);

        const publishedDeny = await ownerClient.rules.test(projectId, {
          useDraft: false,
          action: "read",
          collection: "posts",
          auth: null,
        });
        expect(publishedDeny.allowed).toBe(false);
        expect(publishedDeny.reason.length).toBeGreaterThan(0);

        const realtimeRule = await ownerClient.rules.test(projectId, {
          useDraft: false,
          action: "write",
          path: "/rooms/room_1",
          auth: null,
        });
        expect(realtimeRule.allowed).toBe(false);
        expect(realtimeRule.evaluated).toBe("realtime");

        // --- Project users: signup / signin / me / owner-only listing --------
        const anon = ownerClient.project(projectId, { apiKey: publicKey });
        expect(await ownerClient.projectUsers.list(projectId)).toEqual([]);

        const aliceEmail = `alice-${suffix}@example.com`;
        const bobEmail = `bob-${suffix}@example.com`;
        const alice = await anon.auth.signUp({ email: aliceEmail, password: PASSWORD, data: { plan: "free" } });
        const bob = await anon.auth.signUp({ email: bobEmail, password: PASSWORD, data: { plan: "pro" } });
        expect(alice.user.email).toBe(aliceEmail);
        expect(alice.user.data.plan).toBe("free");

        const users = await ownerClient.projectUsers.list(projectId);
        expect(users).toHaveLength(2);
        expect(users.map((user) => user.email).sort()).toEqual([aliceEmail, bobEmail].sort());
        expect(JSON.stringify(users)).not.toContain("password");

        const wrongPassword = await expectBunBaseError(
          anon.auth.signIn({ email: aliceEmail, password: "wrong-password" }),
          { status: 401 },
        );
        expect(wrongPassword.code).toBeTruthy();

        const aliceSignIn = await anon.auth.signIn({ email: aliceEmail, password: PASSWORD });
        expect(aliceSignIn.user.id).toBe(alice.user.id);
        expect(aliceSignIn.accessToken).toBeTruthy();
        expect((await anon.auth.me(aliceSignIn.accessToken)).email).toBe(aliceEmail);
        await expectBunBaseError(anon.auth.me(), { status: 401, code: "MISSING_TOKEN" });

        // --- Documents CRUD through public key + project user tokens ---------
        const aliceData = ownerClient.project(projectId, {
          apiKey: publicKey,
          token: alice.accessToken,
        });
        const bobData = ownerClient.project(projectId, {
          apiKey: publicKey,
          token: bob.accessToken,
        });
        const ownerData = ownerClient.project(projectId, { apiKey: publicKey, token: () => ownerClient.getAccessToken() });
        const secretData = ownerClient.project(projectId, { apiKey: secretKey });

        await expectBunBaseError(
          anon.documents("posts").create({ data: { title: "Anon", ownerId: alice.user.id } }),
          { status: 403, code: "RULE_DENIED" },
        );

        const post1 = await aliceData.documents("posts").create({
          id: "post-1",
          data: { title: "Hello", ownerId: alice.user.id, tags: ["intro"] },
        });
        expect(post1.id).toBe("post-1");
        expect(post1.version).toBe(1);
        const post2 = await aliceData.documents("posts").create({
          id: "post-2",
          data: { title: "Second", ownerId: alice.user.id },
        });
        expect(post2.id).toBe("post-2");

        // Rules allow any authenticated project user to read posts...
        expect((await bobData.documents("posts").get("post-1")).data.title).toBe("Hello");
        // ...but only the owner to update/delete.
        await expectBunBaseError(bobData.documents("posts").update("post-1", { title: "Hacked" }), {
          status: 403,
          code: "RULE_DENIED",
        });
        await expectBunBaseError(bobData.documents("posts").delete("post-1"), {
          status: 403,
          code: "RULE_DENIED",
        });
        await expectBunBaseError(anon.documents("posts").get("post-1"), {
          status: 403,
          code: "RULE_DENIED",
        });
        await expectBunBaseError(aliceData.documents("private_notes").create({ data: { text: "secret" } }), {
          status: 403,
          code: "RULE_DENIED",
        });

        // Pagination and where filters.
        const page1 = await aliceData.documents("posts").list({ limit: 1, order: "asc" });
        expect(page1.documents).toHaveLength(1);
        expect(page1.nextCursor).toBeTruthy();
        const page2 = await aliceData.documents("posts").list({
          limit: 1,
          order: "asc",
          cursor: page1.nextCursor,
        });
        expect(page2.documents).toHaveLength(1);
        expect(page2.documents[0].id).not.toBe(page1.documents[0].id);
        const filtered = await aliceData
          .documents("posts")
          .list({ where: { ownerId: alice.user.id }, order: "asc" });
        expect(filtered.documents.map((doc) => doc.id)).toEqual(["post-1", "post-2"]);

        // Update (merge) and replace (PUT) bump the version.
        const merged = await aliceData.documents("posts").update("post-1", { title: "Updated" });
        expect(merged.data).toEqual({ title: "Updated", ownerId: alice.user.id, tags: ["intro"] });
        expect(merged.version).toBe(2);
        const replaced = await aliceData
          .documents("posts")
          .replace("post-1", { title: "Replaced", ownerId: alice.user.id });
        expect(replaced.data).toEqual({ title: "Replaced", ownerId: alice.user.id });
        expect(replaced.version).toBe(3);

        // Owner platform JWT bypasses rules; secret key also bypasses rules.
        const ownerDoc = await ownerData.documents("private_notes").create({
          id: "owner-note",
          data: { text: "owner bypass" },
        });
        expect(ownerDoc.id).toBe("owner-note");
        const secretDoc = await secretData.documents("private_notes").create({
          id: "server-note",
          data: { text: "secret bypass" },
        });
        expect(secretDoc.data.text).toBe("secret bypass");

        // Delete + 404 afterwards.
        await aliceData.documents("posts").delete("post-1");
        await expectBunBaseError(aliceData.documents("posts").get("post-1"), {
          status: 404,
          code: "DOCUMENT_NOT_FOUND",
        });

        // --- Realtime HTTP + WebSocket ---------------------------------------
        const emptyNode = await aliceData.realtime.get("/rooms/room_1");
        expect(emptyNode.exists).toBe(false);
        expect(emptyNode.value).toBeNull();

        const node = await aliceData.realtime.set("/rooms/room_1", { players: 5, map: "arena" });
        expect(node.exists).toBe(true);
        expect(node.value).toEqual({ players: 5, map: "arena" });
        const mergedNode = await aliceData.realtime.update("/rooms/room_1", { players: 6 });
        expect(mergedNode.value).toEqual({ players: 6, map: "arena" });
        await expectBunBaseError(anon.realtime.get("/rooms/room_1"), { status: 403, code: "RULE_DENIED" });

        ws1 = aliceData.realtime.ws();
        const ws1Events = [];
        ws1.onEvent((event) => ws1Events.push(event));
        await ws1.connect();
        expect(ws1.connected).toBe(true);
        const sub = await ws1.subscribePath("/rooms/room_1");
        expect(sub.snapshot.exists).toBe(true);
        expect(sub.snapshot.value).toEqual({ players: 6, map: "arena" });

        ws2 = bobData.realtime.ws();
        const ws2Events = [];
        ws2.onEvent((event) => ws2Events.push(event));
        await ws2.connect();
        const sub2 = await ws2.subscribePath("/rooms/room_1");
        expect(sub2.snapshot.value).toEqual({ players: 6, map: "arena" });

        // Open tab 2 receives the update pushed by tab 1.
        await ws1.set("/rooms/room_1", { players: 7, map: "arena" });
        await waitFor(
          () =>
            ws2Events.find(
              (event) => event.eventType === "realtime.updated" && event.data?.value?.players === 7,
            ),
          10_000,
          "realtime.updated event on second WebSocket",
        );
        await waitFor(
          () =>
            ws1Events.find(
              (event) => event.eventType === "realtime.updated" && event.data?.value?.players === 7,
            ),
          10_000,
          "realtime.updated event on first WebSocket",
        );

        // Document changes over HTTP are delivered over the outbox -> Kafka -> WS pipeline.
        const wsDoc = await aliceData.documents("posts").create({
          id: "post-ws",
          data: { title: "Realtime post", ownerId: alice.user.id },
        });
        const collectionSub = await ws2.subscribeCollection("posts");
        expect(collectionSub.subscription).toBe("collection:posts");
        // Write after subscribing to avoid relying on backlog replay.
        await aliceData.documents("posts").update("post-ws", { title: "Realtime post v2" });
        await waitFor(
          () =>
            ws2Events.find(
              (event) =>
                event.eventType.startsWith("document.") && event.data?.documentId === wsDoc.id,
            ) ||
            ws2Events.find(
              (event) => event.eventType === "document.created" && event.data?.document?.id === wsDoc.id,
            ),
          10_000,
          "document event over WebSocket",
        );

        ws1.disconnect();
        ws2.disconnect();
        expect(ws1.connected).toBe(false);
        expect(ws2.connected).toBe(false);
        await aliceData.realtime.delete("/rooms/room_1");
        expect((await aliceData.realtime.get("/rooms/room_1")).exists).toBe(false);

        // --- Analytics overview reflects real traffic -------------------------
        await sleep(1200);
        const analytics = await ownerClient.analytics.overview(projectId, { window: "15m" });
        expect(analytics.window).toBe("15m");
        expect(analytics.series).toHaveLength(15);
        expect(analytics.requests).toBeGreaterThan(10);
        expect(analytics.errors).toBeGreaterThan(0);
        expect(analytics.errorRate).toBeGreaterThan(0);
        expect(analytics.avgLatencyMs).toBeGreaterThanOrEqual(0);
        expect(analytics.p95LatencyMs).toBeGreaterThanOrEqual(0);
        expect(analytics.endpoints.length).toBeGreaterThan(0);
        expect(analytics.statusCodes.some((entry) => entry.status === 403)).toBe(true);
        expect(analytics.recentErrors.length).toBeGreaterThan(0);
        expect(analytics.activeConnections).toBe(0);

        // Project overview stats now include the created collections/documents/realtime nodes.
        const overview = await ownerClient.projects.get(projectId);
        expect(overview.stats.collections).toBeGreaterThanOrEqual(2);
        expect(overview.stats.documents).toBeGreaterThanOrEqual(4);
        expect(overview.stats.realtimeNodes).toBe(0);

        // Raw API Playground request against a live data-plane route.
        const rawData = await ownerClient.raw(
          `/v1/projects/${projectId}/collections/posts/documents?order=asc`,
          { headers: { "x-api-key": publicKey, authorization: `Bearer ${alice.accessToken}` } },
        );
        expect(rawData.status).toBe(200);
        expect(Array.isArray(rawData.body.documents)).toBe(true);
        expect(rawData.body.documents.some((doc) => doc.id === "post-2")).toBe(true);
        expect(API_URL).toBeTruthy();
      } finally {
        ws1?.disconnect();
        ws2?.disconnect();
        await owner.cleanup();
      }
    },
    90_000,
  );
});

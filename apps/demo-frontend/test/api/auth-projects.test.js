import { describe, expect, test } from "bun:test";
import { createClient, isBunBaseError } from "@bunbase/sdk";
import {
  API_URL,
  PASSWORD,
  createJarClient,
  createOwnerWithProject,
  expectBunBaseError,
  uniqueSuffix,
} from "./helpers";

describe("console API integration: auth, workspaces and projects", () => {
  test(
    "signs up, creates a workspace and project, manages keys and removes the project",
    async () => {
      const suffix = uniqueSuffix();
      const email = `console-${suffix}@example.com`;
      const { jar, client } = createJarClient();
      let projectId = null;

      try {
        const health = await client.health();
        expect(health.status).toBe("ok");
        expect(health.services).toEqual({ postgres: true, redis: true, kafka: true });

        // Sign up -> access token in memory, refresh token in the HttpOnly cookie jar.
        const session = await client.auth.signUp({ email, password: PASSWORD, name: "Console Tester" });
        expect(session.account.email).toBe(email);
        expect(session.accessToken).toBeTruthy();
        expect(session.expiresIn).toBeGreaterThan(0);
        expect(client.getAccessToken()).toBe(session.accessToken);
        expect(jar.getRefreshCookie()).toContain("bb_refresh=");
        expect((await client.auth.me()).email).toBe(email);

        // New accounts start without workspaces (onboarding flow on the dashboard).
        expect(await client.workspaces.list()).toEqual([]);

        const workspace = await client.workspaces.create({ name: `Console Workspace ${suffix}` });
        expect(workspace.id).toBeTruthy();
        expect(workspace.accountId).toBe(session.account.id);
        expect((await client.workspaces.list()).map((item) => item.id)).toContain(workspace.id);

        // Restore session in a brand new client using only the refresh cookie.
        const restoredClient = createClient({ baseUrl: API_URL, fetch: jar.fetch });
        expect(restoredClient.isAuthenticated()).toBe(false);
        const restored = await restoredClient.auth.restoreSession();
        expect(restored?.account.email).toBe(email);
        expect(restoredClient.isAuthenticated()).toBe(true);
        expect((await restoredClient.auth.me()).email).toBe(email);

        // Wrong password is rejected without clearing the new client's session.
        const badClient = createClient({ baseUrl: API_URL });
        await expect(badClient.auth.signIn({ email, password: "wrong-password" })).rejects.toMatchObject({
          status: 401,
          code: "INVALID_CREDENTIALS",
        });

        // Create a project with default public + secret keys.
        const created = await client.projects.create(workspace.id, { name: `Console Project ${suffix}` });
        projectId = created.project.id;
        expect(created.project.id).toBe(projectId);
        expect(created.apiKeys.public.key).toStartWith("bb_pk_live_");
        expect(created.apiKeys.secret.key).toStartWith("bb_sk_live_");

        expect((await client.projects.list(workspace.id)).map((p) => p.id)).toContain(projectId);
        expect((await client.workspaces.projects(workspace.id).list()).map((p) => p.id)).toContain(projectId);

        // Project overview exposes public keys and stats, never the secret key.
        const overview = await client.projects.get(projectId);
        expect(overview.name).toBe(`Console Project ${suffix}`);
        expect(overview.stats).toEqual({ collections: 0, documents: 0, realtimeNodes: 0, apiKeys: 2 });
        expect(overview.publicKeys[0].key).toBe(created.apiKeys.public.key);
        expect(JSON.stringify(overview)).not.toContain(created.apiKeys.secret.key);

        // API keys: list never leaks secrets, new keys are revealed once, revoke marks them.
        const keys = await client.apiKeys.list(projectId);
        expect(keys).toHaveLength(2);
        expect(keys.every((key) => key.key === undefined)).toBe(true);
        expect(JSON.stringify(keys)).not.toContain(created.apiKeys.secret.key);

        const revealKey = await client.apiKeys.create(projectId, { type: "secret", name: "ci" });
        expect(revealKey.key).toStartWith("bb_sk_live_");
        expect(revealKey.name).toBe("ci");
        await client.apiKeys.revoke(projectId, revealKey.id);
        const keysAfterRevoke = await client.apiKeys.list(projectId);
        expect(keysAfterRevoke.find((key) => key.id === revealKey.id).revokedAt).not.toBeNull();

        // Collections management used by the Database Explorer sidebar.
        const collection = await client.collections.create(projectId, { name: "console_items" });
        expect(collection.name).toBe("console_items");
        expect((await client.collections.list(projectId)).map((c) => c.name)).toEqual(["console_items"]);
        await client.collections.delete(projectId, "console_items");
        expect(await client.collections.list(projectId)).toEqual([]);

        // API Playground raw helper: success, 404 and authenticated calls.
        const rawOk = await client.raw("/v1/workspaces", { auth: true });
        expect(rawOk.status).toBe(200);
        expect(rawOk.ok).toBe(true);
        expect(rawOk.method).toBe("GET");
        expect(rawOk.headers["content-type"]).toContain("application/json");
        expect(Array.isArray(rawOk.body.workspaces)).toBe(true);
        expect(rawOk.durationMs).toBeGreaterThanOrEqual(0);
        expect(rawOk.url).toBe(`${API_URL}/v1/workspaces`);

        const rawNotFound = await client.raw("/v1/does-not-exist");
        expect(rawNotFound.status).toBe(404);
        expect(rawNotFound.ok).toBe(false);
        expect(rawNotFound.body.error.code).toBe("NOT_FOUND");

        const rawCreate = await client.raw("/v1/workspaces", {
          method: "POST",
          body: { name: `Raw Workspace ${suffix}` },
          auth: true,
        });
        expect(rawCreate.status).toBe(201);
        expect(rawCreate.body.workspace.name).toBe(`Raw Workspace ${suffix}`);

        // Delete project -> subsequent reads 404.
        await client.projects.delete(projectId);
        const deletedId = projectId;
        projectId = null;
        const gone = await expectBunBaseError(client.projects.get(deletedId), {
          status: 404,
          code: "PROJECT_NOT_FOUND",
        });
        expect(isBunBaseError(gone)).toBe(true);

        // Sign out clears memory + cookie; restore returns null afterwards.
        await client.auth.signOut();
        expect(client.isAuthenticated()).toBe(false);
        expect(client.getAccessToken()).toBeNull();
        expect(jar.getRefreshCookie()).toBeNull();
        const afterSignOut = createClient({ baseUrl: API_URL, fetch: jar.fetch });
        expect(await afterSignOut.auth.restoreSession()).toBeNull();
      } finally {
        if (projectId && client.isAuthenticated()) {
          await client.projects.delete(projectId).catch(() => {});
        }
        await client.auth.signOut().catch(() => {});
      }
    },
    60_000,
  );

  test(
    "blocks a foreign account from another owner's project, workspace and project users",
    async () => {
      const owner = await createOwnerWithProject("owner");
      const intruder = createJarClient();
      const intruderEmail = `intruder-${uniqueSuffix()}@example.com`;

      try {
        await intruder.client.auth.signUp({
          email: intruderEmail,
          password: PASSWORD,
          name: "Intruder",
        });

        // Dashboard for a foreign project fails with 404 (no existence leak).
        await expectBunBaseError(intruder.client.projects.get(owner.projectId), {
          status: 404,
          code: "PROJECT_NOT_FOUND",
        });
        // Foreign workspace project listing is also hidden.
        await expectBunBaseError(intruder.client.projects.list(owner.workspace.id), {
          status: 404,
          code: "WORKSPACE_NOT_FOUND",
        });
        await expectBunBaseError(
          intruder.client.projects.create(owner.workspace.id, { name: "Stolen" }),
          { status: 404, code: "WORKSPACE_NOT_FOUND" },
        );

        // API keys / rules / analytics / project users are owner-only.
        await expectBunBaseError(intruder.client.apiKeys.list(owner.projectId), { status: 404 });
        await expectBunBaseError(intruder.client.rules.get(owner.projectId), { status: 404 });
        await expectBunBaseError(intruder.client.analytics.overview(owner.projectId), { status: 404 });
        await expectBunBaseError(intruder.client.projectUsers.list(owner.projectId), { status: 404 });
        const foreignUsers = await intruder.client.raw(`/v1/projects/${owner.projectId}/auth/users`, {
          auth: true,
        });
        expect(foreignUsers.status).toBe(404);
        expect(foreignUsers.body.error.code).toBe("PROJECT_NOT_FOUND");

        // Calling the data plane with the public key still requires a valid project user token.
        const anon = createClient({ baseUrl: API_URL }).project(owner.projectId, {
          apiKey: owner.publicKey,
        });
        await expectBunBaseError(anon.realtime.get("/rooms/private"), { status: 403, code: "RULE_DENIED" });

        // Revoking the public key invalidates it for default-deny access.
        const keys = await owner.client.apiKeys.list(owner.projectId);
        const defaultPublic = keys.find((key) => key.type === "public" && key.name === "default");
        await owner.client.apiKeys.revoke(owner.projectId, defaultPublic.id);
        const revokedAnon = createClient({ baseUrl: API_URL }).project(owner.projectId, {
          apiKey: owner.publicKey,
        });
        const revokedError = await expectBunBaseError(revokedAnon.documents("posts").list());
        expect([401, 403]).toContain(revokedError.status);

        // Sanity: owner still has access while the intruder is signed in elsewhere.
        expect((await owner.client.projects.get(owner.projectId)).id).toBe(owner.projectId);
      } finally {
        await intruder.client.auth.signOut().catch(() => {});
        await owner.cleanup();
      }
    },
    60_000,
  );
});

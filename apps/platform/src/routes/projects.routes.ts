import { Elysia, t } from "elysia";
import {
  assertProjectOwned,
  createApiKey,
  deleteProject,
  getProjectOverview,
  listApiKeys,
  revokeApiKey,
} from "../services/projects.service";
import {
  getRulesState,
  publishDraftRules,
  saveDraftRules,
  testRules,
} from "../services/rules.service";
import { requirePlatformAuth } from "../services/requestAuth";

export const projectRoutes = new Elysia({ prefix: "/v1/projects/:projectId" })
  .get("/", async ({ headers, params }) => {
    const { account } = await requirePlatformAuth(headers);
    const project = await getProjectOverview(account.id, params.projectId);
    return { project };
  })
  .delete("/", async ({ headers, params, set }) => {
    const { account } = await requirePlatformAuth(headers);
    await deleteProject(account.id, params.projectId);
    set.status = 204;
    return null;
  })
  // --- API keys -------------------------------------------------------------
  .get("/api-keys", async ({ headers, params }) => {
    const { account } = await requirePlatformAuth(headers);
    await assertProjectOwned(account.id, params.projectId);
    const apiKeys = await listApiKeys(params.projectId);
    return { apiKeys };
  })
  .post(
    "/api-keys",
    async ({ headers, params, body, set }) => {
      const { account } = await requirePlatformAuth(headers);
      await assertProjectOwned(account.id, params.projectId);
      const apiKey = await createApiKey(params.projectId, body.type, body.name);
      set.status = 201;
      return { apiKey };
    },
    {
      body: t.Object({
        type: t.Union([t.Literal("public"), t.Literal("secret")]),
        name: t.Optional(t.String()),
      }),
    },
  )
  .delete("/api-keys/:keyId", async ({ headers, params, set }) => {
    const { account } = await requirePlatformAuth(headers);
    await assertProjectOwned(account.id, params.projectId);
    await revokeApiKey(params.projectId, params.keyId);
    set.status = 204;
    return null;
  })
  // --- Security rules -------------------------------------------------------
  .get("/rules", async ({ headers, params }) => {
    const { account } = await requirePlatformAuth(headers);
    await assertProjectOwned(account.id, params.projectId);
    const rules = await getRulesState(params.projectId);
    return { rules };
  })
  .put(
    "/rules",
    async ({ headers, params, body }) => {
      const { account } = await requirePlatformAuth(headers);
      await assertProjectOwned(account.id, params.projectId);
      const rules = await saveDraftRules(params.projectId, body.rules);
      return { rules };
    },
    { body: t.Object({ rules: t.Any() }) },
  )
  .post("/rules/publish", async ({ headers, params }) => {
    const { account } = await requirePlatformAuth(headers);
    await assertProjectOwned(account.id, params.projectId);
    const rules = await publishDraftRules(params.projectId);
    return { rules };
  })
  .post(
    "/rules/test",
    async ({ headers, params, body }) => {
      const { account } = await requirePlatformAuth(headers);
      await assertProjectOwned(account.id, params.projectId);
      const result = await testRules(params.projectId, body as any);
      return { result };
    },
    {
      body: t.Object({
        rules: t.Optional(t.Any()),
        useDraft: t.Optional(t.Boolean()),
        action: t.String(),
        collection: t.Optional(t.String()),
        path: t.Optional(t.String()),
        auth: t.Optional(
          t.Union([
            t.Null(),
            t.Object({ uid: t.Optional(t.String()), email: t.Optional(t.String()) }),
          ]),
        ),
        document: t.Optional(t.Any()),
        requestData: t.Optional(t.Any()),
        method: t.Optional(t.String()),
      }),
    },
  );

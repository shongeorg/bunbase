import { Elysia, t } from "elysia";
import { unauthorized } from "../lib/errors";
import {
  getProjectUser,
  listProjectUsers,
  signInProjectUser,
  signUpProjectUser,
  updateProjectUserData,
  verifyProjectUserToken,
} from "../services/projectAuth.service";
import { assertProjectOwned } from "../services/projects.service";
import {
  extractBearer,
  requirePlatformAuth,
  requireProjectApiKey,
} from "../services/requestAuth";

export const projectAuthRoutes = new Elysia({
  prefix: "/v1/projects/:projectId/auth",
})
  .post(
    "/signup",
    async ({ headers, params, body, set }) => {
      await requireProjectApiKey(params.projectId, headers);
      const session = await signUpProjectUser(params.projectId, {
        email: body.email,
        password: body.password,
        data: body.data,
      });
      set.status = 201;
      return session;
    },
    {
      body: t.Object({
        email: t.String(),
        password: t.String(),
        data: t.Optional(t.Record(t.String(), t.Any())),
      }),
    },
  )
  .post(
    "/signin",
    async ({ headers, params, body }) => {
      await requireProjectApiKey(params.projectId, headers);
      return signInProjectUser(params.projectId, {
        email: body.email,
        password: body.password,
      });
    },
    {
      body: t.Object({
        email: t.String(),
        password: t.String(),
      }),
    },
  )
  .get("/me", async ({ headers, params }) => {
    await requireProjectApiKey(params.projectId, headers);
    const token = extractBearer(headers.authorization ?? headers.Authorization);
    if (!token) throw unauthorized("Missing project user token", "MISSING_TOKEN");
    const auth = await verifyProjectUserToken(token, params.projectId);
    const user = await getProjectUser(params.projectId, auth.uid);
    return { user: { ...user, projectId: params.projectId } };
  })
  .get("/users", async ({ headers, params, query }) => {
    const { account } = await requirePlatformAuth(headers);
    await assertProjectOwned(account.id, params.projectId);
    const limit = query.limit ? Number(query.limit) : undefined;
    const users = await listProjectUsers(params.projectId, limit);
    return { users };
  })
  .patch(
    "/users/:userId",
    async ({ headers, params, body }) => {
      const { account } = await requirePlatformAuth(headers);
      await assertProjectOwned(account.id, params.projectId);
      const user = await updateProjectUserData(params.projectId, params.userId, body.data);
      return { user };
    },
    { body: t.Object({ data: t.Record(t.String(), t.Any()) }) },
  );

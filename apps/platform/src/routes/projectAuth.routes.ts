import { Elysia, t } from "elysia";
import { unauthorized } from "../lib/errors";
import {
  signInProjectUser,
  signUpProjectUser,
  verifyProjectUserToken,
} from "../services/projectAuth.service";
import {
  extractBearer,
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
    return { user: { id: auth.uid, email: auth.email ?? null } };
  });

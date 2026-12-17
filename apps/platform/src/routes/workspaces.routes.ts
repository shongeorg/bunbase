import { Elysia, t } from "elysia";
import {
  createProject,
  listProjects,
} from "../services/projects.service";
import {
  createWorkspace,
  listWorkspaces,
} from "../services/projects.service";
import { requirePlatformAuth } from "../services/requestAuth";

export const workspaceRoutes = new Elysia({ prefix: "/v1/workspaces" })
  .get("/", async ({ headers }) => {
    const { account } = await requirePlatformAuth(headers);
    const workspaces = await listWorkspaces(account.id);
    return { workspaces };
  })
  .post(
    "/",
    async ({ headers, body, set }) => {
      const { account } = await requirePlatformAuth(headers);
      const workspace = await createWorkspace(account.id, body.name);
      set.status = 201;
      return { workspace };
    },
    { body: t.Object({ name: t.String() }) },
  )
  .get("/:workspaceId/projects", async ({ headers, params }) => {
    const { account } = await requirePlatformAuth(headers);
    const projects = await listProjects(account.id, params.workspaceId);
    return { projects };
  })
  .post(
    "/:workspaceId/projects",
    async ({ headers, params, body, set }) => {
      const { account } = await requirePlatformAuth(headers);
      const created = await createProject(account.id, params.workspaceId, body.name);
      set.status = 201;
      return created;
    },
    { body: t.Object({ name: t.String() }) },
  );

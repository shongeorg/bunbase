import { Elysia, t } from "elysia";
import { badRequest } from "../lib/errors";
import {
  createCollection,
  createDocument,
  deleteCollection,
  deleteDocument,
  getDocument,
  listCollections,
  listDocuments,
  updateDocument,
} from "../services/data.service";
import { assertProjectOwned } from "../services/projects.service";
import {
  authenticateProjectRequest,
  requirePlatformAuth,
} from "../services/requestAuth";

export const collectionRoutes = new Elysia({ prefix: "/v1/projects/:projectId/collections" })
  .get("/", async ({ headers, params }) => {
    const { account } = await requirePlatformAuth(headers);
    await assertProjectOwned(account.id, params.projectId);
    const collections = await listCollections(params.projectId);
    return { collections };
  })
  .post(
    "/",
    async ({ headers, params, body, set }) => {
      const { account } = await requirePlatformAuth(headers);
      await assertProjectOwned(account.id, params.projectId);
      const collection = await createCollection(params.projectId, body.name);
      set.status = 201;
      return { collection };
    },
    { body: t.Object({ name: t.String() }) },
  )
  .delete("/:collection", async ({ headers, params, set }) => {
    const { account } = await requirePlatformAuth(headers);
    await assertProjectOwned(account.id, params.projectId);
    await deleteCollection(params.projectId, params.collection);
    set.status = 204;
    return null;
  });

export const documentRoutes = new Elysia({
  prefix: "/v1/projects/:projectId/collections/:collection/documents",
})
  .get(
    "/",
    async ({ headers, params, query, request }) => {
      const access = await authenticateProjectRequest(params.projectId, headers);
      let where: Record<string, unknown> | undefined;
      if (query.where) {
        try {
          const parsed = JSON.parse(query.where);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw new Error();
          }
          where = parsed as Record<string, unknown>;
        } catch {
          throw badRequest("'where' must be a JSON object of equality filters", "INVALID_WHERE");
        }
      }
      const result = await listDocuments(
        params.projectId,
        params.collection,
        {
          limit: query.limit ? Number(query.limit) : undefined,
          cursor: query.cursor || undefined,
          order: query.order === "asc" ? "asc" : query.order === "desc" ? "desc" : undefined,
          where,
        },
        access.auth,
        access.bypassRules,
      );
      void request;
      return result;
    },
    {
      query: t.Object({
        limit: t.Optional(t.String()),
        cursor: t.Optional(t.String()),
        order: t.Optional(t.String()),
        where: t.Optional(t.String()),
      }),
    },
  )
  .post(
    "/",
    async ({ headers, params, body, set }) => {
      const access = await authenticateProjectRequest(params.projectId, headers);
      const document = await createDocument(
        params.projectId,
        params.collection,
        { id: body.id, data: body.data },
        access.auth,
        access.bypassRules,
      );
      set.status = 201;
      return { document };
    },
    {
      body: t.Object({
        id: t.Optional(t.String()),
        data: t.Any(),
      }),
    },
  )
  .get("/:docId", async ({ headers, params }) => {
    const access = await authenticateProjectRequest(params.projectId, headers);
    const document = await getDocument(
      params.projectId,
      params.collection,
      params.docId,
      access.auth,
      access.bypassRules,
    );
    return { document };
  })
  .patch(
    "/:docId",
    async ({ headers, params, body }) => {
      const access = await authenticateProjectRequest(params.projectId, headers);
      const document = await updateDocument(
        params.projectId,
        params.collection,
        params.docId,
        { data: body.data, merge: body.merge },
        access.auth,
        "PATCH",
        access.bypassRules,
      );
      return { document };
    },
    {
      body: t.Object({
        data: t.Any(),
        merge: t.Optional(t.Boolean()),
      }),
    },
  )
  .put(
    "/:docId",
    async ({ headers, params, body }) => {
      const access = await authenticateProjectRequest(params.projectId, headers);
      const document = await updateDocument(
        params.projectId,
        params.collection,
        params.docId,
        { data: body.data, merge: false },
        access.auth,
        "PUT",
        access.bypassRules,
      );
      return { document };
    },
    { body: t.Object({ data: t.Any() }) },
  )
  .delete("/:docId", async ({ headers, params, set }) => {
    const access = await authenticateProjectRequest(params.projectId, headers);
    await deleteDocument(
      params.projectId,
      params.collection,
      params.docId,
      access.auth,
      access.bypassRules,
    );
    set.status = 204;
    return null;
  });

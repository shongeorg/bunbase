import { Elysia, t } from "elysia";
import { AppError, badRequest, unauthorized } from "../lib/errors";
import { verifyJwt } from "../lib/crypto";
import type { RuleAuthContext } from "../lib/rules";
import {
  authorizeSubscription,
  deleteRealtimeNode,
  getRealtimeNode,
  normalizeRealtimePath,
  setRealtimeNode,
} from "../services/data.service";
import { assertProjectOwned } from "../services/projects.service";
import {
  authenticateProjectRequest,
  requireProjectApiKey,
} from "../services/requestAuth";
import { realtimeHub } from "../services/realtime.service";

function wildcardPath(params: Record<string, string | undefined>): string {
  const wildcard = params["*"] ?? "";
  return `/${wildcard.replace(/^\/+/, "")}`;
}

function sendJson(ws: any, message: Record<string, unknown>): void {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // socket closed
  }
}

function sendError(ws: any, error: unknown, requestId?: unknown): void {
  const appError = error instanceof AppError ? error : null;
  sendJson(ws, {
    type: "error",
    requestId: requestId ?? null,
    error: {
      code: appError?.code ?? "INTERNAL_ERROR",
      message: error instanceof Error ? error.message : "Unexpected error",
      ...(appError?.details !== undefined ? { details: appError.details } : {}),
    },
  });
}

export const realtimeRoutes = new Elysia({
  prefix: "/v1/projects/:projectId/realtime",
})
  .get("/path/*", async ({ headers, params }) => {
    const projectId = params.projectId;
    const access = await authenticateProjectRequest(projectId, headers);
    const node = await getRealtimeNode(
      projectId,
      wildcardPath(params),
      access.auth,
      access.bypassRules,
    );
    return { node };
  })
  .put(
    "/path/*",
    async ({ headers, params, body }) => {
      const projectId = params.projectId;
      const access = await authenticateProjectRequest(projectId, headers);
      const node = await setRealtimeNode(
        projectId,
        wildcardPath(params),
        body.value,
        access.auth,
        { method: "PUT" },
        access.bypassRules,
      );
      return { node };
    },
    { body: t.Object({ value: t.Any() }) },
  )
  .patch(
    "/path/*",
    async ({ headers, params, body }) => {
      const projectId = params.projectId;
      const access = await authenticateProjectRequest(projectId, headers);
      const node = await setRealtimeNode(
        projectId,
        wildcardPath(params),
        body.value,
        access.auth,
        { method: "PATCH", merge: true },
        access.bypassRules,
      );
      return { node };
    },
    { body: t.Object({ value: t.Any() }) },
  )
  .delete("/path/*", async ({ headers, params, set }) => {
    const projectId = params.projectId;
    const access = await authenticateProjectRequest(projectId, headers);
    await deleteRealtimeNode(projectId, wildcardPath(params), access.auth, access.bypassRules);
    set.status = 204;
    return null;
  });

interface WsSession {
  projectId: string;
  hubClientId: string;
  auth: RuleAuthContext | null;
  bypassRules: boolean;
}

export const realtimeWsRoutes = new Elysia().ws(
  "/v1/projects/:projectId/realtime/ws",
  {
    async open(ws: any) {
      try {
        const data = ws.data ?? {};
        const projectId = String(data.params?.projectId ?? "");
        const query: Record<string, unknown> = data.query ?? {};
        const apiKey =
          typeof query.apiKey === "string"
            ? query.apiKey
            : typeof query.api_key === "string"
              ? query.api_key
              : undefined;
        if (!apiKey) {
          throw unauthorized("Missing apiKey query parameter", "MISSING_API_KEY");
        }

        const resolved = await requireProjectApiKey(projectId, {}, apiKey, {
          skipRateLimit: true,
        });
        let auth: RuleAuthContext | null = null;
        let bypassRules = resolved.keyType === "secret";

        if (typeof query.token === "string" && query.token.length > 0) {
          const claims = await verifyJwt(query.token);
          if (claims.typ === "project_user") {
            if (claims.aud !== projectId) {
              throw unauthorized("Token is not valid for this project", "INVALID_PROJECT_TOKEN");
            }
            auth = {
              uid: String(claims.sub),
              email: typeof claims.email === "string" ? claims.email : undefined,
              token: claims,
            };
          } else if (claims.typ === "platform") {
            await assertProjectOwned(String(claims.sub), projectId);
            bypassRules = true;
          } else {
            throw unauthorized("Unsupported token type", "INVALID_TOKEN_TYPE");
          }
        }

        const hubClient = await realtimeHub.register(projectId, (payload) => {
          try {
            ws.send(payload);
          } catch {
            // socket closed
          }
        });

        const session: WsSession = {
          projectId,
          hubClientId: hubClient.id,
          auth,
          bypassRules,
        };
        ws.data.__bb = session;
        sendJson(ws, { type: "ready", projectId });
      } catch (error) {
        sendError(ws, error);
        try {
          ws.close();
        } catch {
          // already closed
        }
      }
    },

    async message(ws: any, raw: unknown) {
      const session: WsSession | undefined = ws.data?.__bb;
      if (!session) return;

      let message: Record<string, any>;
      try {
        if (typeof raw === "string") {
          message = JSON.parse(raw);
        } else if (raw instanceof Uint8Array || Buffer.isBuffer(raw)) {
          message = JSON.parse(new TextDecoder().decode(raw as Uint8Array));
        } else if (raw && typeof raw === "object") {
          // Elysia may hand over an already-parsed JSON value.
          message = raw as Record<string, any>;
        } else {
          throw new Error("Unsupported message payload");
        }
      } catch {
        sendError(ws, badRequest("Invalid JSON message", "INVALID_JSON"));
        return;
      }
      if (typeof message !== "object" || message === null) {
        sendError(ws, badRequest("Message must be a JSON object", "INVALID_MESSAGE"));
        return;
      }

      const requestId = message.requestId;

      try {
        switch (message.type) {
          case "ping":
            sendJson(ws, { type: "pong", requestId: requestId ?? null, ts: Date.now() });
            return;

          case "subscribe": {
            const target: { collection?: string; path?: string } = {};
            if (typeof message.collection === "string") target.collection = message.collection;
            if (typeof message.path === "string") target.path = message.path;
            if (!target.collection && !target.path) {
              throw badRequest("subscribe requires 'collection' or 'path'", "INVALID_SUBSCRIPTION");
            }

            const { snapshot } = await authorizeSubscription(
              session.projectId,
              target,
              session.auth,
              session.bypassRules,
            );
            const subscription = target.collection
              ? `collection:${target.collection}`
              : `path:${normalizeRealtimePath(target.path!)}`;

            realtimeHub.subscribe(session.hubClientId, subscription);
            sendJson(ws, {
              type: "subscribed",
              requestId: requestId ?? null,
              subscription,
              ...(snapshot ? { snapshot } : {}),
            });
            return;
          }

          case "unsubscribe": {
            let subscription: string | undefined;
            if (typeof message.collection === "string") {
              subscription = `collection:${message.collection}`;
            } else if (typeof message.path === "string") {
              subscription = `path:${normalizeRealtimePath(message.path)}`;
            }
            if (subscription) realtimeHub.unsubscribe(session.hubClientId, subscription);
            sendJson(ws, {
              type: "unsubscribed",
              requestId: requestId ?? null,
              subscription: subscription ?? null,
            });
            return;
          }

          case "get": {
            if (typeof message.path !== "string") {
              throw badRequest("Missing 'path'", "INVALID_PATH");
            }
            const node = await getRealtimeNode(
              session.projectId,
              message.path,
              session.auth,
              session.bypassRules,
            );
            sendJson(ws, { type: "ack", requestId: requestId ?? null, operation: "get", node });
            return;
          }

          case "set":
          case "update": {
            if (typeof message.path !== "string") {
              throw badRequest("Missing 'path'", "INVALID_PATH");
            }
            const node = await setRealtimeNode(
              session.projectId,
              message.path,
              message.value,
              session.auth,
              message.type === "update"
                ? { method: "PATCH", merge: true }
                : { method: "PUT" },
              session.bypassRules,
            );
            sendJson(ws, {
              type: "ack",
              requestId: requestId ?? null,
              operation: message.type,
              node,
            });
            return;
          }

          case "delete": {
            if (typeof message.path !== "string") {
              throw badRequest("Missing 'path'", "INVALID_PATH");
            }
            await deleteRealtimeNode(
              session.projectId,
              message.path,
              session.auth,
              session.bypassRules,
            );
            sendJson(ws, {
              type: "ack",
              requestId: requestId ?? null,
              operation: "delete",
              node: { path: normalizeRealtimePath(message.path), value: null, exists: false },
            });
            return;
          }

          default:
            throw badRequest(
              `Unknown message type '${String(message.type)}'`,
              "UNKNOWN_MESSAGE",
            );
        }
      } catch (error) {
        sendError(ws, error, requestId);
      }
    },

    close(ws: any) {
      const session: WsSession | undefined = ws.data?.__bb;
      if (session) realtimeHub.unregister(session.hubClientId);
    },
  },
);

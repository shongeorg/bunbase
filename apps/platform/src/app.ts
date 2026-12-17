import { Elysia } from "elysia";
import { AppError } from "./lib/errors";
import { recordRequestMetric } from "./services/analytics.service";
import { analyticsRoutes } from "./routes/analytics.routes";
import { authRoutes } from "./routes/auth.routes";
import { collectionRoutes, documentRoutes } from "./routes/data.routes";
import { healthRoutes } from "./routes/health.routes";
import { projectAuthRoutes } from "./routes/projectAuth.routes";
import { projectRoutes } from "./routes/projects.routes";
import { realtimeRoutes, realtimeWsRoutes } from "./routes/realtime.routes";
import { workspaceRoutes } from "./routes/workspaces.routes";

const requestStartedAt = new WeakMap<Request, number>();

function normalizeRoute(pathname: string): string {
  return pathname
    .replace(/^\/v1\/projects\/[^/]+/, "/v1/projects/:projectId")
    .replace(/\/realtime\/path\/.+$/, "/realtime/path/*")
    .replace(/\/collections\/[^/]+$/, "/collections/:collection")
    .replace(/\/documents\/[^/]+$/, "/documents/:docId")
    .replace(/\/api-keys\/[^/]+$/, "/api-keys/:keyId");
}

export function createApp() {
  return new Elysia()
    .onRequest(({ request }) => {
      requestStartedAt.set(request, performance.now());
    })
    .onAfterResponse(({ request, set }) => {
      try {
        const url = new URL(request.url);
        const match = /^\/v1\/projects\/([^/]+)\//.exec(url.pathname);
        if (!match) return;
        // WebSocket upgrades are not ordinary request/response cycles.
        if (url.pathname.endsWith("/realtime/ws")) return;
        const projectId = decodeURIComponent(match[1]!);
        const startedAt = requestStartedAt.get(request);
        const rawStatus = (set as { status?: unknown }).status;
        const statusCode = typeof rawStatus === "number" ? rawStatus : 200;
        recordRequestMetric({
          projectId,
          method: request.method.toUpperCase(),
          path: url.pathname,
          route: normalizeRoute(url.pathname),
          statusCode,
          durationMs: Math.max(0, Math.round(performance.now() - (startedAt ?? performance.now()))),
        });
      } catch {
        // Never interfere with the response path.
      }
    })
    .onError(({ code, error, set }) => {
      if (error instanceof AppError) {
        set.status = error.status;
        return {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details !== undefined ? { details: error.details } : {}),
          },
        };
      }
      if (code === "VALIDATION") {
        set.status = 422;
        return {
          error: {
            code: "VALIDATION_ERROR",
            message: error.message || "Request validation failed",
          },
        };
      }
      if (code === "NOT_FOUND") {
        set.status = 404;
        return {
          error: { code: "NOT_FOUND", message: "Route not found" },
        };
      }
      console.error("[error] unhandled:", error);
      set.status = 500;
      return {
        error: { code: "INTERNAL_ERROR", message: "Internal server error" },
      };
    })
    .use(healthRoutes)
    .use(authRoutes)
    .use(workspaceRoutes)
    .use(projectRoutes)
    .use(collectionRoutes)
    .use(documentRoutes)
    .use(projectAuthRoutes)
    .use(analyticsRoutes)
    .use(realtimeRoutes)
    .use(realtimeWsRoutes);
}

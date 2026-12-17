import { Elysia } from "elysia";
import { AppError } from "./lib/errors";
import { authRoutes } from "./routes/auth.routes";
import { collectionRoutes, documentRoutes } from "./routes/data.routes";
import { healthRoutes } from "./routes/health.routes";
import { projectAuthRoutes } from "./routes/projectAuth.routes";
import { projectRoutes } from "./routes/projects.routes";
import { realtimeRoutes, realtimeWsRoutes } from "./routes/realtime.routes";
import { workspaceRoutes } from "./routes/workspaces.routes";

export function createApp() {
  return new Elysia()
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
    .use(realtimeRoutes)
    .use(realtimeWsRoutes);
}

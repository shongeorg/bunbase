import { Elysia } from "elysia";
import { pingDatabase } from "../db/client";
import { pingRedis } from "../infra/redis";
import { pingKafka } from "../infra/kafka";

export const healthRoutes = new Elysia()
  .get("/", () => ({
    name: "BunBase",
    version: "0.1.0",
    docs: "/health",
  }))
  .get("/health", async ({ set }) => {
    const [postgres, redis, kafka] = await Promise.all([
      pingDatabase(),
      pingRedis(),
      pingKafka(),
    ]);
    const healthy = postgres && redis && kafka;
    set.status = healthy ? 200 : 503;
    return {
      status: healthy ? "ok" : "degraded",
      services: { postgres, redis, kafka },
      timestamp: new Date().toISOString(),
    };
  });

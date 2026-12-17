import { createApp } from "./app";
import { config } from "./config";
import { closeDatabases } from "./db/client";
import { closeRedis, redis } from "./infra/redis";
import { ensureKafkaTopic, pingKafka } from "./infra/kafka";
import { flushRequestMetrics } from "./services/analytics.service";
import { startOutboxRelay, type RelayHandle } from "./services/outbox.service";
import {
  startRealtimeConsumer,
  stopRealtimeConsumer,
} from "./services/realtime.service";

async function main() {
  console.log(`[boot] starting BunBase platform (${config.nodeEnv}) on port ${config.port}`);

  // Connect Redis eagerly so misconfiguration is visible at boot.
  try {
    await redis.connect();
  } catch (error) {
    console.warn("[boot] Redis is not reachable yet; it will retry lazily:", error);
  }

  const kafkaOk = await pingKafka();
  if (!kafkaOk) {
    console.warn("[boot] Kafka is not reachable yet; outbox relay will retry in background");
  }

  let relay: RelayHandle | null = null;
  try {
    await ensureKafkaTopic();
    await startRealtimeConsumer();
  } catch (error) {
    console.warn(
      "[boot] Kafka consumer failed to start; realtime delivery will be unavailable until Kafka is up:",
      error instanceof Error ? error.message : error,
    );
  }

  relay = startOutboxRelay();

  const app = createApp();
  app.listen(config.port);

  console.log(`[boot] BunBase listening at http://localhost:${config.port}`);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] ${signal} received, closing...`);
    relay?.stop();
    await Promise.allSettled([stopRealtimeConsumer(), app.stop()]);
    await flushRequestMetrics().catch(() => {});
    closeRedis();
    await closeDatabases();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[boot] fatal error:", error);
  process.exit(1);
});

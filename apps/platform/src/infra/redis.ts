import { RedisClient } from "bun";
import { config } from "../config";

/**
 * Redis is accessed only through Bun's native RedisClient (no ioredis/node-redis).
 * - `redis`: regular commands (cache, rate limits, dedupe, publishing)
 * - `redisSub`: dedicated connection that enters pub/sub mode (Bun requires a
 *   separate client because a subscribed connection can only run a few commands)
 */
export const redis = new RedisClient(config.redisUrl);
export const redisSub = new RedisClient(config.redisUrl);

const realtimeChannel = (projectId: string) => `bb:realtime:${projectId}`;

export async function pingRedis(): Promise<boolean> {
  try {
    const pong = await redis.send("PING", []);
    return pong === "PONG";
  } catch {
    return false;
  }
}

export async function publishRealtime(
  projectId: string,
  message: object,
): Promise<void> {
  await redis.publish(realtimeChannel(projectId), JSON.stringify(message));
}

/** Subscribes the dedicated pub/sub client to one project's realtime channel. */
export async function subscribeRealtime(
  projectId: string,
  listener: (message: string) => void,
): Promise<void> {
  await redisSub.subscribe(realtimeChannel(projectId), (message) => listener(message));
}

export async function unsubscribeRealtime(projectId: string): Promise<void> {
  await redisSub.unsubscribe(realtimeChannel(projectId));
}

/**
 * Fixed-window rate limiter backed by Redis INCR + EXPIRE.
 * Returns whether the request is allowed and the remaining budget.
 */
export async function rateLimit(
  key: string,
  limit: number,
  windowSeconds = 60,
): Promise<{ allowed: boolean; count: number; remaining: number }> {
  const redisKey = `bb:ratelimit:${key}`;
  const count = Number(await redis.send("INCR", [redisKey]));
  if (count === 1) {
    await redis.send("EXPIRE", [redisKey, String(windowSeconds)]);
  }
  return { allowed: count <= limit, count, remaining: Math.max(0, limit - count) };
}

/** Returns true if this is the first time the key is seen within ttlSeconds. */
export async function seenRecently(key: string, ttlSeconds = 300): Promise<boolean> {
  const result = await redis.send("SET", [`bb:seen:${key}`, "1", "EX", String(ttlSeconds), "NX"]);
  return result === "OK";
}

export function closeRedis(): void {
  try {
    redis.close();
  } catch {
    // already closed
  }
  try {
    redisSub.close();
  } catch {
    // already closed
  }
}

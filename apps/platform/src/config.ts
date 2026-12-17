const env = process.env;

function num(name: string, fallback: number): number {
  const raw = env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export const config = {
  nodeEnv: env.NODE_ENV ?? "development",
  port: num("PORT", 3000),
  logLevel: env.LOG_LEVEL ?? "info",

  databaseUrl: env.DATABASE_URL ?? "postgres://bunbase:bunbase@localhost:5432/bunbase",
  appDatabaseUrl:
    env.APP_DATABASE_URL ?? "postgres://bunbase_app:bunbase_app@localhost:5432/bunbase",

  redisUrl: env.REDIS_URL ?? "redis://localhost:6379",

  kafkaBrokers: (env.KAFKA_BROKERS ?? "localhost:9092")
    .split(",")
    .map((broker) => broker.trim())
    .filter(Boolean),
  kafkaClientId: env.KAFKA_CLIENT_ID ?? "bunbase",
  kafkaTopic: env.KAFKA_TOPIC ?? "bunbase.events",
  kafkaConsumerGroup: env.KAFKA_CONSUMER_GROUP ?? "bunbase-realtime",

  jwtSecret: env.JWT_SECRET ?? "dev-secret-change-me-to-a-long-random-string",
  accessTokenTtlSeconds: num("ACCESS_TOKEN_TTL_SECONDS", 900),
  refreshTokenTtlSeconds: num("REFRESH_TOKEN_TTL_SECONDS", 60 * 60 * 24 * 30),

  seedAdminEmail: env.SEED_ADMIN_EMAIL ?? "admin@bunbase.local",
  seedAdminPassword: env.SEED_ADMIN_PASSWORD ?? "admin!123456",

  rateLimitMax: num("RATE_LIMIT_MAX", 600),

  isProduction: (env.NODE_ENV ?? "development") === "production",
} as const;

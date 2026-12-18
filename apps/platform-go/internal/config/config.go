package config

import (
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Env      string
	Port     int
	GRPCPort int
	LogLevel string

	DatabaseURL    string
	AppDatabaseURL string

	DragonflyURL string
	NatsURL      string
	NatsStream   string
	NatsPrefix   string

	ClickHouseAddr     string
	ClickHouseDatabase string
	ClickHouseUser     string
	ClickHousePassword string

	TemporalEnabled   bool
	TemporalHost      string
	TemporalNamespace string
	TemporalTaskQueue string
	InstanceID        string

	OTLPEndpoint string

	JWTSecret              string
	AccessTokenTTLSeconds  int
	RefreshTokenTTLSeconds int
	SeedAdminEmail         string
	SeedAdminPassword      string
	RateLimitMax           int
}

func env(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return fallback
}

func envInt(name string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return n
}

func envBool(name string, fallback bool) bool {
	raw := strings.ToLower(strings.TrimSpace(os.Getenv(name)))
	if raw == "" {
		return fallback
	}
	return raw == "1" || raw == "true" || raw == "yes" || raw == "on"
}

func Load() Config {
	dragonfly := env("DRAGONFLY_URL", "")
	if dragonfly == "" {
		dragonfly = env("REDIS_URL", "redis://localhost:6380")
	}
	port := envInt("PORT", 3100)
	if p := envInt("GO_PORT", 0); p > 0 {
		port = p
	}
	instance := env("INSTANCE_ID", "")
	if instance == "" {
		host, _ := os.Hostname()
		if host == "" {
			host = "instance"
		}
		instance = host + "-" + strconv.Itoa(os.Getpid()) + "-" + strconv.FormatInt(time.Now().UnixMilli(), 36)
	}
	return Config{
		Env:      env("NODE_ENV", "development"),
		Port:     port,
		GRPCPort: envInt("GRPC_PORT", 50051),
		LogLevel: env("LOG_LEVEL", "info"),

		DatabaseURL:    env("DATABASE_URL", "postgres://bunbase:bunbase@localhost:5432/bunbase"),
		AppDatabaseURL: env("APP_DATABASE_URL", "postgres://bunbase_app:bunbase_app@localhost:5432/bunbase"),

		DragonflyURL: dragonfly,
		NatsURL:      env("NATS_URL", "nats://localhost:4222"),
		NatsStream:   env("NATS_STREAM", "BUNBASE_EVENTS"),
		NatsPrefix:   env("NATS_SUBJECT_PREFIX", "bunbase.events"),

		ClickHouseAddr:     env("CLICKHOUSE_ADDR", "localhost:19000"),
		ClickHouseDatabase: env("CLICKHOUSE_DATABASE", "bunbase_analytics"),
		ClickHouseUser:     env("CLICKHOUSE_USER", "bunbase"),
		ClickHousePassword: env("CLICKHOUSE_PASSWORD", "bunbase"),

		TemporalEnabled:   envBool("TEMPORAL_ENABLED", true),
		TemporalHost:      env("TEMPORAL_HOST", "localhost:7233"),
		TemporalNamespace: env("TEMPORAL_NAMESPACE", "default"),
		TemporalTaskQueue: env("TEMPORAL_TASK_QUEUE", "bunbase-workflows"),
		InstanceID:        instance,

		OTLPEndpoint: env("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4317"),

		JWTSecret:              env("JWT_SECRET", "dev-secret-change-me-to-a-long-random-string"),
		AccessTokenTTLSeconds:  envInt("ACCESS_TOKEN_TTL_SECONDS", 900),
		RefreshTokenTTLSeconds: envInt("REFRESH_TOKEN_TTL_SECONDS", 60*60*24*30),
		SeedAdminEmail:         env("SEED_ADMIN_EMAIL", "admin@bunbase.local"),
		SeedAdminPassword:      env("SEED_ADMIN_PASSWORD", "admin!123456"),
		RateLimitMax:           envInt("RATE_LIMIT_MAX", 600),
	}
}

func (c Config) IsProduction() bool { return c.Env == "production" }

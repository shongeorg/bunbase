# Analytics (owner-only)

`client.analytics.overview(projectId, { window?, signal? })` returns aggregated request/realtime
metrics for a project you own.

```ts
const overview = await client.analytics.overview(projectId, { window: "15m" });
```

- Endpoint: `GET /v1/projects/:projectId/analytics/overview?window=15m` (platform owner JWT).
- Windows: `"15m"`, `"1h"`, `"24h"`, `"7d"` (default `15m` / server default).
- Response (`AnalyticsOverview`):

```ts
{
  window: "15m" | "1h" | "24h" | "7d",
  windowMs: number,
  requests: number,
  errors: number,
  errorRate: number,        // 0..1
  avgLatencyMs: number,
  p95LatencyMs: number,
  activeConnections: number,    // live WebSocket connections for this project right now
  activeSubscriptions: number,  // live WS subscriptions for this project right now
  series: { timestamp, requests, errors, avgLatencyMs }[],   // one point per bucket (e.g. 15 for "15m")
  endpoints: { method, path, requests, errors, avgLatencyMs }[],
  statusCodes: { status, count }[],
  recentErrors: { method, path, status, durationMs, createdAt }[]
}
```

## Where the data lives

- **Go backend**: request metrics are written to **ClickHouse** (`bunbase_analytics.request_metrics`)
  and queried with a PostgreSQL fallback; live connection/subscription counts come from Dragonfly.
  Dashboards: Prometheus `:9090`, Grafana `:3001` (provisioned `bunbase-go.json`), `/metrics` on the
  Go server.
- **Legacy Bun backend**: aggregated in PostgreSQL (`analytics` tables) and cached in Redis.
- Regardless of backend, only the REST contract above matters to apps.

## Notes

- `activeConnections` / `activeSubscriptions` reflect current live WebSocket state, not historical
  totals.
- `series` length matches the window granularity (e.g. 15 points for `15m`).
- Errors are 4xx/5xx API responses; analytics itself is not counted as user traffic.
- Use `signal` to cancel requests in React/Astro components on unmount.

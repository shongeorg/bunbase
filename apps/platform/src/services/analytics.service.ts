import { appSql } from "../db/client";
import { badRequest } from "../lib/errors";
import { realtimeHub } from "./realtime.service";

// ---------------------------------------------------------------------------
// Request metric buffering
// ---------------------------------------------------------------------------

export interface RequestMetricInput {
  projectId: string;
  method: string;
  path: string;
  route: string;
  statusCode: number;
  durationMs: number;
  createdAt?: Date;
}

interface PendingMetric extends RequestMetricInput {
  createdAt: Date;
}

const MAX_BUFFER = 1000;
const FLUSH_INTERVAL_MS = 750;
let pending: PendingMetric[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;

async function flushMetrics(): Promise<void> {
  if (flushing || pending.length === 0) return;
  flushing = true;
  const batch = pending.splice(0, 200);
  let dropped = 0;
  for (const metric of batch) {
    try {
      // Insert row-by-row: a metric for a project deleted milliseconds earlier
      // must not roll back valid metrics for other projects.
      await appSql`
        insert into platform.request_metrics
          (project_id, method, path, route, status_code, duration_ms, created_at)
        values (
          ${metric.projectId}, ${metric.method}, ${metric.path}, ${metric.route},
          ${metric.statusCode}, ${metric.durationMs}, ${metric.createdAt.toISOString()}
        )
      `;
    } catch {
      dropped++;
    }
  }
  // Analytics are best-effort; never let a metrics failure break API traffic.
  if (dropped > 0) {
    console.warn(`[analytics] dropped ${dropped} metric(s) (project deleted or database unavailable)`);
  }
  flushing = false;
  if (pending.length > 0) scheduleFlush();
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushMetrics().then(() => {
      if (pending.length > 0) scheduleFlush();
    });
  }, FLUSH_INTERVAL_MS);
  // Do not keep the process alive just for metrics.
  flushTimer.unref?.();
}

export function recordRequestMetric(input: RequestMetricInput): void {
  if (pending.length >= MAX_BUFFER) {
    // Drop oldest under extreme load rather than growing without bound.
    pending.splice(0, pending.length - MAX_BUFFER + 1);
  }
  pending.push({ ...input, createdAt: input.createdAt ?? new Date() });
  scheduleFlush();
}

export async function flushRequestMetrics(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  while (pending.length > 0 && !flushing) {
    const remaining = pending.length;
    await flushMetrics();
    if (pending.length >= remaining) break;
  }
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export type AnalyticsWindow = "15m" | "1h" | "24h" | "7d";

const WINDOW_CONFIG: Record<AnalyticsWindow, { ms: number; stepMs: number; queryUnit: "minute" | "hour" }> = {
  "15m": { ms: 15 * 60_000, stepMs: 60_000, queryUnit: "minute" },
  "1h": { ms: 60 * 60_000, stepMs: 5 * 60_000, queryUnit: "minute" },
  "24h": { ms: 24 * 60 * 60_000, stepMs: 60 * 60_000, queryUnit: "hour" },
  "7d": { ms: 7 * 24 * 60 * 60_000, stepMs: 6 * 60 * 60_000, queryUnit: "hour" },
};

export function parseAnalyticsWindow(value: unknown): AnalyticsWindow {
  if (value === undefined || value === null || value === "") return "1h";
  if (value === "15m" || value === "1h" || value === "24h" || value === "7d") return value;
  throw badRequest("window must be one of: 15m, 1h, 24h, 7d", "INVALID_WINDOW");
}

export interface AnalyticsSeriesPoint {
  timestamp: string;
  requests: number;
  errors: number;
  avgLatencyMs: number;
}

export interface AnalyticsEndpointRow {
  method: string;
  path: string;
  requests: number;
  errors: number;
  avgLatencyMs: number;
}

export interface AnalyticsOverview {
  window: AnalyticsWindow;
  windowMs: number;
  requests: number;
  errors: number;
  errorRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  activeConnections: number;
  activeSubscriptions: number;
  series: AnalyticsSeriesPoint[];
  endpoints: AnalyticsEndpointRow[];
  statusCodes: { status: number; count: number }[];
  recentErrors: {
    method: string;
    path: string;
    status: number;
    durationMs: number;
    createdAt: string;
  }[];
}

function round(value: unknown, digits = 2): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** digits;
  return Math.round(num * factor) / factor;
}

export async function getAnalyticsOverview(
  projectId: string,
  window: AnalyticsWindow = "1h",
): Promise<AnalyticsOverview> {
  const cfg = WINDOW_CONFIG[window];
  const now = Date.now();
  const end = new Date(Math.ceil(now / cfg.stepMs) * cfg.stepMs);
  const start = new Date(end.getTime() - cfg.ms);
  const startIso = start.toISOString();
  const queryUnit = cfg.queryUnit;

  const [totalsRows, seriesRows, endpointRows, statusRows, errorRows] = await Promise.all([
    appSql`
      select
        count(*)::int as requests,
        count(*) filter (where status_code >= 400)::int as errors,
        coalesce(avg(duration_ms), 0)::float as avg_latency_ms,
        coalesce(percentile_cont(0.95) within group (order by duration_ms), 0)::float as p95_latency_ms
      from platform.request_metrics
      where project_id = ${projectId} and created_at >= ${startIso}
    `,
    appSql`
      select
        date_trunc(${queryUnit}, created_at) as bucket,
        count(*)::int as requests,
        count(*) filter (where status_code >= 400)::int as errors,
        coalesce(sum(duration_ms), 0)::bigint as total_latency_ms
      from platform.request_metrics
      where project_id = ${projectId} and created_at >= ${startIso}
      group by 1
      order by 1 asc
    `,
    appSql`
      select
        method,
        route as path,
        count(*)::int as requests,
        count(*) filter (where status_code >= 400)::int as errors,
        coalesce(avg(duration_ms), 0)::float as avg_latency_ms
      from platform.request_metrics
      where project_id = ${projectId} and created_at >= ${startIso}
      group by method, route
      order by requests desc, method asc, route asc
      limit 10
    `,
    appSql`
      select status_code, count(*)::int as count
      from platform.request_metrics
      where project_id = ${projectId} and created_at >= ${startIso}
      group by status_code
      order by count desc, status_code asc
    `,
    appSql`
      select method, path, status_code, duration_ms, created_at
      from platform.request_metrics
      where project_id = ${projectId} and created_at >= ${startIso} and status_code >= 400
      order by created_at desc
      limit 8
    `,
  ]);

  const totals = (totalsRows[0] ?? {}) as Record<string, any>;
  const requests = Number(totals.requests ?? 0);
  const errors = Number(totals.errors ?? 0);

  const steps = Math.max(1, Math.round(cfg.ms / cfg.stepMs));
  const series: AnalyticsSeriesPoint[] = Array.from({ length: steps }, (_, index) => ({
    timestamp: new Date(start.getTime() + index * cfg.stepMs).toISOString(),
    requests: 0,
    errors: 0,
    avgLatencyMs: 0,
  }));
  const totalsByBucket = new Array<number>(steps).fill(0);
  for (const row of seriesRows as Record<string, any>[]) {
    const bucketTime = new Date(row.bucket).getTime();
    if (!Number.isFinite(bucketTime)) continue;
    const index = Math.floor((bucketTime - start.getTime()) / cfg.stepMs);
    if (index < 0 || index >= steps) continue;
    series[index]!.requests += Number(row.requests ?? 0);
    series[index]!.errors += Number(row.errors ?? 0);
    totalsByBucket[index] = (totalsByBucket[index] ?? 0) + Number(row.total_latency_ms ?? 0);
  }
  for (let i = 0; i < steps; i++) {
    const point = series[i]!;
    point.avgLatencyMs = point.requests > 0 ? round((totalsByBucket[i] ?? 0) / point.requests) : 0;
  }

  const realtime = realtimeHub.getProjectStats(projectId);

  return {
    window,
    windowMs: cfg.ms,
    requests,
    errors,
    errorRate: requests > 0 ? round(errors / requests, 4) : 0,
    avgLatencyMs: round(totals.avg_latency_ms ?? 0),
    p95LatencyMs: round(totals.p95_latency_ms ?? 0),
    activeConnections: realtime.connections,
    activeSubscriptions: realtime.subscriptions,
    series,
    endpoints: (endpointRows as Record<string, any>[]).map((row) => ({
      method: String(row.method),
      path: String(row.path),
      requests: Number(row.requests ?? 0),
      errors: Number(row.errors ?? 0),
      avgLatencyMs: round(row.avg_latency_ms ?? 0),
    })),
    statusCodes: (statusRows as Record<string, any>[]).map((row) => ({
      status: Number(row.status_code),
      count: Number(row.count ?? 0),
    })),
    recentErrors: (errorRows as Record<string, any>[]).map((row) => ({
      method: String(row.method),
      path: String(row.path),
      status: Number(row.status_code),
      durationMs: Number(row.duration_ms ?? 0),
      createdAt: new Date(row.created_at).toISOString(),
    })),
  };
}

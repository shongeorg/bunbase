import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProject } from "../features/projects/project.context";
import { sdk } from "../services/sdk";
import { describeError } from "../lib/errors";
import {
  formatDuration,
  formatNumber,
  formatPercentage,
  formatRelativeTime,
  formatTime,
} from "../lib/format";
import { ActivityChart } from "../features/analytics/ActivityChart";
import { PageHeader } from "../components/ui/PageHeader";
import { StatCard } from "../components/ui/StatCard";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { LoadingState, Spinner } from "../components/ui/Spinner";

const WINDOWS = [
  { value: "15m", label: "15 minutes" },
  { value: "1h", label: "1 hour" },
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
];

const WINDOW_DESCRIPTION = {
  "15m": "15 buckets · 1 minute each",
  "1h": "15 buckets · 4 minutes each",
  "24h": "15 buckets · 96 minutes each",
  "7d": "15 buckets · 11.2 hours each",
};

function statusTone(status) {
  if (status >= 500) return "danger";
  if (status >= 400) return "warning";
  if (status >= 300) return "blue";
  return "success";
}

export function UsagePage() {
  const { projectId } = useProject();
  const [windowKey, setWindowKey] = useState("15m");
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [state, setState] = useState({ loading: true, refreshing: false, data: null, error: "", updatedAt: null });
  const seqRef = useRef(0);

  const loadAnalytics = useCallback(
    async ({ silent = false } = {}) => {
      const seq = ++seqRef.current;
      setState((prev) => ({
        ...prev,
        loading: !silent && !prev.data,
        refreshing: silent || Boolean(prev.data),
        error: silent ? prev.error : "",
      }));
      try {
        const data = await sdk.analytics.overview(projectId, { window: windowKey });
        if (seq !== seqRef.current) return;
        setState({ loading: false, refreshing: false, data, error: "", updatedAt: new Date().toISOString() });
      } catch (err) {
        if (seq !== seqRef.current) return;
        setState((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          error: describeError(err, "Could not load analytics."),
        }));
      }
    },
    [projectId, windowKey],
  );

  useEffect(() => {
    setState({ loading: true, refreshing: false, data: null, error: "", updatedAt: null });
    void loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const timer = setInterval(() => {
      void loadAnalytics({ silent: true });
    }, 5000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadAnalytics]);

  const data = state.data;
  const statusRows = useMemo(() => {
    if (!data?.statusCodes?.length) return [];
    const total = data.statusCodes.reduce((sum, item) => sum + Number(item.count), 0) || 1;
    return [...data.statusCodes]
      .sort((a, b) => Number(b.count) - Number(a.count))
      .map((item) => ({ ...item, share: Number(item.count) / total }));
  }, [data]);

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Usage"
        title="Analytics & API usage"
        description="Request volume, errors, latency, live WebSocket connections and endpoint hotspots recorded by the BunBase platform metrics pipeline."
        actions={
          <>
            <label className="toggle">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(event) => setAutoRefresh(event.target.checked)}
              />
              <span className="toggle__track" aria-hidden="true" />
              <span className="toggle__label">Auto-refresh 5s</span>
            </label>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => loadAnalytics({ silent: Boolean(data) })}
              disabled={state.loading || state.refreshing}
            >
              {state.refreshing ? <Spinner size={15} /> : <Icon name="refresh" size={15} />}
              Refresh
            </button>
          </>
        }
      >
        <div className="page-header__meta">
          <Badge tone="accent" dot>
            live metrics
          </Badge>
          {state.updatedAt ? (
            <span className="muted small">Updated {formatTime(state.updatedAt)}</span>
          ) : null}
        </div>
      </PageHeader>

      <div className="filter-bar filter-bar--panel card">
        <div className="field">
          <span className="field-label">Time window</span>
          <div className="segmented" role="group" aria-label="Analytics window">
            {WINDOWS.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`segmented__btn ${windowKey === item.value ? "is-active" : ""}`.trim()}
                onClick={() => setWindowKey(item.value)}
                aria-pressed={windowKey === item.value}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <p className="muted small filter-bar__note">
          Window {windowKey} · {WINDOW_DESCRIPTION[windowKey]} · metrics are buffered in memory and flushed about every 750 ms.
        </p>
      </div>

      {state.error ? (
        <Alert variant="danger" title="Analytics request failed">
          {state.error}
          <button
            type="button"
            className="btn btn--ghost btn--xs alert__inline-action"
            onClick={() => loadAnalytics({ silent: Boolean(data) })}
          >
            Retry
          </button>
        </Alert>
      ) : null}

      {state.loading && !data ? (
        <div className="card card--padded">
          <LoadingState label="Loading analytics…" />
        </div>
      ) : null}

      {data ? (
        <>
          <section className="stat-grid stat-grid--3" aria-label="Usage summary">
            <StatCard
              label={`Requests · ${windowKey}`}
              value={formatNumber(data.requests)}
              hint={`${formatNumber(data.errors)} errors · ${formatPercentage(data.errorRate)} error rate`}
              icon="activity"
              tone="accent"
              testId="usage-requests"
            />
            <StatCard
              label="Average latency"
              value={formatDuration(data.avgLatencyMs)}
              hint={`p95 ${formatDuration(data.p95LatencyMs)}`}
              icon="zap"
              tone="blue"
            />
            <StatCard
              label="Realtime connections"
              value={formatNumber(data.activeConnections)}
              hint={`${formatNumber(data.activeSubscriptions)} active subscriptions (live now)`}
              icon="radio"
              tone="purple"
            />
            <StatCard
              label="Errors"
              value={formatNumber(data.errors)}
              hint={`${formatNumber(data.recentErrors?.length ?? 0)} recent errors returned`}
              icon="alert"
              tone={data.errors > 0 ? "danger" : "amber"}
            />
            <StatCard
              label="p95 latency"
              value={formatDuration(data.p95LatencyMs)}
              hint="95% of requests were faster than this"
              icon="clock"
              tone="amber"
            />
            <StatCard
              label="Distinct endpoints"
              value={formatNumber(data.endpoints?.length ?? 0)}
              hint={`status codes: ${data.statusCodes?.length ?? 0}`}
              icon="layers"
              tone="pink"
            />
          </section>

          <section className="dashboard-grid usage-charts">
            <article className="card panel usage-chart-panel">
              <header className="panel__header">
                <div>
                  <h2>Request activity</h2>
                  <p className="muted small">
                    Total requests per bucket with the error share highlighted · {WINDOW_DESCRIPTION[windowKey]}
                  </p>
                </div>
                <Badge tone="accent">{windowKey}</Badge>
              </header>
              <ActivityChart series={data.series} height={220} />
              <div className="dashboard-activity__legend">
                <span>
                  <i className="legend-dot legend-dot--requests" aria-hidden="true" /> Requests
                </span>
                <span>
                  <i className="legend-dot legend-dot--errors" aria-hidden="true" /> Errors
                </span>
              </div>
            </article>

            <article className="card panel">
              <header className="panel__header">
                <div>
                  <h2>Status codes</h2>
                  <p className="muted small">Responses grouped by HTTP status</p>
                </div>
              </header>
              {statusRows.length === 0 ? (
                <EmptyState
                  compact
                  icon="activity"
                  title="No responses in this window"
                  description="Send a request from the API Playground or SDK Demo, wait for the metrics flush, then refresh."
                />
              ) : (
                <ul className="status-bars">
                  {statusRows.map((row) => (
                    <li key={row.status} className="status-bar">
                      <div className="status-bar__head">
                        <Badge tone={statusTone(row.status)}>{row.status}</Badge>
                        <span className="muted small">
                          {formatNumber(row.count)} · {formatPercentage(row.share)}
                        </span>
                      </div>
                      <div className="status-bar__track" aria-hidden="true">
                        <span
                          className={`status-bar__fill status-bar__fill--${statusTone(row.status)}`}
                          style={{ width: `${Math.max(2, row.share * 100)}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </section>

          <section className="card panel" aria-label="Endpoint usage">
            <header className="panel__header">
              <div>
                <h2>Endpoints</h2>
                <p className="muted small">Sorted by request count within the selected window</p>
              </div>
              <Badge tone="neutral">{data.endpoints?.length ?? 0} endpoints</Badge>
            </header>
            {data.endpoints?.length ? (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Method & path</th>
                      <th className="cell-number">Requests</th>
                      <th className="cell-number">Errors</th>
                      <th className="cell-number">Error rate</th>
                      <th className="cell-number">Avg latency</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.endpoints.map((endpoint) => (
                      <tr key={`${endpoint.method}-${endpoint.path}`}>
                        <td>
                          <span className={`method method--${String(endpoint.method).toLowerCase()}`}>{endpoint.method}</span>
                          <span className="mono table-path">{endpoint.path}</span>
                        </td>
                        <td className="cell-number">{formatNumber(endpoint.requests)}</td>
                        <td className="cell-number">
                          {Number(endpoint.errors) > 0 ? (
                            <Badge tone="danger">{formatNumber(endpoint.errors)}</Badge>
                          ) : (
                            <span className="muted">0</span>
                          )}
                        </td>
                        <td className="cell-number">
                          {formatPercentage(Number(endpoint.requests) > 0 ? Number(endpoint.errors) / Number(endpoint.requests) : 0)}
                        </td>
                        <td className="cell-number">{formatDuration(endpoint.avgLatencyMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                compact
                icon="activity"
                title="No endpoint data yet"
                description="Requests are recorded as soon as they hit the BunBase API."
              />
            )}
          </section>

          <section className="card panel" aria-label="Recent errors">
            <header className="panel__header">
              <div>
                <h2>Recent errors</h2>
                <p className="muted small">Latest 4xx/5xx responses with latency and timestamp</p>
              </div>
              <Badge tone={data.recentErrors?.length ? "danger" : "success"}>
                {data.recentErrors?.length ?? 0} recent
              </Badge>
            </header>
            {data.recentErrors?.length ? (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Method & path</th>
                      <th>Status</th>
                      <th>Duration</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentErrors.map((error, index) => (
                      <tr key={`${error.createdAt}-${index}`}>
                        <td>
                          <span className={`method method--${String(error.method).toLowerCase()}`}>{error.method}</span>
                          <span className="mono table-path">{error.path}</span>
                        </td>
                        <td>
                          <Badge tone={statusTone(Number(error.status))}>{error.status}</Badge>
                        </td>
                        <td>{formatDuration(error.durationMs)}</td>
                        <td className="muted" title={error.createdAt}>
                          {formatRelativeTime(error.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                compact
                icon="check"
                title="No failed requests in this window"
                description="4xx and 5xx responses will be listed here."
              />
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useProject } from "../features/projects/project.context";
import { sdk, getDisplayApiUrl } from "../services/sdk";
import { describeError } from "../lib/errors";
import {
  formatDate,
  formatDuration,
  formatNumber,
  formatPercentage,
  formatRelativeTime,
} from "../lib/format";
import { ActivityChart } from "../features/analytics/ActivityChart";
import { PageHeader } from "../components/ui/PageHeader";
import { StatCard } from "../components/ui/StatCard";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { CopyButton } from "../components/ui/CopyButton";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { LoadingState, Spinner } from "../components/ui/Spinner";

function CopyField({ label, value, hint, mono = true }) {
  return (
    <div className="copy-field">
      <div className="copy-field__head">
        <span className="field-label">{label}</span>
        {value ? (
          <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} className="btn btn--ghost btn--xs" />
        ) : null}
      </div>
      <code className={`copy-field__value ${mono ? "mono" : ""}`}>{value || "—"}</code>
      {hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}

export function ProjectOverviewPage() {
  const { project, projectId, publicKey, refreshProject } = useProject();
  const [analytics, setAnalytics] = useState({ loading: true, data: null, error: null });
  const seqRef = useRef(0);

  const loadAnalytics = useCallback(async () => {
    const seq = ++seqRef.current;
    setAnalytics((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await sdk.analytics.overview(projectId, { window: "15m" });
      if (seq === seqRef.current) setAnalytics({ loading: false, data, error: null });
    } catch (err) {
      if (seq === seqRef.current) setAnalytics({ loading: false, data: null, error: describeError(err) });
    }
  }, [projectId]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  async function handleRefresh() {
    await Promise.all([refreshProject(), loadAnalytics()]);
  }

  if (!project) return null;
  const data = analytics.data;
  const apiUrl = getDisplayApiUrl();

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Overview"
        title="Project overview"
        description="Connection details, keys and live usage for this project."
        actions={
          <button type="button" className="btn btn--secondary" onClick={handleRefresh} disabled={analytics.loading}>
            {analytics.loading ? <Spinner size={15} /> : <Icon name="refresh" size={15} />}
            Refresh
          </button>
        }
      />

      <section className="stat-grid stat-grid--4" aria-label="Project usage">
        <StatCard
          label="Total requests · 15m"
          value={formatNumber(data?.requests ?? 0)}
          hint={`${formatPercentage(data?.errorRate ?? 0)} error rate`}
          icon="activity"
          tone="accent"
          testId="overview-requests"
        />
        <StatCard
          label="Realtime connections"
          value={formatNumber(data?.activeConnections ?? 0)}
          hint={`${formatNumber(data?.activeSubscriptions ?? 0)} active subscriptions`}
          icon="radio"
          tone="blue"
        />
        <StatCard
          label="Errors · 15m"
          value={formatNumber(data?.errors ?? 0)}
          hint={`avg ${formatDuration(data?.avgLatencyMs ?? 0)} · p95 ${formatDuration(data?.p95LatencyMs ?? 0)}`}
          icon="alert"
          tone={Number(data?.errors ?? 0) > 0 ? "danger" : "amber"}
        />
        <StatCard
          label="Database footprint"
          value={`${formatNumber(project.stats.documents)} docs`}
          hint={`${formatNumber(project.stats.collections)} collections · ${formatNumber(project.stats.realtimeNodes)} realtime nodes`}
          icon="database"
          tone="purple"
        />
      </section>

      {analytics.error ? (
        <Alert variant="danger" title="Analytics unavailable">
          {analytics.error}
        </Alert>
      ) : null}

      <section className="overview-grid">
        <article className="card panel overview-identity">
          <header className="panel__header">
            <div>
              <h2>Connection & credentials</h2>
              <p className="muted small">Safe to share the project URL and public API key.</p>
            </div>
            <Badge tone={project.status === "active" ? "success" : "warning"} dot>
              {project.status}
            </Badge>
          </header>
          <div className="copy-field-list">
            <CopyField label="Project ID" value={project.id} hint="Every API path and SDK client is scoped to this ID." />
            <CopyField label="Project URL" value={apiUrl} hint="REST base URL (in development Vite proxies /v1 to BunBase)." />
            <CopyField
              label="Public API key"
              value={publicKey}
              hint={
                publicKey
                  ? "Not a secret — access is enforced by Security Rules, project-user JWTs and server-side checks."
                  : "No active public key. Create one on the API Keys page before using data-plane endpoints."
              }
            />
            <div className="detail-grid detail-grid--compact">
              <div>
                <dt>Workspace</dt>
                <dd className="mono">{project.workspaceId}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDate(project.createdAt)}</dd>
              </div>
              <div>
                <dt>Updated</dt>
                <dd>{formatDate(project.updatedAt)}</dd>
              </div>
              <div>
                <dt>Active API keys</dt>
                <dd>{formatNumber(project.stats.apiKeys)}</dd>
              </div>
            </div>
          </div>
          <div className="quick-links">
            <Link to={`/app/projects/${projectId}/database`} className="quick-link">
              <Icon name="database" size={17} />
              <div>
                <strong>Database</strong>
                <span>Collections & documents</span>
              </div>
            </Link>
            <Link to={`/app/projects/${projectId}/realtime`} className="quick-link">
              <Icon name="radio" size={17} />
              <div>
                <strong>Realtime</strong>
                <span>WebSocket playground</span>
              </div>
            </Link>
            <Link to={`/app/projects/${projectId}/rules`} className="quick-link">
              <Icon name="shield" size={17} />
              <div>
                <strong>Security Rules</strong>
                <span>Draft, publish, test</span>
              </div>
            </Link>
            <Link to={`/app/projects/${projectId}/auth`} className="quick-link">
              <Icon name="users" size={17} />
              <div>
                <strong>Authentication</strong>
                <span>Project users & JWT</span>
              </div>
            </Link>
          </div>
        </article>

        <article className="card panel">
          <header className="panel__header">
            <div>
              <h2>Request traffic</h2>
              <p className="muted small">Last 15 minutes</p>
            </div>
            <Badge tone="accent">live</Badge>
          </header>
          {analytics.loading && !data ? (
            <LoadingState label="Loading analytics…" compact />
          ) : (
            <ActivityChart series={data?.series ?? []} height={180} />
          )}
          <div className="overview-endpoints">
            <h3>Top endpoints</h3>
            {data?.endpoints?.length ? (
              <div className="table-wrap">
                <table className="data-table data-table--compact">
                  <thead>
                    <tr>
                      <th>Endpoint</th>
                      <th>Requests</th>
                      <th>Errors</th>
                      <th>Avg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.endpoints.slice(0, 5).map((endpoint) => (
                      <tr key={`${endpoint.method}-${endpoint.path}`}>
                        <td>
                          <span className={`method method--${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
                          <span className="mono table-path">{endpoint.path}</span>
                        </td>
                        <td>{formatNumber(endpoint.requests)}</td>
                        <td>{formatNumber(endpoint.errors)}</td>
                        <td>{formatDuration(endpoint.avgLatencyMs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted small">No requests recorded in this window yet.</p>
            )}
          </div>
        </article>

        <article className="card panel overview-activity">
          <header className="panel__header">
            <div>
              <h2>Recent activity</h2>
              <p className="muted small">Latest failed requests and project events</p>
            </div>
            <Link to={`/app/projects/${projectId}/usage`} className="btn btn--ghost btn--xs">
              Full analytics
              <Icon name="chevronRight" size={14} />
            </Link>
          </header>
          {data?.recentErrors?.length ? (
            <ul className="activity-list">
              {data.recentErrors.slice(0, 6).map((error, index) => (
                <li key={`${error.createdAt}-${index}`} className="activity-item">
                  <span className="activity-item__dot activity-item__dot--danger" aria-hidden="true" />
                  <div className="activity-item__copy">
                    <strong>
                      <span className={`method method--${error.method.toLowerCase()}`}>{error.method}</span>{" "}
                      <span className="mono">{error.path}</span>
                    </strong>
                    <span className="muted small">
                      HTTP {error.status} · {formatDuration(error.durationMs)} · {formatRelativeTime(error.createdAt)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              compact
              icon="check"
              title="All quiet"
              description="No failed requests in the last 15 minutes. Successful requests still count toward the totals."
            />
          )}
        </article>
      </section>
    </div>
  );
}

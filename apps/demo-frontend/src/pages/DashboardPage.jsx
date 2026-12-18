import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../features/auth/auth.context";
import { useWorkspace } from "../features/workspaces/workspace.context";
import { sdk } from "../services/sdk";
import { aggregateAnalytics } from "../lib/analytics";
import { describeError } from "../lib/errors";
import { formatDuration, formatNumber, formatRelativeTime, greetingForHour } from "../lib/format";
import { ActivityChart } from "../features/analytics/ActivityChart";
import { PageHeader } from "../components/ui/PageHeader";
import { StatCard } from "../components/ui/StatCard";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { LoadingState, Spinner } from "../components/ui/Spinner";
import { Modal } from "../components/ui/Modal";

function DashboardSkeleton() {
  return (
    <div className="stat-grid">
      {[0, 1, 2, 3, 4].map((item) => (
        <div key={item} className="stat-card stat-card--skeleton" aria-hidden="true">
          <span className="skeleton skeleton--circle" />
          <div className="stat-card__body">
            <span className="skeleton skeleton--line" />
            <span className="skeleton skeleton--value" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function DashboardPage() {
  const { account } = useAuth();
  const {
    workspaces,
    selectedWorkspace,
    projects,
    loadingWorkspaces,
    loadingProjects,
    error: workspaceError,
    createWorkspace,
    refreshProjects,
    clearError,
  } = useWorkspace();

  const [summary, setSummary] = useState({
    loading: false,
    analytics: null,
    overviews: [],
    health: null,
    healthError: null,
  });
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [workspaceName, setWorkspaceName] = useState("");
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const [createError, setCreateError] = useState("");
  const requestSeq = useRef(0);

  const loadSummary = useCallback(async () => {
    if (!selectedWorkspace || projects.length === 0) {
      setSummary((prev) => ({
        ...prev,
        loading: false,
        analytics: aggregateAnalytics([]),
        overviews: [],
        healthError: prev.healthError,
      }));
      return;
    }
    const seq = ++requestSeq.current;
    setSummary((prev) => ({ ...prev, loading: true }));
    const [healthResult, projectResults] = await Promise.all([
      sdk.health().catch((healthError) => ({ error: healthError })),
      Promise.all(
        projects.map(async (project) => {
          const [overview, analytics] = await Promise.allSettled([
            sdk.projects.get(project.id),
            sdk.analytics.overview(project.id, { window: "15m" }),
          ]);
          return { project, overview, analytics };
        }),
      ),
    ]);
    if (seq !== requestSeq.current) return;
    const overviews = [];
    const analytics = [];
    for (const result of projectResults) {
      if (result.overview.status === "fulfilled") overviews.push(result.overview.value);
      if (result.analytics.status === "fulfilled") analytics.push(result.analytics.value);
    }
    const health = healthResult?.error ? null : healthResult;
    setSummary({
      loading: false,
      analytics: aggregateAnalytics(analytics),
      overviews,
      health,
      healthError: healthResult?.error ?? null,
    });
  }, [selectedWorkspace, projects]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const totals = useMemo(() => {
    return summary.overviews.reduce(
      (acc, overview) => ({
        collections: acc.collections + Number(overview.stats?.collections ?? 0),
        documents: acc.documents + Number(overview.stats?.documents ?? 0),
        realtimeNodes: acc.realtimeNodes + Number(overview.stats?.realtimeNodes ?? 0),
        apiKeys: acc.apiKeys + Number(overview.stats?.apiKeys ?? 0),
      }),
      { collections: 0, documents: 0, realtimeNodes: 0, apiKeys: 0 },
    );
  }, [summary.overviews]);

  async function handleCreateWorkspace(event) {
    event.preventDefault();
    setCreateError("");
    const name = workspaceName.trim();
    if (name.length < 2) {
      setCreateError("Workspace name must be at least 2 characters.");
      return;
    }
    setCreatingWorkspace(true);
    try {
      await createWorkspace(name);
      setWorkspaceName("");
      setNewWorkspaceOpen(false);
    } catch (err) {
      setCreateError(describeError(err, "Could not create workspace."));
    } finally {
      setCreatingWorkspace(false);
    }
  }

  const workspaceForm = (
    <form className="form-stack" onSubmit={handleCreateWorkspace}>
      {createError ? <Alert variant="danger">{createError}</Alert> : null}
      <div className="field">
        <label className="field-label" htmlFor={newWorkspaceOpen ? "modal-workspace-name" : "workspace-name"}>
          Workspace name
        </label>
        <input
          id={newWorkspaceOpen ? "modal-workspace-name" : "workspace-name"}
          className="input"
          placeholder="Personal"
          value={workspaceName}
          onChange={(event) => setWorkspaceName(event.target.value)}
          maxLength={80}
          autoFocus={!newWorkspaceOpen}
          required
        />
        <p className="field-hint">Workspaces group projects and API credentials for one account.</p>
      </div>
      <button type="submit" className="btn btn--primary" disabled={creatingWorkspace}>
        {creatingWorkspace ? "Creating workspace…" : "Create workspace"}
      </button>
    </form>
  );

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow={selectedWorkspace ? `Workspace · ${selectedWorkspace.name}` : "Workspace"}
        title={`${greetingForHour()}, ${account?.name || account?.email?.split("@")[0] || "developer"}`}
        description="API traffic, projects and live connections across the selected workspace — all pulled from the real BunBase API."
        actions={
          <>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => {
                void loadSummary();
                void refreshProjects();
              }}
              disabled={summary.loading || loadingProjects}
            >
              {summary.loading ? <Spinner size={15} /> : <Icon name="refresh" size={15} />}
              Refresh
            </button>
            {selectedWorkspace ? (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  setCreateError("");
                  setNewWorkspaceOpen(true);
                }}
              >
                <Icon name="plus" size={16} />
                New workspace
              </button>
            ) : null}
          </>
        }
      >
        <div className="page-header__meta">
          {summary.health ? (
            <Badge tone={summary.health.status === "ok" ? "success" : "warning"} dot>
              API {summary.health.status}
            </Badge>
          ) : summary.healthError ? (
            <Badge tone="danger" dot>
              API unreachable
            </Badge>
          ) : (
            <Badge tone="neutral" dot>
              Checking API…
            </Badge>
          )}
          <span className="muted small">Analytics window: last 15 minutes</span>
        </div>
      </PageHeader>

      {workspaceError ? (
        <Alert variant="danger" title="Workspace request failed" onDismiss={clearError}>
          {workspaceError}
          <button
            type="button"
            className="btn btn--ghost btn--xs alert__inline-action"
            onClick={() => {
              clearError();
              void refreshProjects();
            }}
          >
            Retry
          </button>
        </Alert>
      ) : null}

      {loadingWorkspaces && workspaces.length === 0 ? (
        <div className="card card--padded">
          <LoadingState label="Loading workspaces…" />
        </div>
      ) : !selectedWorkspace ? (
        <section className="card onboarding-card">
          <div className="onboarding-card__intro">
            <span className="onboarding-card__icon" aria-hidden="true">
              <Icon name="layers" size={24} />
            </span>
            <p className="eyebrow">Step 1 of 3</p>
            <h2>Create your first workspace</h2>
            <p className="muted">
              Your account is ready. A workspace is the top-level container for projects, API keys and
              usage. After creating it you will be able to create your first project.
            </p>
            <ol className="onboarding-steps">
              <li className="is-current">
                <span>1</span> Create workspace
              </li>
              <li>
                <span>2</span> Create project
              </li>
              <li>
                <span>3</span> Open project dashboard
              </li>
            </ol>
          </div>
          <div className="onboarding-card__form card card--inset">{workspaceForm}</div>
        </section>
      ) : (
        <>
          {summary.loading && !summary.analytics ? <DashboardSkeleton /> : null}
          <section className="stat-grid" aria-label="Workspace statistics">
            <StatCard
              label="Projects"
              value={formatNumber(projects.length)}
              hint={`in ${selectedWorkspace.name}`}
              icon="folder"
              tone="accent"
            />
            <StatCard
              label="API requests · 15m"
              value={formatNumber(summary.analytics?.requests ?? 0)}
              hint={`${formatNumber(summary.analytics?.errors ?? 0)} errors · ${formatNumber(summary.analytics?.activeSubscriptions ?? 0)} live subscriptions`}
              icon="activity"
              tone="blue"
            />
            <StatCard
              label="Active connections"
              value={formatNumber(summary.analytics?.activeConnections ?? 0)}
              hint="WebSocket clients online"
              icon="radio"
              tone="purple"
            />
            <StatCard
              label="Documents"
              value={formatNumber(totals.documents)}
              hint={`${formatNumber(totals.collections)} collections · ${formatNumber(totals.realtimeNodes)} realtime nodes`}
              icon="database"
              tone="amber"
            />
            <StatCard
              label="Avg latency · 15m"
              value={formatDuration(summary.analytics?.avgLatencyMs ?? 0)}
              hint={`p95 ${formatDuration(summary.analytics?.p95LatencyMs ?? 0)}`}
              icon="zap"
              tone="pink"
            />
          </section>

          <section className="dashboard-grid">
            <article className="card panel dashboard-activity">
              <header className="panel__header">
                <div>
                  <h2>Request traffic</h2>
                  <p className="muted small">All projects · last 15 minutes · metrics flush ~1s after each request</p>
                </div>
                <Badge tone="accent">live</Badge>
              </header>
              {summary.analytics ? (
                <ActivityChart series={summary.analytics.series} height={190} />
              ) : (
                <LoadingState label="Loading analytics…" compact />
              )}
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
                  <h2>Projects</h2>
                  <p className="muted small">{selectedWorkspace.name}</p>
                </div>
                <Link to="/app/projects" className="btn btn--ghost btn--xs">
                  Manage
                  <Icon name="chevronRight" size={14} />
                </Link>
              </header>
              {loadingProjects && projects.length === 0 ? (
                <LoadingState label="Loading projects…" compact />
              ) : projects.length === 0 ? (
                <EmptyState
                  compact
                  icon="folder"
                  title="No projects yet"
                  description="Create a project to get public and secret API keys and start writing data."
                  action={
                    <Link to="/app/projects" className="btn btn--primary btn--sm">
                      <Icon name="plus" size={15} />
                      Create project
                    </Link>
                  }
                />
              ) : (
                <ul className="project-mini-list">
                  {projects.slice(0, 5).map((project) => (
                    <li key={project.id}>
                      <Link to={`/app/projects/${project.id}`} className="project-mini">
                        <span className="project-mini__icon" aria-hidden="true">
                          <Icon name="folder" size={17} />
                        </span>
                        <span className="project-mini__copy">
                          <strong>{project.name}</strong>
                          <span className="mono muted">{project.id}</span>
                        </span>
                        <Badge tone={project.status === "active" ? "success" : "warning"} dot>
                          {project.status}
                        </Badge>
                        <Icon name="chevronRight" size={16} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="card panel dashboard-errors">
              <header className="panel__header">
                <div>
                  <h2>Recent errors</h2>
                  <p className="muted small">4xx / 5xx responses in the last 15 minutes</p>
                </div>
                <Badge tone={(summary.analytics?.errors ?? 0) > 0 ? "danger" : "neutral"}>
                  {formatNumber(summary.analytics?.errors ?? 0)} errors
                </Badge>
              </header>
              {summary.analytics?.recentErrors?.length ? (
                <div className="table-wrap">
                  <table className="data-table data-table--compact">
                    <thead>
                      <tr>
                        <th>Endpoint</th>
                        <th>Status</th>
                        <th>Latency</th>
                        <th>When</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.analytics.recentErrors.slice(0, 6).map((error, index) => (
                        <tr key={`${error.createdAt}-${index}`}>
                          <td>
                            <span className={`method method--${error.method.toLowerCase()}`}>{error.method}</span>
                            <span className="mono table-path">{error.path}</span>
                          </td>
                          <td>
                            <Badge tone="danger">{error.status}</Badge>
                          </td>
                          <td>{formatDuration(error.durationMs)}</td>
                          <td className="muted">{formatRelativeTime(error.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState
                  compact
                  icon="check"
                  title="No errors recorded"
                  description="Requests that return 4xx/5xx will appear here once metrics are flushed."
                />
              )}
            </article>
          </section>

          <div className="dashboard-footnote">
            <Icon name="book" size={15} />
            <span>
              Usage analytics are buffered in the platform and flushed every ~750 ms. See{" "}
              <Link to="/app/sdk-demo" className="text-link">
                SDK Demo
              </Link>{" "}
              for a full end-to-end walkthrough.
            </span>
          </div>
        </>
      )}

      <Modal
        open={newWorkspaceOpen}
        onClose={() => !creatingWorkspace && setNewWorkspaceOpen(false)}
        title="Create workspace"
        description="Add another workspace to organize projects separately."
        size="sm"
        footer={
          <>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setNewWorkspaceOpen(false)}
              disabled={creatingWorkspace}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="modal-workspace-form"
              className="btn btn--primary"
              disabled={creatingWorkspace}
            >
              {creatingWorkspace ? "Creating…" : "Create workspace"}
            </button>
          </>
        }
      >
        <form id="modal-workspace-form" className="form-stack" onSubmit={handleCreateWorkspace}>
          {createError ? <Alert variant="danger">{createError}</Alert> : null}
          <div className="field">
            <label className="field-label" htmlFor="modal-workspace-name">
              Workspace name
            </label>
            <input
              id="modal-workspace-name"
              className="input"
              placeholder="Personal"
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              maxLength={80}
              autoFocus
              required
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}

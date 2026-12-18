import { NavLink, Outlet } from "react-router-dom";
import { useProject } from "../../features/projects/project.context";
import { describeError } from "../../lib/errors";
import { ErrorState } from "../common/ErrorState";
import { Badge } from "../ui/Badge";
import { Icon } from "../ui/Icon";
import { LoadingState } from "../ui/Spinner";

const TABS = [
  { suffix: "", label: "Overview", icon: "layers", end: true },
  { suffix: "/database", label: "Database", icon: "database" },
  { suffix: "/realtime", label: "Realtime", icon: "radio" },
  { suffix: "/auth", label: "Authentication", icon: "users" },
  { suffix: "/rules", label: "Security Rules", icon: "shield" },
  { suffix: "/playground", label: "API Playground", icon: "terminal" },
  { suffix: "/api-keys", label: "API Keys", icon: "key" },
  { suffix: "/usage", label: "Usage", icon: "chart" },
];

export function ProjectLayout() {
  const { project, projectId, loading, error, reloadProject, userSession, clearUserSession } = useProject();

  if (loading) {
    return (
      <div className="card card--padded">
        <LoadingState label="Loading project…" />
      </div>
    );
  }

  if (error || !project) {
    const status = error?.status;
    return (
      <div data-testid="project-access-error">
        <ErrorState
          code={status === 403 ? "403" : status === 404 ? "404" : "Error"}
          title={
            status === 403
              ? "Access denied"
              : status === 404
                ? "Project not found"
                : "Could not load project"
          }
          message={
            status === 403 || status === 404
              ? describeError(
                  error,
                  "You do not have access to this project, or it does not exist.",
                )
              : describeError(error, "The project could not be loaded.")
          }
          onRetry={reloadProject}
          homeTo="/app/projects"
          homeLabel="Back to projects"
        />
      </div>
    );
  }

  const statusTone =
    project.status === "active" ? "success" : project.status === "suspended" ? "warning" : "danger";

  return (
    <div className="project-layout">
      <header className="project-header card">
        <div className="project-header__main">
          <div className="project-header__title">
            <span className="project-header__icon" aria-hidden="true">
              <Icon name="folder" size={22} />
            </span>
            <div>
              <div className="project-header__name-row">
                <h1>{project.name}</h1>
                <Badge tone={statusTone} dot>
                  {project.status}
                </Badge>
              </div>
              <p className="project-header__id">
                <span className="mono">{project.id}</span>
              </p>
            </div>
          </div>
          <div className="project-header__session">
            {userSession ? (
              <>
                <span className="project-session-chip" title="Active project user token (kept in memory)">
                  <span className="status-dot status-dot--ok" aria-hidden="true" />
                  <span>{userSession.user.email}</span>
                </span>
                <button type="button" className="btn btn--ghost btn--xs" onClick={clearUserSession}>
                  Clear user
                </button>
              </>
            ) : (
              <span className="muted small">No project user session</span>
            )}
          </div>
        </div>
        <nav className="project-tabs" aria-label="Project sections">
          {TABS.map((tab) => (
            <NavLink
              key={tab.suffix || "overview"}
              to={`/app/projects/${projectId}${tab.suffix}`}
              end={tab.end}
              className={({ isActive }) => `project-tab ${isActive ? "project-tab--active" : ""}`.trim()}
            >
              <Icon name={tab.icon} size={15} />
              <span>{tab.label}</span>
            </NavLink>
          ))}
        </nav>
      </header>
      <Outlet />
    </div>
  );
}

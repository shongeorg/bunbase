import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import { useWorkspace } from "../../features/workspaces/workspace.context";
import { getDisplayApiUrl } from "../../services/sdk";
import { getInitials } from "../../lib/format";
import { BrandMark, Icon } from "../ui/Icon";
import { Spinner } from "../ui/Spinner";

const WORKSPACE_NAV = [
  { to: "/app", label: "Dashboard", icon: "dashboard", end: true },
  { to: "/app/projects", label: "Projects", icon: "folder" },
  { to: "/app/api-playground", label: "API Playground", icon: "terminal" },
  { to: "/app/sdk-demo", label: "SDK Demo", icon: "code" },
];

const PROJECT_NAV = [
  { suffix: "", label: "Overview", icon: "layers", end: true },
  { suffix: "/database", label: "Database", icon: "database" },
  { suffix: "/realtime", label: "Realtime", icon: "radio" },
  { suffix: "/auth", label: "Authentication", icon: "users" },
  { suffix: "/rules", label: "Security Rules", icon: "shield" },
  { suffix: "/playground", label: "API Playground", icon: "terminal" },
  { suffix: "/api-keys", label: "API Keys", icon: "key" },
  { suffix: "/usage", label: "Usage", icon: "chart" },
];

export function ConsoleLayout() {
  const { account, signOut } = useAuth();
  const {
    workspaces,
    selectedWorkspace,
    selectedWorkspaceId,
    selectWorkspace,
    loadingWorkspaces,
  } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const [navOpen, setNavOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const projectId = useMemo(() => {
    const match = /^\/app\/projects\/([^/]+)/.exec(location.pathname);
    return match ? match[1] : null;
  }, [location.pathname]);

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
      navigate("/signin", { replace: true });
    }
  }

  const navLinkClass = ({ isActive }) => `nav-link ${isActive ? "nav-link--active" : ""}`.trim();

  return (
    <div className="shell">
      <button
        type="button"
        className={`shell__backdrop ${navOpen ? "is-visible" : ""}`.trim()}
        aria-label="Close navigation"
        tabIndex={navOpen ? 0 : -1}
        onClick={() => setNavOpen(false)}
      />
      <aside className={`shell__sidebar ${navOpen ? "is-open" : ""}`.trim()} aria-label="Console navigation">
        <div className="sidebar__brand">
          <BrandMark size={34} />
          <div>
            <p className="sidebar__brand-name">BunBase</p>
            <p className="sidebar__brand-sub">Console</p>
          </div>
          <button
            type="button"
            className="icon-btn sidebar__close"
            onClick={() => setNavOpen(false)}
            aria-label="Close navigation"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="sidebar__workspace">
          <label htmlFor="workspace-switcher" className="sidebar__label">
            Workspace
          </label>
          <div className="select-wrap">
            <select
              id="workspace-switcher"
              className="select select--sidebar"
              value={selectedWorkspaceId ?? ""}
              onChange={(event) => selectWorkspace(event.target.value)}
              disabled={loadingWorkspaces || workspaces.length === 0}
            >
              {workspaces.length === 0 ? <option value="">No workspace yet</option> : null}
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
            {loadingWorkspaces ? <Spinner size={14} /> : <Icon name="chevronDown" size={15} />}
          </div>
        </div>

        <nav className="sidebar__nav" aria-label="Workspace">
          <p className="sidebar__section-label">Workspace</p>
          <ul className="nav-list">
            {WORKSPACE_NAV.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.end} className={navLinkClass}>
                  <Icon name={item.icon} size={17} />
                  <span>{item.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>

          {projectId ? (
            <>
              <p className="sidebar__section-label sidebar__section-label--spaced">Current project</p>
              <ul className="nav-list">
                {PROJECT_NAV.map((item) => (
                  <li key={item.suffix || "overview"}>
                    <NavLink
                      to={`/app/projects/${projectId}${item.suffix}`}
                      end={item.end}
                      className={navLinkClass}
                    >
                      <Icon name={item.icon} size={17} />
                      <span>{item.label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </nav>

        <div className="sidebar__footer">
          <div className="sidebar__endpoint" title={getDisplayApiUrl()}>
            <span className="status-dot status-dot--ok" aria-hidden="true" />
            <div>
              <span className="sidebar__endpoint-label">API endpoint</span>
              <code>{getDisplayApiUrl()}</code>
            </div>
          </div>
        </div>
      </aside>

      <div className="shell__main">
        <header className="topbar">
          <div className="topbar__left">
            <button
              type="button"
              className="icon-btn topbar__menu"
              onClick={() => setNavOpen(true)}
              aria-label="Open navigation"
              aria-expanded={navOpen}
            >
              <Icon name="menu" size={20} />
            </button>
            <div className="topbar__context">
              <span className="topbar__workspace">{selectedWorkspace?.name ?? "No workspace"}</span>
              <span className="topbar__divider" aria-hidden="true">
                /
              </span>
              <span className="topbar__crumb">
                {projectId ? "Project" : location.pathname === "/app" ? "Overview" : "Console"}
              </span>
            </div>
          </div>
          <div className="topbar__right">
            <div className="account-chip">
              <span className="avatar" aria-hidden="true">
                {getInitials(account?.name, account?.email)}
              </span>
              <div className="account-chip__text">
                <span className="account-chip__name">{account?.name || "Account"}</span>
                <span className="account-chip__email">{account?.email}</span>
              </div>
              {account?.role === "admin" ? <span className="badge badge--accent">admin</span> : null}
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={handleSignOut}
              disabled={signingOut}
            >
              <Icon name="logout" size={15} />
              <span>{signingOut ? "Signing out…" : "Sign out"}</span>
            </button>
          </div>
        </header>
        <main className="shell__content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

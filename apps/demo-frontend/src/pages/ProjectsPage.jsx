import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useWorkspace } from "../features/workspaces/workspace.context";
import { sdk } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatDate, formatDateShort } from "../lib/format";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { CopyButton } from "../components/ui/CopyButton";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { Modal } from "../components/ui/Modal";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { LoadingState } from "../components/ui/Spinner";

function KeyRow({ label, value, tone = "neutral", mono = true }) {
  return (
    <div className={`key-reveal key-reveal--${tone}`}>
      <div className="key-reveal__head">
        <span className="field-label">{label}</span>
        <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} className="btn btn--secondary btn--xs" />
      </div>
      <code className={`key-reveal__value ${mono ? "mono" : ""}`}>{value}</code>
    </div>
  );
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const {
    selectedWorkspace,
    projects,
    loadingProjects,
    error: workspaceError,
    clearError,
    createProject,
    deleteProject,
    refreshProjects,
  } = useWorkspace();

  const [createOpen, setCreateOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsProject, setSettingsProject] = useState(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsError, setSettingsError] = useState("");

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  function openCreate() {
    setProjectName("");
    setCreateError("");
    setCreateOpen(true);
  }

  async function handleCreate(event) {
    event.preventDefault();
    setCreateError("");
    const name = projectName.trim();
    if (name.length < 2) {
      setCreateError("Project name must be at least 2 characters.");
      return;
    }
    setCreating(true);
    try {
      const result = await createProject(name);
      setCreateOpen(false);
      setProjectName("");
      setCreated(result);
    } catch (err) {
      setCreateError(describeError(err, "Could not create project."));
    } finally {
      setCreating(false);
    }
  }

  async function openSettings(project) {
    setSettingsOpen(true);
    setSettingsProject(null);
    setSettingsError("");
    setSettingsLoading(true);
    try {
      const overview = await sdk.projects.get(project.id);
      setSettingsProject(overview);
    } catch (err) {
      setSettingsError(describeError(err, "Could not load project settings."));
    } finally {
      setSettingsLoading(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteProject(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(describeError(err, "Could not delete project."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Projects"
        title="Your projects"
        description="Create projects, open their dashboards, manage credentials and remove projects you no longer need."
        actions={
          <>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => refreshProjects()}
              disabled={loadingProjects || !selectedWorkspace}
            >
              <Icon name="refresh" size={15} />
              Refresh
            </button>
            <button type="button" className="btn btn--primary" onClick={openCreate} disabled={!selectedWorkspace}>
              <Icon name="plus" size={16} />
              New project
            </button>
          </>
        }
      />

      {workspaceError ? (
        <Alert variant="danger" title="Request failed" onDismiss={clearError}>
          {workspaceError}
        </Alert>
      ) : null}

      {!selectedWorkspace ? (
        <div className="card card--padded">
          <EmptyState
            icon="layers"
            title="Create a workspace first"
            description="Projects live inside a workspace. Create one on the Dashboard to get started."
            action={
              <Link to="/app" className="btn btn--primary">
                Go to Dashboard
              </Link>
            }
          />
        </div>
      ) : loadingProjects && projects.length === 0 ? (
        <div className="card card--padded">
          <LoadingState label="Loading projects…" />
        </div>
      ) : projects.length === 0 ? (
        <div className="card card--padded">
          <EmptyState
            icon="folder"
            title="No projects in this workspace"
            description="Create a project to receive a public API key, a one-time secret key and a dedicated data namespace."
            action={
              <button type="button" className="btn btn--primary" onClick={openCreate}>
                <Icon name="plus" size={16} />
                Create project
              </button>
            }
          />
        </div>
      ) : (
        <section className="project-grid" aria-label="Projects">
          {projects.map((project) => (
            <article key={project.id} className="card project-card">
              <div className="project-card__head">
                <span className="project-card__icon" aria-hidden="true">
                  <Icon name="folder" size={20} />
                </span>
                <Badge tone={project.status === "active" ? "success" : project.status === "suspended" ? "warning" : "danger"} dot>
                  {project.status}
                </Badge>
              </div>
              <div className="project-card__body">
                <h2>{project.name}</h2>
                <p className="mono muted small">{project.id}</p>
                <p className="muted small">Created {formatDateShort(project.createdAt)}</p>
              </div>
              <div className="project-card__actions">
                <Link to={`/app/projects/${project.id}`} className="btn btn--primary btn--sm">
                  Open project
                  <Icon name="chevronRight" size={14} />
                </Link>
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => openSettings(project)}>
                  Settings
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm btn--icon-danger"
                  onClick={() => {
                    setDeleteError("");
                    setDeleteTarget(project);
                  }}
                  aria-label={`Delete project ${project.name}`}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            </article>
          ))}
        </section>
      )}

      {/* Create project */}
      <Modal
        open={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        title="Create project"
        description={selectedWorkspace ? `New project in workspace “${selectedWorkspace.name}”.` : undefined}
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </button>
            <button type="submit" form="create-project-form" className="btn btn--primary" disabled={creating}>
              {creating ? "Creating…" : "Create project"}
            </button>
          </>
        }
      >
        <form id="create-project-form" className="form-stack" onSubmit={handleCreate}>
          {createError ? <Alert variant="danger">{createError}</Alert> : null}
          <div className="field">
            <label className="field-label" htmlFor="project-name">
              Project name
            </label>
            <input
              id="project-name"
              className="input"
              placeholder="Todo App"
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
              maxLength={80}
              autoFocus
              required
            />
            <p className="field-hint">
              Public and secret API keys are generated automatically. The secret key is shown only once.
            </p>
          </div>
        </form>
      </Modal>

      {/* One-time credentials after creation */}
      <Modal
        open={Boolean(created)}
        onClose={() => {
          const id = created?.project.id;
          setCreated(null);
          if (id) navigate(`/app/projects/${id}`);
        }}
        title="Project created"
        description="Copy these credentials now. The secret key will not be shown again."
        size="md"
        testId="created-project-dialog"
        footer={
          <>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setCreated(null)}
            >
              Stay on projects
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                const id = created?.project.id;
                setCreated(null);
                if (id) navigate(`/app/projects/${id}`);
              }}
            >
              Open project
              <Icon name="chevronRight" size={15} />
            </button>
          </>
        }
      >
        {created ? (
          <div className="form-stack">
            <Alert variant="warning" title="Secret key is shown only once">
              Store the secret key in your server-side secret manager. The console and API only return its prefix afterward.
            </Alert>
            <div className="key-project-summary">
              <strong>{created.project.name}</strong>
              <code className="mono">{created.project.id}</code>
            </div>
            <KeyRow label="Public key" value={created.apiKeys.public.key} tone="public" />
            <KeyRow label="Secret key" value={created.apiKeys.secret.key} tone="secret" />
          </div>
        ) : null}
      </Modal>

      {/* Project settings */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title={settingsProject ? `${settingsProject.name} settings` : "Project settings"}
        description="Project metadata and active public API keys."
        size="md"
        testId="project-settings-dialog"
        footer={
          <button type="button" className="btn btn--secondary" onClick={() => setSettingsOpen(false)}>
            Close
          </button>
        }
      >
        {settingsLoading ? (
          <LoadingState label="Loading project…" compact />
        ) : settingsError ? (
          <Alert variant="danger">{settingsError}</Alert>
        ) : settingsProject ? (
          <div className="form-stack">
            <dl className="detail-grid">
              <div>
                <dt>Project ID</dt>
                <dd className="mono">{settingsProject.id}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <Badge tone={settingsProject.status === "active" ? "success" : "warning"} dot>
                    {settingsProject.status}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDate(settingsProject.createdAt)}</dd>
              </div>
              <div>
                <dt>Updated</dt>
                <dd>{formatDate(settingsProject.updatedAt)}</dd>
              </div>
              <div>
                <dt>Collections</dt>
                <dd>{settingsProject.stats.collections}</dd>
              </div>
              <div>
                <dt>Documents</dt>
                <dd>{settingsProject.stats.documents}</dd>
              </div>
            </dl>
            <div>
              <p className="field-label">Active public keys</p>
              {settingsProject.publicKeys.length === 0 ? (
                <p className="muted small">No active public keys. Create one on the API Keys page.</p>
              ) : (
                <div className="form-stack form-stack--sm">
                  {settingsProject.publicKeys.map((key) => (
                    <KeyRow key={key.id} label={`${key.name} · public key`} value={key.key} tone="public" />
                  ))}
                </div>
              )}
            </div>
            <p className="muted small">
              Renaming is not exposed by the current platform API. Secret keys cannot be retrieved after creation — create a
              new one on the API Keys page if needed.
            </p>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Delete project?"
        description={
          deleteTarget
            ? `“${deleteTarget.name}” and all its collections, documents, realtime nodes, rules and API keys will be permanently removed.`
            : undefined
        }
        confirmLabel={deleting ? "Deleting…" : "Delete project"}
        busy={deleting}
        error={deleteError}
      />
    </div>
  );
}

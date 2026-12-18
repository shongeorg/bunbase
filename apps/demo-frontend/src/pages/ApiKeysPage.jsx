import { useCallback, useEffect, useState } from "react";
import { useProject } from "../features/projects/project.context";
import { sdk } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatDate, formatDateShort, formatRelativeTime } from "../lib/format";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { CopyButton } from "../components/ui/CopyButton";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { Modal } from "../components/ui/Modal";
import { LoadingState, Spinner } from "../components/ui/Spinner";

const KEY_TYPE_COPY = {
  public: {
    title: "Public key",
    description: "Safe to embed in browser and mobile clients. Requests are evaluated by published Security Rules, project-user JWTs and server-side checks.",
    placeholder: "Web client",
  },
  secret: {
    title: "Secret key",
    description: "Server-side only. Bypasses Security Rules for this project. Returned once at creation and stored hashed by BunBase.",
    placeholder: "Backend service",
  },
};

export function ApiKeysPage() {
  const { projectId, refreshProject } = useProject();
  const [state, setState] = useState({ loading: true, error: "", keys: [] });
  const [notice, setNotice] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [keyType, setKeyType] = useState("public");
  const [keyName, setKeyName] = useState("");
  const [createError, setCreateError] = useState("");
  const [creating, setCreating] = useState(false);
  const [revealed, setRevealed] = useState(null);

  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState("");

  const loadKeys = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: "" }));
    try {
      const keys = await sdk.apiKeys.list(projectId);
      setState({ loading: false, error: "", keys });
    } catch (err) {
      setState({ loading: false, error: describeError(err, "Could not load API keys."), keys: [] });
    }
  }, [projectId]);

  useEffect(() => {
    setState({ loading: true, error: "", keys: [] });
    setNotice("");
    void loadKeys();
  }, [loadKeys]);

  function openCreate() {
    setKeyType("public");
    setKeyName("");
    setCreateError("");
    setCreateOpen(true);
  }

  async function handleCreate(event) {
    event.preventDefault();
    setCreateError("");
    const name = keyName.trim();
    if (name.length > 80) {
      setCreateError("Key name must be 80 characters or fewer.");
      return;
    }
    setCreating(true);
    try {
      const created = await sdk.apiKeys.create(projectId, {
        type: keyType,
        ...(name ? { name } : {}),
      });
      setState((prev) => ({ ...prev, keys: [created, ...prev.keys] }));
      setCreateOpen(false);
      setRevealed(created);
      void refreshProject();
    } catch (err) {
      setCreateError(describeError(err, "Could not create API key."));
    } finally {
      setCreating(false);
    }
  }

  async function handleRevealClose() {
    if (revealed) {
      setNotice(
        `Created ${revealed.type} key “${revealed.name}”.${revealed.type === "secret" ? " Copy the secret now — it will not be shown again." : ""}`,
      );
    }
    setRevealed(null);
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    setRevoking(true);
    setRevokeError("");
    try {
      await sdk.apiKeys.revoke(projectId, revokeTarget.id);
      setRevokeTarget(null);
      setNotice(`Key “${revokeTarget.name}” was revoked. Requests using it will now fail with 401.`);
      await loadKeys();
      void refreshProject();
    } catch (err) {
      setRevokeError(describeError(err, "Could not revoke API key."));
    } finally {
      setRevoking(false);
    }
  }

  const activeCount = state.keys.filter((key) => !key.revokedAt).length;
  const revealedCopy = KEY_TYPE_COPY[revealed?.type] ?? KEY_TYPE_COPY.public;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="API Keys"
        title="API keys & credentials"
        description="Manage public client keys and server-side secret keys for this project. Secret keys are hashed at rest and only revealed once at creation."
        actions={
          <>
            <button type="button" className="btn btn--secondary" onClick={() => loadKeys()} disabled={state.loading}>
              {state.loading ? <Spinner size={15} /> : <Icon name="refresh" size={15} />}
              Refresh
            </button>
            <button type="button" className="btn btn--primary" onClick={openCreate}>
              <Icon name="plus" size={16} />
              New API key
            </button>
          </>
        }
      >
        <div className="page-header__meta">
          <Badge tone="success" dot>
            {activeCount} active
          </Badge>
          <Badge tone="neutral">{state.keys.length} total</Badge>
        </div>
      </PageHeader>

      <Alert variant="info" title="Key handling rules">
        A public key identifies the project and is safe to ship in client code — Security Rules and project-user JWTs decide what it
        can do. A secret key bypasses rules and must stay on your server. BunBase stores only its hash and prefix, so the full secret
        appears once in the creation dialog and can never be retrieved again.
      </Alert>

      {notice ? (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
        </Alert>
      ) : null}

      {state.error ? (
        <Alert variant="danger" title="Could not load API keys">
          {state.error}
          <button type="button" className="btn btn--ghost btn--xs alert__inline-action" onClick={() => loadKeys()}>
            Retry
          </button>
        </Alert>
      ) : null}

      <section className="card panel" aria-label="API keys">
        <header className="panel__header">
          <div>
            <h2>Project keys</h2>
            <p className="muted small">
              <code className="mono">GET /v1/projects/{projectId}/api-keys</code>
            </p>
          </div>
          <Badge tone="neutral">{state.keys.length} records</Badge>
        </header>

        {state.loading && state.keys.length === 0 ? (
          <LoadingState label="Loading API keys…" compact />
        ) : state.keys.length === 0 ? (
          <EmptyState
            icon="key"
            title="No API keys yet"
            description="Create a public key so browser and mobile clients can talk to this project."
            action={
              <button type="button" className="btn btn--primary" onClick={openCreate}>
                <Icon name="plus" size={16} />
                New API key
              </button>
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table keys-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Key</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Last used</th>
                  <th className="cell-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {state.keys.map((key) => {
                  const revoked = Boolean(key.revokedAt);
                  return (
                    <tr key={key.id} className={revoked ? "is-muted" : ""}>
                      <td>
                        <strong>{key.name}</strong>
                      </td>
                      <td>
                        <Badge tone={key.type === "secret" ? "warning" : "blue"}>{key.type}</Badge>
                      </td>
                      <td>
                        {key.type === "public" && key.publicKey ? (
                          <div className="key-cell">
                            <code className="mono small key-cell__value">{key.publicKey}</code>
                            <CopyButton value={key.publicKey} label="Copy" className="btn btn--ghost btn--xs" />
                          </div>
                        ) : (
                          <span className="mono small muted">{key.prefix}…</span>
                        )}
                      </td>
                      <td>
                        {revoked ? (
                          <Badge tone="danger" dot>
                            revoked
                          </Badge>
                        ) : (
                          <Badge tone="success" dot>
                            active
                          </Badge>
                        )}
                      </td>
                      <td title={formatDate(key.createdAt)}>
                        <span className="nowrap">{formatDateShort(key.createdAt)}</span>
                      </td>
                      <td>
                        {key.lastUsedAt ? (
                          <span title={formatDate(key.lastUsedAt)}>{formatRelativeTime(key.lastUsedAt)}</span>
                        ) : (
                          <span className="muted">never</span>
                        )}
                      </td>
                      <td className="cell-actions">
                        {revoked ? (
                          <span className="muted small nowrap" title={formatDate(key.revokedAt)}>
                            {formatRelativeTime(key.revokedAt)}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn--danger-ghost btn--xs"
                            onClick={() => {
                              setRevokeError("");
                              setRevokeTarget(key);
                            }}
                          >
                            <Icon name="trash" size={14} />
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        title="Create API key"
        description="Choose the key type and give it a recognizable name."
        size="md"
        testId="create-key-dialog"
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </button>
            <button type="submit" form="create-key-form" className="btn btn--primary" disabled={creating}>
              {creating ? "Creating…" : "Create key"}
            </button>
          </>
        }
      >
        <form id="create-key-form" className="form-stack" onSubmit={handleCreate} noValidate>
          {createError ? <Alert variant="danger">{createError}</Alert> : null}
          <fieldset className="fieldset">
            <legend className="field-label">Key type</legend>
            <div className="radio-row">
              {["public", "secret"].map((type) => (
                <label key={type} className={`radio-card ${keyType === type ? "is-selected" : ""}`.trim()}>
                  <input
                    type="radio"
                    name="key-type"
                    value={type}
                    checked={keyType === type}
                    onChange={() => setKeyType(type)}
                  />
                  <span>
                    <strong>{KEY_TYPE_COPY[type].title}</strong>
                    <span className="muted small">{KEY_TYPE_COPY[type].description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label className="field-label" htmlFor="key-name">
              Name <span className="field-optional">(optional)</span>
            </label>
            <input
              id="key-name"
              className="input"
              placeholder={KEY_TYPE_COPY[keyType].placeholder}
              value={keyName}
              onChange={(event) => setKeyName(event.target.value)}
              maxLength={80}
              autoFocus
            />
            <p className="field-hint">Defaults to a generated name when left empty. Max 80 characters.</p>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(revealed)}
        onClose={handleRevealClose}
        title={`${revealedCopy.title} created`}
        description="Copy the key now. This dialog is the only time the full value is shown."
        size="md"
        testId="revealed-key-dialog"
        footer={
          <button type="button" className="btn btn--primary" onClick={handleRevealClose}>
            I have copied the key
          </button>
        }
      >
        {revealed ? (
          <div className="form-stack">
            <Alert variant="warning" title={revealed.type === "secret" ? "Secret key shown once" : "Store this key"}>
              {revealed.type === "secret"
                ? "BunBase only keeps a hash and prefix. If you lose this value you must create a new secret key."
                : "This public key is also available later on the project overview page."}
            </Alert>
            <div className="key-reveal key-reveal--secret">
              <div className="key-reveal__head">
                <span className="field-label">
                  {revealed.name} · {revealed.type}
                </span>
                {revealed.key ? (
                  <CopyButton
                    value={revealed.key}
                    label="Copy key"
                    className="btn btn--secondary btn--xs"
                  />
                ) : null}
              </div>
              <code className="key-reveal__value mono" data-testid="revealed-key-value">
                {revealed.key ?? "Key value unavailable"}
              </code>
            </div>
            <p className="muted small">
              Prefix stored by BunBase: <code className="mono">{revealed.prefix}…</code> · ID: <code className="mono">{revealed.id}</code>
            </p>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onClose={() => !revoking && setRevokeTarget(null)}
        onConfirm={confirmRevoke}
        title="Revoke API key?"
        description={
          revokeTarget
            ? `“${revokeTarget.name}” (${revokeTarget.type}) will stop working immediately. This cannot be undone.`
            : undefined
        }
        confirmLabel={revoking ? "Revoking…" : "Revoke key"}
        busy={revoking}
        error={revokeError}
      />
    </div>
  );
}

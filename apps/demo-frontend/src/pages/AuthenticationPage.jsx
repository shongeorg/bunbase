import { useCallback, useEffect, useMemo, useState } from "react";
import { useProject } from "../features/projects/project.context";
import { sdk, createProjectClient } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatDate, formatRelativeTime } from "../lib/format";
import { decodeJwt, formatRemainingTime, getJwtExpiry, isJwtExpired } from "../lib/jwt";
import { parseJsonObject, summarizeDocumentData } from "../lib/json";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { CodeBlock } from "../components/ui/CodeBlock";
import { CopyButton } from "../components/ui/CopyButton";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { LoadingState, Spinner } from "../components/ui/Spinner";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function UserDataPreview({ data }) {
  const summary = summarizeDocumentData(data);
  if (!summary || summary === "—") return <span className="muted">—</span>;
  return (
    <span className="mono small" title={JSON.stringify(data, null, 2)}>
      {summary}
    </span>
  );
}

export function AuthenticationPage() {
  const { projectId, publicKey, userSession, setUserSession, clearUserSession } = useProject();

  const [usersState, setUsersState] = useState({ loading: true, error: "", users: [] });
  const [mode, setMode] = useState("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [dataText, setDataText] = useState('{\n  "plan": "free"\n}');
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [verifyState, setVerifyState] = useState({ busy: false, result: null, error: "" });
  const [now, setNow] = useState(() => Date.now());

  const loadUsers = useCallback(async () => {
    setUsersState((prev) => ({ ...prev, loading: true, error: "" }));
    try {
      const users = await sdk.projectUsers.list(projectId);
      setUsersState({ loading: false, error: "", users });
    } catch (err) {
      setUsersState({ loading: false, error: describeError(err, "Could not load project users."), users: [] });
    }
  }, [projectId]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    setVerifyState({ busy: false, result: null, error: "" });
    setNotice("");
    setFormError("");
  }, [projectId]);

  useEffect(() => {
    if (!userSession) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [userSession]);

  const authClient = useMemo(() => {
    if (!publicKey) return null;
    return createProjectClient(projectId, publicKey);
  }, [projectId, publicKey]);

  const decoded = useMemo(
    () => (userSession?.accessToken ? decodeJwt(userSession.accessToken) : null),
    [userSession],
  );
  const expiry = userSession?.accessToken ? getJwtExpiry(userSession.accessToken) : null;
  const expired = userSession?.accessToken ? isJwtExpired(userSession.accessToken, now) : false;

  function switchMode(nextMode) {
    setMode(nextMode);
    setFormError("");
    setNotice("");
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError("");
    setNotice("");
    if (!authClient) {
      setFormError("This project has no active public API key. Create one on the API Keys page first.");
      return;
    }
    const trimmedEmail = email.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setFormError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setFormError("Password must be at least 8 characters long.");
      return;
    }

    let userData = {};
    if (mode === "signup") {
      if (dataText.trim()) {
        const parsed = parseJsonObject(dataText, { label: "User data JSON" });
        if (!parsed.ok) {
          setFormError(parsed.error);
          return;
        }
        userData = { ...parsed.value };
      }
      if (name.trim()) {
        userData = { ...userData, name: name.trim() };
      }
    }

    setSubmitting(true);
    try {
      const session =
        mode === "signup"
          ? await authClient.auth.signUp({
              email: trimmedEmail,
              password,
              data: Object.keys(userData).length > 0 ? userData : undefined,
            })
          : await authClient.auth.signIn({ email: trimmedEmail, password });
      setUserSession(session);
      setPassword("");
      setNotice(
        mode === "signup"
          ? `Project user ${session.user.email} registered. The JWT is now the active session for this project.`
          : `Signed in as ${session.user.email}. The JWT is now the active session for this project.`,
      );
      void loadUsers();
    } catch (err) {
      setFormError(describeError(err, mode === "signup" ? "Project user sign up failed." : "Project user sign in failed."));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyMe() {
    if (!authClient || !userSession) return;
    setVerifyState({ busy: true, result: null, error: "" });
    try {
      const user = await authClient.auth.me(userSession.accessToken);
      setVerifyState({ busy: false, result: user, error: "" });
    } catch (err) {
      setVerifyState({ busy: false, result: null, error: describeError(err, "Token verification failed.") });
    }
  }

  function handleClearSession() {
    clearUserSession();
    setVerifyState({ busy: false, result: null, error: "" });
    setNotice("Local project-user session cleared from memory.");
  }

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Authentication"
        title="Project users & JWTs"
        description="Register and sign in end users with the project public key, inspect the issued project-user JWT and keep the active session in memory for testing Security Rules."
        actions={
          <button type="button" className="btn btn--secondary" onClick={() => loadUsers()} disabled={usersState.loading}>
            {usersState.loading ? <Spinner size={15} /> : <Icon name="refresh" size={15} />}
            Refresh users
          </button>
        }
      >
        <div className="page-header__meta">
          <Badge tone={publicKey ? "success" : "warning"} dot>
            {publicKey ? "Public key available" : "No public key"}
          </Badge>
          <Badge tone={userSession ? "accent" : "neutral"} dot>
            {userSession ? `Session: ${userSession.user.email}` : "No active project user"}
          </Badge>
        </div>
      </PageHeader>

      {!publicKey ? (
        <Alert variant="warning" title="Public API key required">
          Project-user signup/signin endpoints authenticate the client with x-api-key. Create a public key on the API Keys page
          to enable these forms.
        </Alert>
      ) : null}

      {notice ? (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
        </Alert>
      ) : null}

      <div className="auth-page-grid">
        <section className="card panel" aria-label="Project user authentication">
          <header className="panel__header">
            <div>
              <h2>{mode === "signup" ? "Register a project user" : "Sign in a project user"}</h2>
              <p className="muted small">
                POST <code className="mono">/v1/projects/{projectId}/auth/{mode === "signup" ? "signup" : "signin"}</code>
              </p>
            </div>
            <div className="segmented" role="group" aria-label="Authentication action">
              <button
                type="button"
                className={`segmented__btn ${mode === "signup" ? "is-active" : ""}`.trim()}
                onClick={() => switchMode("signup")}
                aria-pressed={mode === "signup"}
              >
                Sign up
              </button>
              <button
                type="button"
                className={`segmented__btn ${mode === "signin" ? "is-active" : ""}`.trim()}
                onClick={() => switchMode("signin")}
                aria-pressed={mode === "signin"}
              >
                Sign in
              </button>
            </div>
          </header>

          <form className="form-stack" onSubmit={handleSubmit} noValidate>
            {formError ? (
              <Alert variant="danger" title={mode === "signup" ? "Sign up failed" : "Sign in failed"}>
                {formError}
              </Alert>
            ) : null}

            {mode === "signup" ? (
              <div className="field">
                <label className="field-label" htmlFor="project-user-name">
                  Display name <span className="field-optional">(optional)</span>
                </label>
                <input
                  id="project-user-name"
                  className="input"
                  placeholder="Alice"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="off"
                />
              </div>
            ) : null}

            <div className="field">
              <label className="field-label" htmlFor="project-user-email">
                Email
              </label>
              <input
                id="project-user-email"
                className="input"
                type="email"
                placeholder="alice@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="off"
                required
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="project-user-password">
                Password
              </label>
              <input
                id="project-user-password"
                className="input"
                type="password"
                placeholder="At least 8 characters"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                minLength={8}
                required
              />
              {mode === "signup" ? (
                <p className="field-hint">8–256 characters. Stored as a hash in project_data.project_users.</p>
              ) : null}
            </div>

            {mode === "signup" ? (
              <div className="field">
                <label className="field-label" htmlFor="project-user-data">
                  User data <span className="field-optional">(JSON object, optional)</span>
                </label>
                <textarea
                  id="project-user-data"
                  className="textarea textarea--code"
                  rows={4}
                  value={dataText}
                  onChange={(event) => setDataText(event.target.value)}
                  spellCheck="false"
                />
                <p className="field-hint">Stored on the project user record; an optional display name is added as the name field.</p>
              </div>
            ) : null}

            <button type="submit" className="btn btn--primary" disabled={submitting || !authClient}>
              {submitting ? <Spinner size={15} /> : <Icon name={mode === "signup" ? "users" : "lock"} size={15} />}
              {submitting ? "Working…" : mode === "signup" ? "Register project user" : "Sign in project user"}
            </button>
            <p className="field-hint">
              The project-user JWT is held only in the project session context (React state). It is sent to the data plane as{" "}
              <code>Authorization: Bearer &lt;JWT&gt;</code> together with <code>x-api-key</code>.
            </p>
          </form>
        </section>

        <section className="card panel" aria-label="Active session and JWT inspector">
          <header className="panel__header">
            <div>
              <h2>Active session & JWT inspector</h2>
              <p className="muted small">Decoded locally for inspection only — the server validates every signature.</p>
            </div>
            {userSession ? (
              <Badge tone={expired ? "danger" : "success"} dot>
                {expired ? "expired" : "active"}
              </Badge>
            ) : (
              <Badge tone="neutral">no session</Badge>
            )}
          </header>

          {!userSession ? (
            <EmptyState
              icon="lock"
              title="No project-user session"
              description="Register or sign in a project user on the left. The session token becomes available to Database Explorer, Realtime Playground and Security Rules simulations."
            />
          ) : (
            <div className="form-stack" data-testid="active-project-session">
              <dl className="detail-grid">
                <div>
                  <dt>User</dt>
                  <dd>
                    <strong>{userSession.user.email}</strong>
                  </dd>
                </div>
                <div>
                  <dt>User ID</dt>
                  <dd className="mono">{userSession.user.id}</dd>
                </div>
                <div>
                  <dt>Token type</dt>
                  <dd>{userSession.tokenType} · expires in {userSession.expiresIn}s</dd>
                </div>
                <div>
                  <dt>Expires</dt>
                  <dd>
                    <span data-testid="jwt-remaining">{formatRemainingTime(expiry, now)}</span>
                    {expiry ? <span className="muted small"> · {formatDate(expiry)}</span> : null}
                  </dd>
                </div>
              </dl>

              <div className="token-box">
                <div className="token-box__head">
                  <span className="field-label">Access token (project_user)</span>
                  <div className="row gap-xs">
                    <CopyButton
                      value={userSession.accessToken}
                      label="Copy JWT"
                      className="btn btn--secondary btn--xs"
                    />
                    <button type="button" className="btn btn--ghost btn--xs" onClick={handleVerifyMe} disabled={verifyState.busy}>
                      {verifyState.busy ? <Spinner size={13} /> : null}
                      Verify /auth/me
                    </button>
                    <button type="button" className="btn btn--ghost btn--xs" onClick={handleClearSession}>
                      Clear session
                    </button>
                  </div>
                </div>
                <code className="token-box__value mono">{userSession.accessToken}</code>
              </div>

              {verifyState.error ? <Alert variant="danger">{verifyState.error}</Alert> : null}
              {verifyState.result ? (
                <Alert variant="success" title="Token accepted by /auth/me">
                  uid: <code>{verifyState.result.id}</code> · email: <code>{verifyState.result.email}</code>
                </Alert>
              ) : null}

              {decoded ? (
                <div className="jwt-grid">
                  <CodeBlock title="JWT header" language="json" code={decoded.header} />
                  <CodeBlock title="JWT payload" language="json" code={decoded.payload} />
                </div>
              ) : (
                <Alert variant="warning">The active token could not be decoded as a three-part JWT.</Alert>
              )}
              {decoded ? (
                <p className="field-hint">
                  Signature: <code className="mono">{decoded.signature.slice(0, 28)}…</code> (kept opaque in the browser; verification uses
                  the API secret on the server).
                </p>
              ) : null}
              {expired ? (
                <Alert variant="warning" title="Token expired">
                  Project-user tokens last 1 hour and this one has expired. Sign in again to obtain a fresh token.
                </Alert>
              ) : null}
            </div>
          )}
        </section>
      </div>

      <section className="card panel" aria-label="Project users">
        <header className="panel__header">
          <div>
            <h2>Project users</h2>
            <p className="muted small">
              Owner-only listing via <code className="mono">GET /v1/projects/{projectId}/auth/users</code> · {usersState.users.length}{" "}
              registered
            </p>
          </div>
          <Badge tone="neutral">{usersState.users.length} users</Badge>
        </header>

        {usersState.error ? (
          <Alert variant="danger" title="Could not load project users">
            {usersState.error}
            <button type="button" className="btn btn--ghost btn--xs alert__inline-action" onClick={() => loadUsers()}>
              Retry
            </button>
          </Alert>
        ) : usersState.loading && usersState.users.length === 0 ? (
          <LoadingState label="Loading project users…" compact />
        ) : usersState.users.length === 0 ? (
          <EmptyState
            compact
            icon="users"
            title="No project users yet"
            description="Register the first end user with the form above. Each project has its own isolated user pool."
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>User ID</th>
                  <th>Data</th>
                  <th>Registered</th>
                  <th>Active session</th>
                </tr>
              </thead>
              <tbody>
                {usersState.users.map((user) => {
                  const isActive = userSession?.user?.id === user.id;
                  return (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.email}</strong>
                      </td>
                      <td>
                        <span className="mono small">{user.id}</span>
                      </td>
                      <td>
                        <UserDataPreview data={user.data} />
                      </td>
                      <td title={formatDate(user.createdAt)}>
                        <span className="nowrap">{formatRelativeTime(user.createdAt)}</span>
                      </td>
                      <td>
                        {isActive ? (
                          <Badge tone="accent" dot>
                            current
                          </Badge>
                        ) : (
                          <span className="muted small">—</span>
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
    </div>
  );
}

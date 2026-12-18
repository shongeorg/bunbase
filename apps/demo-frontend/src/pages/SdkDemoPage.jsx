import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWorkspace } from "../features/workspaces/workspace.context";
import { createFreshClient, sdk } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatDate, formatTime, truncate } from "../lib/format";
import { stringifyPretty } from "../lib/json";
import {
  DEMO_COLLECTION,
  DEMO_REALTIME_PATH,
  mergeDemoRules,
} from "../lib/rules";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { CodeBlock } from "../components/ui/CodeBlock";
import { CopyButton } from "../components/ui/CopyButton";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { LoadingState, Spinner } from "../components/ui/Spinner";

function buildExampleCode(projectId, publicKey) {
  return `import { createClient } from "@bunbase/sdk";

// 1. Fresh, isolated client — no console session is reused.
const demo = createClient({ baseUrl: window.location.origin });
const projectId = "${projectId}";
const publicKey = "${publicKey}";

let session = null;
const project = demo.project(projectId, {
  apiKey: publicKey,
  token: () => session?.accessToken,
});

// 2. Authenticate a test project user (public key + email/password).
session = await project.auth.signUp({
  email: "sdk-demo-" + Date.now() + "@example.com",
  password: "DemoPass!123456",
  data: { name: "SDK Demo User" },
});

// 3. CRUD against the ${DEMO_COLLECTION} collection (Security Rules apply).
const docs = project.documents("${DEMO_COLLECTION}");
const created = await docs.create({
  data: {
    ownerId: session.user.id,
    title: "Hello from SDK Demo",
    count: 1,
    tags: ["sdk", "demo"],
  },
});
const loaded = await docs.get(created.id);
const updated = await docs.update(created.id, { count: 2 });

// 4. Realtime: connect, subscribe to a path and publish a value.
const ws = project.realtime.ws({ reconnect: true });
ws.onEvent((event) => {
  if (event.eventType === "realtime.updated") {
    console.log(event.eventType, event.data.value);
  }
});
await ws.connect();
await ws.subscribePath("${DEMO_REALTIME_PATH}");
await ws.set("${DEMO_REALTIME_PATH}", { status: "live", count: 1 });

// 5. Clean up.
await ws.delete("${DEMO_REALTIME_PATH}");
ws.disconnect();
await docs.delete(created.id);`;
}

export function SdkDemoPage() {
  const { selectedWorkspace, projects, loadingProjects, error: workspaceError, refreshProjects, clearError } = useWorkspace();
  const [searchParams] = useSearchParams();

  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [overviewState, setOverviewState] = useState({ loading: false, error: "", overview: null });
  const [steps, setSteps] = useState([]);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState("");
  const [summary, setSummary] = useState(null);

  const stepSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const wsCleanupRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      try {
        wsCleanupRef.current?.();
      } catch {
        // Ignore cleanup failures on unmount.
      }
      wsCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (projects.length === 0) {
      setSelectedProjectId("");
      return;
    }
    const queryId = searchParams.get("projectId");
    setSelectedProjectId((current) => {
      if (queryId && projects.some((project) => project.id === queryId)) return queryId;
      if (current && projects.some((project) => project.id === current)) return current;
      return projects[0].id;
    });
  }, [projects, searchParams]);

  const loadOverview = useCallback(async (projectId) => {
    if (!projectId) {
      setOverviewState({ loading: false, error: "", overview: null });
      return;
    }
    setOverviewState({ loading: true, error: "", overview: null });
    try {
      const overview = await sdk.projects.get(projectId);
      setOverviewState({ loading: false, error: "", overview });
    } catch (err) {
      setOverviewState({ loading: false, error: describeError(err, "Could not load project."), overview: null });
    }
  }, []);

  useEffect(() => {
    setSteps([]);
    setRunError("");
    setSummary(null);
    void loadOverview(selectedProjectId);
  }, [selectedProjectId, loadOverview]);

  const overview = overviewState.overview;
  const publicKey = overview?.publicKeys?.[0]?.key ?? null;
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;

  const exampleCode = useMemo(
    () => buildExampleCode(selectedProjectId || "<project-id>", publicKey || "<public-api-key>"),
    [selectedProjectId, publicKey],
  );

  async function executeStep(label, fn) {
    stepSeqRef.current += 1;
    const id = stepSeqRef.current;
    const startedAt = performance.now();
    if (mountedRef.current) {
      setSteps((prev) => [
        ...prev,
        { id, label, status: "running", durationMs: null, detail: null, startedAt: new Date().toISOString() },
      ]);
    }
    try {
      const detail = await fn();
      if (mountedRef.current) {
        setSteps((prev) =>
          prev.map((step) =>
            step.id === id
              ? {
                  ...step,
                  status: "ok",
                  durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
                  detail: detail ?? null,
                }
              : step,
          ),
        );
      }
      return detail;
    } catch (err) {
      if (mountedRef.current) {
        setSteps((prev) =>
          prev.map((step) =>
            step.id === id
              ? {
                  ...step,
                  status: "error",
                  durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
                  detail: describeError(err, "Step failed."),
                }
              : step,
          ),
        );
      }
      throw err;
    }
  }

  async function runDemo() {
    if (running || !selectedProjectId) return;
    if (!publicKey) {
      setRunError("This project has no active public key. Create one on the API Keys page and try again.");
      return;
    }

    setRunning(true);
    setRunError("");
    setSteps([]);
    setSummary(null);
    stepSeqRef.current = 0;

    const projectId = selectedProjectId;
    let session = null;
    let projectClient = null;
    let docs = null;
    let ws = null;
    let createdDoc = null;
    const results = { projectId, publicKey };

    try {
      // 1. Merge demo rules into the project draft and publish them through the SDK.
      await executeStep("Apply demo Security Rules (merge draft + publish)", async () => {
        const state = await sdk.rules.get(projectId);
        const merged = mergeDemoRules(state.draft ?? {});
        let latest = state;
        if (JSON.stringify(state.draft ?? {}) !== JSON.stringify(merged)) {
          latest = await sdk.rules.saveDraft(projectId, merged);
        }
        if (JSON.stringify(state.published ?? {}) !== JSON.stringify(merged)) {
          latest = await sdk.rules.publish(projectId);
        }
        return {
          publishedVersion: latest.version,
          collection: DEMO_COLLECTION,
          collectionRule: merged.collections[DEMO_COLLECTION],
          realtimeRule: merged.realtime["/sdk_demo/**"],
        };
      });

      // 2. Fresh client + test project user.
      await executeStep("Create isolated SDK client and sign up a test user", async () => {
        const fresh = createFreshClient();
        projectClient = fresh.project(projectId, {
          apiKey: publicKey,
          token: () => session?.accessToken,
        });
        const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const email = `sdk-demo-${suffix}@example.com`;
        const password = `DemoPass!${Math.random().toString(36).slice(2, 10)}`;
        session = await projectClient.auth.signUp({
          email,
          password,
          data: { name: "SDK Demo User", source: "console-sdk-demo" },
        });
        const me = await projectClient.auth.me(session.accessToken);
        results.userEmail = email;
        results.userId = session.user.id;
        results.tokenExpiresIn = session.expiresIn;
        return {
          baseUrl: fresh.baseUrl || window.location.origin,
          email,
          userId: session.user.id,
          tokenType: session.tokenType,
          expiresIn: session.expiresIn,
          verifiedMe: { id: me.id, email: me.email },
        };
      });

      // 3. Create document as the project user under published rules.
      await executeStep(`Create document in ${DEMO_COLLECTION}`, async () => {
        docs = projectClient.documents(DEMO_COLLECTION);
        createdDoc = await docs.create({
          data: {
            ownerId: session.user.id,
            title: "Hello from SDK Demo",
            count: 1,
            completed: false,
            tags: ["sdk", "demo"],
          },
        });
        results.documentId = createdDoc.id;
        return { id: createdDoc.id, version: createdDoc.version, data: createdDoc.data };
      });

      // 4. Read document + list with where filter.
      await executeStep("Read document and list own documents (where ownerId)", async () => {
        const loaded = await docs.get(createdDoc.id);
        const listed = await docs.list({ where: { ownerId: session.user.id }, limit: 5, order: "desc" });
        return {
          loadedId: loaded.id,
          loadedVersion: loaded.version,
          title: loaded.data.title,
          listedCount: listed.documents.length,
          listedIds: listed.documents.map((doc) => doc.id),
        };
      });

      // 5. Update (merge) document.
      await executeStep("Update document with docs.update()", async () => {
        const updated = await docs.update(createdDoc.id, {
          count: 2,
          completed: true,
          updatedBy: "sdk-demo",
        });
        results.updatedVersion = updated.version;
        return { id: updated.id, version: updated.version, data: updated.data };
      });

      // 6. Realtime WebSocket: connect, subscribe, set, await event.
      await executeStep(`Realtime WebSocket subscribe ${DEMO_REALTIME_PATH} + set value`, async () => {
        ws = projectClient.realtime.ws({ reconnect: false });
        wsCleanupRef.current = () => {
          try {
            ws?.destroy();
          } catch {
            // Ignore teardown errors.
          }
        };
        await ws.connect();

        let timer = null;
        let off = null;
        const eventPromise = new Promise((resolve, reject) => {
          timer = setTimeout(() => {
            off?.();
            reject(new Error(`Timed out waiting for realtime.updated on ${DEMO_REALTIME_PATH}`));
          }, 10000);
          off = ws.onEvent((event) => {
            if (
              event.eventType === "realtime.updated" &&
              event.data?.path === DEMO_REALTIME_PATH &&
              event.data?.value?.status === "live"
            ) {
              clearTimeout(timer);
              off?.();
              resolve(event);
            }
          });
        });

        try {
          const subscription = await ws.subscribePath(DEMO_REALTIME_PATH);
          const node = await ws.set(DEMO_REALTIME_PATH, {
            status: "live",
            count: 1,
            sentBy: session.user.email,
          });
          const event = await eventPromise;
          results.realtimeEventType = event.eventType;
          results.realtimeEventId = event.eventId;
          return {
            subscription: subscription.subscription,
            snapshotExists: subscription.snapshot?.exists ?? false,
            setVersion: node.version,
            setValue: node.value,
            deliveredEvent: {
              eventType: event.eventType,
              subscription: event.subscription,
              eventId: event.eventId,
              createdAt: event.createdAt,
              value: event.data?.value,
            },
          };
        } finally {
          if (timer) clearTimeout(timer);
          off?.();
        }
      });

      // 7. Cleanup: delete realtime node, unsubscribe/disconnect, delete document, verify 404.
      await executeStep("Delete realtime node and document, then close WebSocket", async () => {
        let nodeDeleted = false;
        if (ws) {
          try {
            await ws.delete(DEMO_REALTIME_PATH);
            nodeDeleted = true;
            await ws.unsubscribePath(DEMO_REALTIME_PATH);
          } finally {
            ws.disconnect();
            ws.destroy();
            ws = null;
            wsCleanupRef.current = null;
          }
        }
        await docs.delete(createdDoc.id);
        let readAfterDeleteCode = null;
        try {
          await docs.get(createdDoc.id);
          readAfterDeleteCode = "UNEXPECTED_SUCCESS";
        } catch (err) {
          readAfterDeleteCode = err?.code ?? "ERROR";
        }
        results.deletedDocumentId = createdDoc.id;
        results.readAfterDeleteCode = readAfterDeleteCode;
        return {
          realtimeNodeDeleted: nodeDeleted,
          deletedDocumentId: createdDoc.id,
          readAfterDelete: readAfterDeleteCode,
        };
      });

      results.realtimeNodeDeleted = true;
      if (mountedRef.current) setSummary(results);
    } catch (err) {
      if (mountedRef.current) setRunError(describeError(err, "SDK Demo failed."));
    } finally {
      if (ws) {
        try {
          ws.disconnect();
          ws.destroy();
        } catch {
          // Ignore teardown errors.
        }
        ws = null;
      }
      wsCleanupRef.current = null;
      if (mountedRef.current) setRunning(false);
    }
  }

  const hasProjects = projects.length > 0;
  const demoOk = Boolean(summary) && !runError && steps.length > 0 && steps.every((step) => step.status === "ok");

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="SDK Demo"
        title="React SDK Demo"
        description="A self-contained walkthrough of using @bunbase/sdk like a third-party app: fresh client, public key, project-user sign up, rule-protected CRUD, realtime subscription and cleanup — all through public SDK methods."
        actions={
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={runDemo}
            disabled={running || !selectedProjectId || !publicKey}
          >
            {running ? <Spinner size={16} /> : <Icon name="play" size={16} />}
            {running ? "Running demo…" : "Run SDK demo"}
          </button>
        }
      />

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

      {!selectedWorkspace ? (
        <div className="card card--padded">
          <EmptyState
            icon="layers"
            title="Create a workspace first"
            description="The SDK Demo runs against a project inside one of your workspaces."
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
      ) : !hasProjects ? (
        <div className="card card--padded">
          <EmptyState
            icon="folder"
            title="No projects in this workspace"
            description="Create a project first — the SDK Demo needs a project ID and public API key."
            action={
              <Link to="/app/projects" className="btn btn--primary">
                <Icon name="plus" size={15} />
                Create project
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <section className="card panel sdk-setup" aria-label="SDK Demo setup">
            <div className="sdk-setup__grid">
              <div className="field">
                <label className="field-label" htmlFor="sdk-demo-project">
                  Project
                </label>
                <select
                  id="sdk-demo-project"
                  className="select"
                  value={selectedProjectId}
                  onChange={(event) => setSelectedProjectId(event.target.value)}
                  disabled={running}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name} · {project.id}
                    </option>
                  ))}
                </select>
                <p className="field-hint">
                  Workspace: {selectedWorkspace.name}. Runs against <code className="mono">{DEMO_COLLECTION}</code> and{" "}
                  <code className="mono">{DEMO_REALTIME_PATH}</code>.
                </p>
              </div>
              <div className="sdk-setup__details">
                {overviewState.loading ? (
                  <LoadingState label="Loading project details…" compact />
                ) : overviewState.error ? (
                  <Alert variant="danger">{overviewState.error}</Alert>
                ) : overview ? (
                  <dl className="detail-grid detail-grid--compact">
                    <div>
                      <dt>Project</dt>
                      <dd>
                        <strong>{overview.name}</strong>{" "}
                        <Badge tone={overview.status === "active" ? "success" : "warning"} dot>
                          {overview.status}
                        </Badge>
                      </dd>
                    </div>
                    <div>
                      <dt>Public API key</dt>
                      <dd>
                        {publicKey ? (
                          <span className="key-inline">
                            <code className="mono small">{truncate(publicKey, 30)}</code>
                            <CopyButton value={publicKey} label="Copy" className="btn btn--ghost btn--xs" />
                          </span>
                        ) : (
                          <Badge tone="warning">No active public key</Badge>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Documents</dt>
                      <dd>{overview.stats.documents}</dd>
                    </div>
                    <div>
                      <dt>Created</dt>
                      <dd>{formatDate(overview.createdAt)}</dd>
                    </div>
                  </dl>
                ) : null}
              </div>
            </div>
            <Alert variant="info" title="What the run does">
              It merges <code>sdk_demo</code> and <code>/sdk_demo/**</code> rules into the project draft while preserving existing rules,
              publishes the merged draft (owner SDK call), then uses a brand-new SDK client with the public key to sign up a temporary
              project user, run create/read/update/delete, and exercise a real WebSocket subscription. The demo document and realtime node
              are deleted afterward; the test user and rules stay.
            </Alert>
          </section>

          {runError ? (
            <Alert variant="danger" title="SDK Demo failed" data-testid="sdk-demo-error">
              {runError}
            </Alert>
          ) : null}

          {!publicKey && !overviewState.loading && !overviewState.error ? (
            <Alert variant="warning" title="Public API key required">
              Create a public key for this project on the{" "}
              <Link to={`/app/projects/${selectedProjectId}/api-keys`} className="text-link">
                API Keys
              </Link>{" "}
              page before running the SDK Demo.
            </Alert>
          ) : null}

          <div className="sdk-grid">
            <section className="card panel" aria-label="SDK Demo execution">
              <header className="panel__header">
                <div>
                  <h2>Execution result</h2>
                  <p className="muted small">Live log of every SDK call in the run · newest step at the bottom</p>
                </div>
                <div className="row gap-xs">
                  <Badge tone={running ? "warning" : demoOk ? "success" : summary ? "danger" : "neutral"} dot>
                    {running ? "running" : demoOk ? "passed" : summary ? "failed" : "idle"}
                  </Badge>
                  <Badge tone="neutral">{steps.length} steps</Badge>
                </div>
              </header>

              {summary && demoOk ? (
                <div className="sdk-summary" data-testid="sdk-demo-summary">
                  <div className="sdk-summary__head">
                    <span className="sdk-summary__icon" aria-hidden="true">
                      <Icon name="check" size={20} />
                    </span>
                    <div>
                      <strong>SDK Demo completed successfully</strong>
                      <p className="small muted">
                        Fresh client → test user → CRUD → WebSocket event → cleanup, all through @bunbase/sdk.
                      </p>
                    </div>
                  </div>
                  <dl className="detail-grid detail-grid--compact">
                    <div>
                      <dt>Test user</dt>
                      <dd className="mono small" data-testid="sdk-demo-user">
                        {summary.userEmail}
                      </dd>
                    </div>
                    <div>
                      <dt>Document</dt>
                      <dd>
                        <code className="mono small">{summary.documentId}</code> · created, read, updated v{summary.updatedVersion}, deleted
                      </dd>
                    </div>
                    <div>
                      <dt>Realtime event</dt>
                      <dd>
                        <Badge tone="accent">{summary.realtimeEventType}</Badge> delivered for{" "}
                        <code className="mono small">{DEMO_REALTIME_PATH}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>After delete</dt>
                      <dd>
                        <code className="mono small">{summary.deletedDocumentId}</code> → read returns{" "}
                        <Badge tone="neutral" data-testid="sdk-demo-after-delete">
                          {summary.readAfterDeleteCode ?? "DOCUMENT_NOT_FOUND"}
                        </Badge>
                      </dd>
                    </div>
                  </dl>
                </div>
              ) : null}

              {steps.length === 0 && !running ? (
                <EmptyState
                  icon="code"
                  title={runError ? "No steps recorded" : "Ready to run"}
                  description={
                    runError
                      ? "Fix the problem above and run the demo again."
                      : "Press “Run SDK demo” to execute the full scenario against the selected project. Each step appears here with duration and JSON details."
                  }
                />
              ) : (
                <ol className="sdk-log" data-testid="sdk-demo-log" aria-live="polite">
                  {steps.map((step, index) => (
                    <li
                      key={step.id}
                      className={`sdk-step sdk-step--${step.status}`}
                      data-testid="sdk-demo-step"
                      data-status={step.status}
                    >
                      <div className="sdk-step__head">
                        <span className="sdk-step__index">{index + 1}</span>
                        <span className="sdk-step__icon" aria-hidden="true">
                          {step.status === "running" ? (
                            <Spinner size={15} />
                          ) : (
                            <Icon name={step.status === "ok" ? "check" : "x"} size={15} />
                          )}
                        </span>
                        <span className="sdk-step__label">{step.label}</span>
                        {step.status === "running" ? (
                          <Badge tone="warning">running</Badge>
                        ) : step.status === "ok" ? (
                          <Badge tone="success">{step.durationMs?.toFixed(1)} ms</Badge>
                        ) : (
                          <Badge tone="danger">failed after {step.durationMs?.toFixed(1)} ms</Badge>
                        )}
                      </div>
                      {step.detail !== null && step.detail !== undefined ? (
                        <pre className="sdk-step__detail" tabIndex={0}>
                          <code>
                            {typeof step.detail === "string" ? step.detail : stringifyPretty(step.detail)}
                          </code>
                        </pre>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <div className="sdk-side">
              <section className="card panel" aria-label="SDK Demo example code">
                <header className="panel__header">
                  <div>
                    <h2>Example code</h2>
                    <p className="muted small">What a third-party app writes with @bunbase/sdk.</p>
                  </div>
                  <CopyButton value={exampleCode} label="Copy code" className="btn btn--secondary btn--xs" />
                </header>
                <CodeBlock title="sdk-demo.js" language="javascript" code={exampleCode} />
              </section>

              <section className="card panel sdk-facts" aria-label="SDK Demo notes">
                <header className="panel__header">
                  <div>
                    <h2>Isolation notes</h2>
                  </div>
                </header>
                <ul className="fact-list">
                  <li>
                    <Icon name="check" size={15} />
                    <span>
                      The demo uses a <strong>fresh</strong> <code>createClient()</code> instance, not the console&apos;s signed-in client.
                    </span>
                  </li>
                  <li>
                    <Icon name="check" size={15} />
                    <span>
                      Only the public API key and project-user JWTs issued during the run are used — no platform owner token touches
                      data-plane calls.
                    </span>
                  </li>
                  <li>
                    <Icon name="check" size={15} />
                    <span>
                      CRUD and WebSocket writes are enforced by the published rules for <code>sdk_demo</code> and{" "}
                      <code>/sdk_demo/**</code>.
                    </span>
                  </li>
                  <li>
                    <Icon name="check" size={15} />
                    <span>
                      Existing rules are preserved; only the demo collection/path rules are merged and republished. Runs are visible in{" "}
                      <Link to={`/app/projects/${selectedProjectId}/database`} className="text-link">
                        Database
                      </Link>{" "}
                      and{" "}
                      <Link to={`/app/projects/${selectedProjectId}/usage`} className="text-link">
                        Usage
                      </Link>
                      .
                    </span>
                  </li>
                </ul>
                {steps.some((step) => step.status === "ok") ? (
                  <p className="muted small">
                    Last run at {formatTime(steps[steps.length - 1]?.startedAt ?? new Date().toISOString())} ·{" "}
                    {selectedProject?.name ?? "project"}
                  </p>
                ) : null}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

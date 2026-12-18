import { useCallback, useEffect, useMemo, useState } from "react";
import { useProject } from "../features/projects/project.context";
import { sdk } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatDate, formatRelativeTime } from "../lib/format";
import { parseJsonObject, parseJsonValue, stringifyPretty } from "../lib/json";
import { RULES_TEMPLATE, describeRulesState } from "../lib/rules";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { CodeBlock } from "../components/ui/CodeBlock";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { LoadingState, Spinner } from "../components/ui/Spinner";

const COLLECTION_ACTIONS = ["read", "create", "update", "delete"];
const REALTIME_ACTIONS = ["read", "write"];

const TEST_SOURCES = [
  { value: "editor", label: "Editor content (unsaved changes included)" },
  { value: "draft", label: "Saved draft (useDraft: true)" },
  { value: "published", label: "Published rules (useDraft: false)" },
];

const DEFAULT_DOCUMENT = `{
  "ownerId": "user_demo",
  "title": "Hello BunBase"
}`;

const DEFAULT_REQUEST_DATA = `{
  "ownerId": "user_demo",
  "title": "New post"
}`;

export function SecurityRulesPage() {
  const { projectId } = useProject();

  const [state, setState] = useState({ loading: true, error: "", rules: null });
  const [draftText, setDraftText] = useState("");
  const [baseline, setBaseline] = useState("");
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const [target, setTarget] = useState("collection");
  const [collection, setCollection] = useState("posts");
  const [path, setPath] = useState("/rooms/room_1");
  const [action, setAction] = useState("read");
  const [authMode, setAuthMode] = useState("authenticated");
  const [uid, setUid] = useState("user_demo");
  const [email, setEmail] = useState("demo@example.com");
  const [documentText, setDocumentText] = useState(DEFAULT_DOCUMENT);
  const [requestDataText, setRequestDataText] = useState(DEFAULT_REQUEST_DATA);
  const [source, setSource] = useState("editor");
  const [testError, setTestError] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testMeta, setTestMeta] = useState(null);

  const applyRulesState = useCallback((rules, { resetEditor = true } = {}) => {
    setState({ loading: false, error: "", rules });
    if (resetEditor) {
      const nextText = stringifyPretty(rules.draft ?? {});
      setDraftText(nextText);
      setBaseline(nextText);
    }
  }, []);

  const loadRules = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: "" }));
    try {
      const rules = await sdk.rules.get(projectId);
      applyRulesState(rules);
    } catch (err) {
      setState({ loading: false, error: describeError(err, "Could not load security rules."), rules: null });
    }
  }, [projectId, applyRulesState]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const dirty = draftText !== baseline;
  const summary = useMemo(() => describeRulesState(state.rules), [state.rules]);
  const actions = target === "collection" ? COLLECTION_ACTIONS : REALTIME_ACTIONS;

  function clearMessages() {
    setActionError("");
    setNotice("");
  }

  function handleTargetChange(nextTarget) {
    setTarget(nextTarget);
    setAction("read");
    setTestResult(null);
    setTestError("");
  }

  function handleFormat() {
    const parsed = parseJsonObject(draftText, { label: "Rules JSON" });
    if (!parsed.ok) {
      setActionError(parsed.error);
      setNotice("");
      return;
    }
    setDraftText(stringifyPretty(parsed.value));
    setActionError("");
  }

  async function handleSave() {
    clearMessages();
    const parsed = parseJsonObject(draftText, { label: "Rules JSON" });
    if (!parsed.ok) {
      setActionError(parsed.error);
      return;
    }
    setBusy("save");
    try {
      const next = await sdk.rules.saveDraft(projectId, parsed.value);
      applyRulesState(next);
      setNotice(`Draft saved. Published version is still v${next.version}.`);
    } catch (err) {
      setActionError(describeError(err, "Could not save rules draft."));
    } finally {
      setBusy("");
    }
  }

  async function handlePublish() {
    clearMessages();
    const parsed = parseJsonObject(draftText, { label: "Rules JSON" });
    if (!parsed.ok) {
      setActionError(parsed.error);
      return;
    }
    setBusy("publish");
    try {
      let latest = state.rules;
      if (dirty || JSON.stringify((latest?.draft ?? null)) !== JSON.stringify(parsed.value)) {
        latest = await sdk.rules.saveDraft(projectId, parsed.value);
        applyRulesState(latest);
      }
      const published = await sdk.rules.publish(projectId);
      applyRulesState(published);
      setNotice(`Rules validated and published as v${published.version}. New data-plane requests use them immediately.`);
    } catch (err) {
      setActionError(describeError(err, "Could not publish rules."));
    } finally {
      setBusy("");
    }
  }

  function resetToSavedDraft() {
    clearMessages();
    const nextText = stringifyPretty(state.rules?.draft ?? {});
    setDraftText(nextText);
    setBaseline(nextText);
  }

  function loadTemplate() {
    clearMessages();
    setDraftText(RULES_TEMPLATE);
  }

  async function handleTest(event) {
    event.preventDefault();
    setTestError("");
    setTestResult(null);
    setTestMeta(null);

    let rulesOverride;
    if (source === "editor") {
      const parsedRules = parseJsonObject(draftText, { label: "Rules JSON" });
      if (!parsedRules.ok) {
        setTestError(parsedRules.error);
        return;
      }
      rulesOverride = parsedRules.value;
    }

    const payload = {
      action,
      auth: authMode === "anonymous" ? null : { uid: uid.trim() || "user_demo", email: email.trim() || undefined },
    };
    if (source === "editor") payload.rules = rulesOverride;
    else payload.useDraft = source === "draft";

    if (target === "collection") {
      if (!collection.trim()) {
        setTestError("Enter a collection name to evaluate collection rules.");
        return;
      }
      payload.collection = collection.trim();
    } else {
      if (!path.trim()) {
        setTestError("Enter a realtime path to evaluate realtime rules.");
        return;
      }
      payload.path = path.trim();
    }

    if (documentText.trim()) {
      const parsedDocument = parseJsonValue(documentText, { label: "Document JSON" });
      if (!parsedDocument.ok) {
        setTestError(parsedDocument.error);
        return;
      }
      payload.document = parsedDocument.value;
    }
    if (requestDataText.trim()) {
      const parsedRequest = parseJsonValue(requestDataText, { label: "Request data JSON" });
      if (!parsedRequest.ok) {
        setTestError(parsedRequest.error);
        return;
      }
      payload.requestData = parsedRequest.value;
    }

    setTesting(true);
    try {
      const result = await sdk.rules.test(projectId, payload);
      setTestResult(result);
      setTestMeta({
        target: target === "collection" ? `collection:${payload.collection}` : `path:${payload.path}`,
        auth: payload.auth ? `uid=${payload.auth.uid}` : "anonymous",
        source,
      });
    } catch (err) {
      setTestError(describeError(err, "Could not evaluate rules."));
    } finally {
      setTesting(false);
    }
  }

  if (state.loading && !state.rules) {
    return (
      <div className="card card--padded">
        <LoadingState label="Loading security rules…" />
      </div>
    );
  }

  if (state.error && !state.rules) {
    return (
      <div className="page-stack">
        <PageHeader eyebrow="Security Rules" title="Security Rules" />
        <Alert variant="danger" title="Could not load rules">
          {state.error}
          <button type="button" className="btn btn--ghost btn--xs alert__inline-action" onClick={() => loadRules()}>
            Retry
          </button>
        </Alert>
      </div>
    );
  }

  const published = state.rules?.published;
  const hasPublishedRules = published && typeof published === "object" && Object.keys(published).length > 0;

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Security Rules"
        title="Security Rules Playground"
        description="Edit, validate, publish and simulate access rules. Data-plane requests are evaluated by the backend lexer/parser/AST engine against published rules only — never with eval(). Unmatched paths are denied by default."
        actions={
          <>
            <button type="button" className="btn btn--secondary" onClick={() => loadRules()} disabled={Boolean(busy)}>
              <Icon name="refresh" size={15} />
              Reload
            </button>
            <button type="button" className="btn btn--secondary" onClick={handleSave} disabled={Boolean(busy) || !dirty}>
              {busy === "save" ? <Spinner size={15} /> : null}
              Save draft
            </button>
            <button type="button" className="btn btn--primary" onClick={handlePublish} disabled={Boolean(busy)}>
              {busy === "publish" ? <Spinner size={15} /> : <Icon name="zap" size={15} />}
              Publish
            </button>
          </>
        }
      >
        <div className="page-header__meta">
          <Badge tone={hasPublishedRules ? "success" : "neutral"} dot>
            Published v{summary.version}
          </Badge>
          <Badge tone={dirty ? "warning" : "neutral"} dot>
            {dirty ? "Unsaved editor changes" : "Editor matches saved draft"}
          </Badge>
          {state.rules?.publishedAt ? (
            <span className="muted small" title={formatDate(state.rules.publishedAt)}>
              Published {formatRelativeTime(state.rules.publishedAt)}
            </span>
          ) : (
            <span className="muted small">Never published — data-plane traffic is currently denied by default</span>
          )}
        </div>
      </PageHeader>

      {actionError ? (
        <Alert variant="danger" title="Rules request failed">
          {actionError}
        </Alert>
      ) : null}
      {notice ? (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
        </Alert>
      ) : null}

      <div className="rules-grid">
        <section className="card panel rules-editor" aria-label="Rules editor">
          <header className="panel__header">
            <div>
              <h2>Rules editor</h2>
              <p className="muted small">Draft rules are stored per project. Publish promotes the validated draft to published_rules.</p>
            </div>
            <Badge tone={dirty ? "warning" : "neutral"}>{dirty ? "modified" : "saved"}</Badge>
          </header>

          <div className="rules-editor__toolbar">
            <span className="field-hint">Collections: read / create / update / delete · Realtime: read / write</span>
            <div className="row gap-xs">
              <button type="button" className="btn btn--ghost btn--xs" onClick={handleFormat}>
                Format JSON
              </button>
              <button type="button" className="btn btn--ghost btn--xs" onClick={loadTemplate}>
                Load template
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--xs"
                onClick={resetToSavedDraft}
                disabled={!dirty}
              >
                Discard changes
              </button>
            </div>
          </div>

          <label className="sr-only" htmlFor="rules-json">
            Security rules JSON
          </label>
          <textarea
            id="rules-json"
            className="textarea textarea--code rules-editor__textarea"
            value={draftText}
            onChange={(event) => {
              setDraftText(event.target.value);
              if (actionError) setActionError("");
              if (notice) setNotice("");
            }}
            spellCheck="false"
            autoCapitalize="off"
            autoCorrect="off"
            rows={24}
            aria-label="Security rules JSON"
          />

          <div className="rules-editor__examples">
            <p className="field-label">Rule fields</p>
            <div className="table-wrap">
              <table className="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Meaning</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="mono">collections.&lt;name&gt;</td>
                    <td>
                      Actions <code>read</code>, <code>create</code>, <code>update</code>, <code>delete</code>. Context:
                      <code> auth</code>, <code> document</code>, <code> request.data</code>.
                    </td>
                  </tr>
                  <tr>
                    <td className="mono">realtime.&lt;path&gt;</td>
                    <td>
                      Paths support wildcards such as <code>/rooms/**</code>. Actions <code>read</code>, <code>write</code>.
                    </td>
                  </tr>
                  <tr>
                    <td className="mono">default</td>
                    <td>No matching rule or empty expression denies access.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <details className="rules-published">
            <summary>
              <Icon name="chevronRight" size={15} />
              Published rules snapshot (v{summary.version})
            </summary>
            {hasPublishedRules ? (
              <CodeBlock title="published_rules" language="json" code={published} />
            ) : (
              <EmptyState
                compact
                icon="shield"
                title="Nothing published yet"
                description="Save a draft and press Publish. Until then every public-key request is denied."
              />
            )}
          </details>
        </section>

        <section className="card panel rules-tester" aria-label="Test rules">
          <header className="panel__header">
            <div>
              <h2>Test rules</h2>
              <p className="muted small">Simulate authenticated and anonymous requests without touching real data.</p>
            </div>
            <Badge tone="accent">sandbox</Badge>
          </header>

          <form className="form-stack" onSubmit={handleTest} noValidate>
            <div className="field">
              <label className="field-label" htmlFor="test-source">
                Evaluate against
              </label>
              <select
                id="test-source"
                className="select"
                value={source}
                onChange={(event) => {
                  setSource(event.target.value);
                  setTestResult(null);
                  setTestError("");
                }}
              >
                {TEST_SOURCES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-row">
              <div className="field">
                <span className="field-label">Rule family</span>
                <div className="segmented" role="group" aria-label="Rule family">
                  <button
                    type="button"
                    className={`segmented__btn ${target === "collection" ? "is-active" : ""}`.trim()}
                    onClick={() => handleTargetChange("collection")}
                    aria-pressed={target === "collection"}
                  >
                    Collection
                  </button>
                  <button
                    type="button"
                    className={`segmented__btn ${target === "realtime" ? "is-active" : ""}`.trim()}
                    onClick={() => handleTargetChange("realtime")}
                    aria-pressed={target === "realtime"}
                  >
                    Realtime
                  </button>
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="test-action">
                  Action
                </label>
                <select
                  id="test-action"
                  className="select"
                  value={action}
                  onChange={(event) => setAction(event.target.value)}
                >
                  {actions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {target === "collection" ? (
              <div className="field">
                <label className="field-label" htmlFor="test-collection">
                  Collection
                </label>
                <input
                  id="test-collection"
                  className="input mono"
                  value={collection}
                  onChange={(event) => setCollection(event.target.value)}
                  placeholder="posts"
                  spellCheck="false"
                />
              </div>
            ) : (
              <div className="field">
                <label className="field-label" htmlFor="test-path">
                  Realtime path
                </label>
                <input
                  id="test-path"
                  className="input mono"
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                  placeholder="/rooms/room_1"
                  spellCheck="false"
                />
                <p className="field-hint">Paths are matched against realtime rules such as /rooms/** .</p>
              </div>
            )}

            <fieldset className="fieldset">
              <legend className="field-label">Simulated identity</legend>
              <div className="radio-row">
                <label className="radio-card">
                  <input
                    type="radio"
                    name="auth-mode"
                    value="authenticated"
                    checked={authMode === "authenticated"}
                    onChange={() => setAuthMode("authenticated")}
                  />
                  <span>
                    <strong>Authenticated user</strong>
                    <span className="muted small">auth = {"{ uid, email }"}</span>
                  </span>
                </label>
                <label className="radio-card">
                  <input
                    type="radio"
                    name="auth-mode"
                    value="anonymous"
                    checked={authMode === "anonymous"}
                    onChange={() => setAuthMode("anonymous")}
                  />
                  <span>
                    <strong>Anonymous</strong>
                    <span className="muted small">auth = null</span>
                  </span>
                </label>
              </div>
              {authMode === "authenticated" ? (
                <div className="field-row">
                  <div className="field">
                    <label className="field-label" htmlFor="test-uid">
                      auth.uid
                    </label>
                    <input
                      id="test-uid"
                      className="input mono"
                      value={uid}
                      onChange={(event) => setUid(event.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="test-email">
                      auth.email
                    </label>
                    <input
                      id="test-email"
                      className="input"
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                    />
                  </div>
                </div>
              ) : null}
            </fieldset>

            <div className="field">
              <label className="field-label" htmlFor="test-document">
                document <span className="field-optional">(JSON, optional)</span>
              </label>
              <textarea
                id="test-document"
                className="textarea textarea--code"
                rows={4}
                value={documentText}
                onChange={(event) => setDocumentText(event.target.value)}
                spellCheck="false"
              />
              <p className="field-hint">Used by update/delete rules, e.g. auth.uid == document.ownerId.</p>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="test-request-data">
                request.data <span className="field-optional">(JSON, optional)</span>
              </label>
              <textarea
                id="test-request-data"
                className="textarea textarea--code"
                rows={4}
                value={requestDataText}
                onChange={(event) => setRequestDataText(event.target.value)}
                spellCheck="false"
              />
            </div>

            {testError ? (
              <Alert variant="danger" title="Rule test failed">
                {testError}
              </Alert>
            ) : null}

            <button type="submit" className="btn btn--primary" disabled={testing}>
              {testing ? <Spinner size={15} /> : <Icon name="play" size={15} />}
              {testing ? "Evaluating…" : "Run test"}
            </button>
          </form>

          {testResult ? (
            <div
              className={`rule-result ${testResult.allowed ? "rule-result--allow" : "rule-result--deny"}`}
              data-testid="rule-test-result"
              role="status"
            >
              <div className="rule-result__head">
                <span className="rule-result__icon" aria-hidden="true">
                  <Icon name={testResult.allowed ? "check" : "x"} size={18} />
                </span>
                <div>
                  <strong data-testid="rule-test-decision">
                    {testResult.allowed ? "ALLOWED" : "DENIED"}
                  </strong>
                  <p className="small muted">
                    {testResult.action} · {testResult.evaluated} · {testMeta?.target} · {testMeta?.auth}
                  </p>
                </div>
                <Badge tone={testResult.allowed ? "success" : "danger"}>{testResult.allowed ? "allow" : "deny"}</Badge>
              </div>
              <div className="rule-result__reason">
                <span className="field-label">Reason</span>
                <code data-testid="rule-test-reason">{testResult.reason}</code>
              </div>
            </div>
          ) : (
            <p className="muted small rules-tester__hint">
              The result shows allow/deny, the evaluated family and the exact backend reason string.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

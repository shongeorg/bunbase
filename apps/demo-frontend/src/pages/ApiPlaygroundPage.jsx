import { useEffect, useMemo, useRef, useState } from "react";
import { useOptionalProject } from "../features/projects/project.context";
import { sdk } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatTime, truncate } from "../lib/format";
import { parseJsonValue, stringifyPretty } from "../lib/json";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { CodeBlock } from "../components/ui/CodeBlock";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { Spinner } from "../components/ui/Spinner";

const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"];
const METHODS_WITH_BODY = new Set(["POST", "PATCH", "PUT", "DELETE"]);

let headerRowCounter = 0;
function newHeaderRow(key = "", value = "") {
  headerRowCounter += 1;
  return { id: `hdr-${headerRowCounter}`, key, value };
}

let historyCounter = 0;
function nextHistoryId() {
  historyCounter += 1;
  return `hist-${Date.now()}-${historyCounter}`;
}

function statusTone(status) {
  if (!status) return "neutral";
  if (status >= 500) return "danger";
  if (status >= 400) return "warning";
  if (status >= 300) return "blue";
  return "success";
}

function statusHint(status, body) {
  const code = body && typeof body === "object" ? body.error?.code : null;
  if (status === 401) {
    return "401 Unauthorized — attach the platform bearer token or provide a valid x-api-key / project-user JWT.";
  }
  if (status === 403) {
    return `403 Forbidden — the request reached BunBase but was denied${code ? ` (${code})` : ""}. With a public key, Security Rules and JWTs decide access.`;
  }
  return null;
}

function bytesLength(text) {
  try {
    return new TextEncoder().encode(text ?? "").length;
  } catch {
    return String(text ?? "").length;
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function ApiPlaygroundPage() {
  const projectCtx = useOptionalProject();
  const projectId = projectCtx?.projectId ?? null;
  const publicKey = projectCtx?.publicKey ?? null;

  const defaultUrl = useMemo(
    () => (projectId ? `/v1/projects/${projectId}/collections` : "/v1/workspaces"),
    [projectId],
  );

  const presets = useMemo(() => {
    const base = [
      { label: "GET /health (no auth)", method: "GET", url: "/health", auth: false, headers: [], body: "" },
      { label: "GET /v1/auth/me (bearer)", method: "GET", url: "/v1/auth/me", auth: true, headers: [], body: "" },
    ];
    if (projectId) {
      return [
        ...base,
        {
          label: "GET project overview",
          method: "GET",
          url: `/v1/projects/${projectId}`,
          auth: true,
          headers: [],
          body: "",
        },
        {
          label: "GET collections",
          method: "GET",
          url: `/v1/projects/${projectId}/collections`,
          auth: true,
          headers: [],
          body: "",
        },
        {
          label: "POST collection",
          method: "POST",
          url: `/v1/projects/${projectId}/collections`,
          auth: true,
          headers: [],
          body: '{\n  "name": "posts"\n}',
        },
        {
          label: "GET security rules",
          method: "GET",
          url: `/v1/projects/${projectId}/rules`,
          auth: true,
          headers: [],
          body: "",
        },
        {
          label: "POST rule test",
          method: "POST",
          url: `/v1/projects/${projectId}/rules/test`,
          auth: true,
          headers: [],
          body: '{\n  "action": "read",\n  "collection": "posts",\n  "auth": null\n}',
        },
        {
          label: "GET API keys",
          method: "GET",
          url: `/v1/projects/${projectId}/api-keys`,
          auth: true,
          headers: [],
          body: "",
        },
        {
          label: "GET analytics overview",
          method: "GET",
          url: `/v1/projects/${projectId}/analytics/overview?window=15m`,
          auth: true,
          headers: [],
          body: "",
        },
        {
          label: "GET project users",
          method: "GET",
          url: `/v1/projects/${projectId}/auth/users`,
          auth: true,
          headers: [],
          body: "",
        },
        ...(publicKey
          ? [
              {
                label: "GET documents with public key",
                method: "GET",
                url: `/v1/projects/${projectId}/collections/posts/documents?limit=10`,
                auth: false,
                headers: [{ key: "x-api-key", value: publicKey }],
                body: "",
              },
            ]
          : []),
      ];
    }
    return [
      ...base,
      { label: "GET workspaces", method: "GET", url: "/v1/workspaces", auth: true, headers: [], body: "" },
      {
        label: "POST workspace",
        method: "POST",
        url: "/v1/workspaces",
        auth: true,
        headers: [],
        body: '{\n  "name": "My workspace"\n}',
      },
    ];
  }, [projectId, publicKey]);

  const [method, setMethod] = useState("GET");
  const [url, setUrl] = useState(defaultUrl);
  const [attachToken, setAttachToken] = useState(true);
  const [headers, setHeaders] = useState(() => [newHeaderRow("Accept", "application/json")]);
  const [bodyText, setBodyText] = useState("");

  const [sending, setSending] = useState(false);
  const [requestError, setRequestError] = useState("");
  const [response, setResponse] = useState(null);
  const [responseTab, setResponseTab] = useState("body");
  const [history, setHistory] = useState([]);
  const [presetIndex, setPresetIndex] = useState("");

  const seqRef = useRef(0);

  useEffect(() => {
    seqRef.current += 1;
    setMethod("GET");
    setUrl(defaultUrl);
    setAttachToken(true);
    setHeaders([newHeaderRow("Accept", "application/json")]);
    setBodyText("");
    setResponse(null);
    setRequestError("");
    setSending(false);
    setPresetIndex("");
  }, [defaultUrl, projectId]);

  function applyPreset(indexValue) {
    setPresetIndex(indexValue);
    if (indexValue === "") return;
    const preset = presets[Number(indexValue)];
    if (!preset) return;
    setMethod(preset.method);
    setUrl(preset.url);
    setAttachToken(preset.auth);
    setHeaders(
      preset.headers.length > 0
        ? preset.headers.map((header) => newHeaderRow(header.key, header.value))
        : [newHeaderRow("Accept", "application/json")],
    );
    setBodyText(preset.body);
    setRequestError("");
    setResponse(null);
  }

  function updateHeader(id, field, value) {
    setHeaders((prev) => prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  }

  function removeHeader(id) {
    setHeaders((prev) => prev.filter((row) => row.id !== id));
  }

  function addHeader() {
    setHeaders((prev) => [...prev, newHeaderRow()]);
  }

  function loadHistoryEntry(entry) {
    setMethod(entry.method);
    setUrl(entry.url);
    setAttachToken(entry.auth);
    setHeaders(
      entry.headers.length > 0
        ? entry.headers.map((header) => newHeaderRow(header.key, header.value))
        : [newHeaderRow()],
    );
    setBodyText(entry.bodyText);
    setResponse(entry.response);
    setResponseTab("body");
    setRequestError("");
  }

  async function handleSend(event) {
    event?.preventDefault?.();
    setRequestError("");
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setRequestError("Enter a request URL or path, for example /v1/workspaces.");
      return;
    }
    const target = /^https?:\/\//i.test(trimmedUrl)
      ? trimmedUrl
      : trimmedUrl.startsWith("/")
        ? trimmedUrl
        : `/${trimmedUrl}`;

    const headerObject = {};
    for (const row of headers) {
      const key = row.key.trim();
      const value = row.value;
      if (!key && !value.trim()) continue;
      if (!key) {
        setRequestError("Every header value needs a header name.");
        return;
      }
      headerObject[key] = value;
    }

    let parsedBody;
    const canHaveBody = METHODS_WITH_BODY.has(method);
    if (canHaveBody && bodyText.trim()) {
      const parsed = parseJsonValue(bodyText, { label: "Request body" });
      if (!parsed.ok) {
        setRequestError(parsed.error);
        return;
      }
      parsedBody = parsed.value;
    }

    const seq = ++seqRef.current;
    setSending(true);
    const startedAt = new Date().toISOString();
    try {
      const result = await sdk.raw(target, {
        method,
        headers: headerObject,
        ...(parsedBody !== undefined ? { body: parsedBody } : {}),
        auth: attachToken,
      });
      if (seq !== seqRef.current) return;
      setResponse(result);
      setResponseTab("body");
      const entry = {
        id: nextHistoryId(),
        at: startedAt,
        method,
        url: target,
        auth: attachToken,
        headers: Object.entries(headerObject).map(([key, value]) => ({ key, value })),
        bodyText: canHaveBody ? bodyText : "",
        status: result.status,
        statusText: result.statusText,
        ok: result.ok,
        durationMs: result.durationMs,
        response: result,
      };
      setHistory((prev) => [entry, ...prev].slice(0, 20));
    } catch (err) {
      if (seq !== seqRef.current) return;
      setResponse(null);
      setRequestError(describeError(err, "Request failed before receiving an HTTP response."));
    } finally {
      if (seq === seqRef.current) setSending(false);
    }
  }

  const hint = response ? statusHint(response.status, response.body) : null;
  const hasJsonBody = response && response.body !== null && typeof response.body === "object";
  const responseBodyText = response
    ? hasJsonBody
      ? stringifyPretty(response.body)
      : response.text || "(empty body)"
    : "";
  const responseHeaderEntries = response ? Object.entries(response.headers) : [];

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="API Playground"
        title="HTTP Playground"
        description="Postman-style client for the real BunBase gateway. Requests are sent through the @bunbase/sdk raw() helper; responses show status, headers, body and duration. History is kept in memory only."
      >
        <div className="page-header__meta">
          {projectId ? (
            <Badge tone="accent" dot>
              project scope · {projectId}
            </Badge>
          ) : (
            <Badge tone="neutral" dot>
              workspace scope
            </Badge>
          )}
          <Badge tone={sdk.isAuthenticated() ? "success" : "warning"} dot>
            {sdk.isAuthenticated() ? "platform bearer token in SDK memory" : "not signed in"}
          </Badge>
        </div>
      </PageHeader>

      {!projectId ? (
        <Alert variant="info">
          Tip: open a project and use its <strong>API Playground</strong> tab for project-scoped presets (collections, rules, analytics,
          public-key data requests). Requests sent here use the same gateway and SDK.
        </Alert>
      ) : null}

      <div className="playground-grid">
        <section className="card panel playground-request" aria-label="Request builder">
          <header className="panel__header">
            <div>
              <h2>Request</h2>
              <p className="muted small">Paths resolve against the BunBase API base URL through the SDK.</p>
            </div>
            <div className="field field--inline">
              <label className="sr-only" htmlFor="playground-preset">
                Load preset
              </label>
              <select
                id="playground-preset"
                className="select select--sm playground-preset"
                value={presetIndex}
                onChange={(event) => applyPreset(event.target.value)}
              >
                <option value="">Load a preset…</option>
                {presets.map((preset, index) => (
                  <option key={preset.label} value={String(index)}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>
          </header>

          <form className="form-stack" onSubmit={handleSend} noValidate>
            {requestError ? (
              <Alert variant="danger" title="Request not sent">
                {requestError}
              </Alert>
            ) : null}

            <div className="request-line">
              <div className="field">
                <label className="field-label" htmlFor="playground-method">
                  Method
                </label>
                <select
                  id="playground-method"
                  className={`select select--method method-select--${method.toLowerCase()}`}
                  value={method}
                  onChange={(event) => setMethod(event.target.value)}
                >
                  {METHODS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field field--grow">
                <label className="field-label" htmlFor="playground-url">
                  URL or path
                </label>
                <input
                  id="playground-url"
                  className="input mono"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="/v1/workspaces"
                  spellCheck="false"
                  autoCapitalize="off"
                  autoCorrect="off"
                />
              </div>
            </div>

            <div className="playground-auth-row">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={attachToken}
                  onChange={(event) => setAttachToken(event.target.checked)}
                />
                <span>Attach Bearer token from SDK memory</span>
              </label>
              <button
                type="submit"
                className="btn btn--primary playground-send"
                disabled={sending}
              >
                {sending ? <Spinner size={15} /> : <Icon name="send" size={15} />}
                {sending ? "Sending…" : "Send request"}
              </button>
            </div>
            <p className="field-hint">
              When enabled, the SDK adds <code>Authorization: Bearer &lt;access token&gt;</code> and transparently refreshes an expired
              token once on 401. An explicit <code>Authorization</code> header below takes precedence.
            </p>

            <div className="divider" />

            <div className="headers-editor">
              <div className="headers-editor__head">
                <span className="field-label">Headers</span>
                <button type="button" className="btn btn--ghost btn--xs" onClick={addHeader}>
                  <Icon name="plus" size={14} />
                  Add header
                </button>
              </div>
              {headers.length === 0 ? (
                <p className="muted small">No custom headers. The SDK still sends Accept: application/json.</p>
              ) : (
                <div className="headers-editor__rows">
                  {headers.map((row) => (
                    <div key={row.id} className="header-row">
                      <input
                        className="input input--sm mono"
                        placeholder="Header name"
                        aria-label="Header name"
                        value={row.key}
                        onChange={(event) => updateHeader(row.id, "key", event.target.value)}
                        spellCheck="false"
                      />
                      <input
                        className="input input--sm mono"
                        placeholder="Value"
                        aria-label="Header value"
                        value={row.value}
                        onChange={(event) => updateHeader(row.id, "value", event.target.value)}
                        spellCheck="false"
                      />
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        onClick={() => removeHeader(row.id)}
                        aria-label={`Remove header ${row.key || "row"}`}
                        title="Remove header"
                      >
                        <Icon name="x" size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {METHODS_WITH_BODY.has(method) ? (
              <div className="field">
                <label className="field-label" htmlFor="playground-body">
                  JSON body
                </label>
                <textarea
                  id="playground-body"
                  className="textarea textarea--code"
                  rows={9}
                  placeholder={'{\n  "name": "My workspace"\n}'}
                  value={bodyText}
                  onChange={(event) => setBodyText(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault();
                      handleSend();
                    }
                  }}
                  spellCheck="false"
                  autoCapitalize="off"
                  autoCorrect="off"
                />
                <p className="field-hint">
                  Validated with JSON.parse before sending. Leave empty to send no body. Content-Type defaults to application/json
                  when a body is present. Press {typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl"}
                  +Enter to send.
                </p>
              </div>
            ) : (
              <p className="muted small">GET requests do not send a request body. Switch to POST, PATCH, PUT or DELETE to add JSON.</p>
            )}
          </form>
        </section>

        <section className="card panel playground-response" aria-label="Response" data-testid="playground-response">
          <header className="panel__header">
            <div>
              <h2>Response</h2>
              <p className="muted small">Status, headers, body and timing from the live API.</p>
            </div>
            {response ? (
              <div className="row gap-xs" data-testid="playground-response-meta">
                <Badge tone={statusTone(response.status)} data-testid="playground-status">
                  {response.status} {response.statusText}
                </Badge>
                <Badge tone="neutral">
                  <span data-testid="playground-duration">{response.durationMs.toFixed(1)} ms</span>
                </Badge>
                <Badge tone="neutral">{formatBytes(bytesLength(response.text))}</Badge>
              </div>
            ) : null}
          </header>

          {sending ? (
            <div className="playground-placeholder">
              <Spinner size={22} />
              <p className="muted">Waiting for the BunBase gateway…</p>
            </div>
          ) : !response ? (
            <EmptyState
              icon="terminal"
              title="No response yet"
              description="Pick a preset or enter a method, URL and optional headers/body, then press Send request."
            />
          ) : (
            <>
              {hint ? (
                <Alert variant={response.status === 401 ? "warning" : "danger"}>{hint}</Alert>
              ) : null}
              {response.ok ? (
                <Alert variant="success">
                  Request succeeded — HTTP {response.status} in {response.durationMs.toFixed(1)} ms.
                </Alert>
              ) : null}
              <div className="response-meta">
                <span className="mono small muted">
                  {response.method} {response.url}
                </span>
              </div>
              <div className="tabs" role="tablist" aria-label="Response sections">
                <button
                  type="button"
                  role="tab"
                  id="response-tab-body"
                  aria-selected={responseTab === "body"}
                  aria-controls="response-panel-body"
                  className={`tab ${responseTab === "body" ? "tab--active" : ""}`.trim()}
                  onClick={() => setResponseTab("body")}
                >
                  Body
                </button>
                <button
                  type="button"
                  role="tab"
                  id="response-tab-headers"
                  aria-selected={responseTab === "headers"}
                  aria-controls="response-panel-headers"
                  className={`tab ${responseTab === "headers" ? "tab--active" : ""}`.trim()}
                  onClick={() => setResponseTab("headers")}
                >
                  Headers <span className="tab__count">{responseHeaderEntries.length}</span>
                </button>
              </div>
              {responseTab === "body" ? (
                <div id="response-panel-body" role="tabpanel" aria-labelledby="response-tab-body" data-testid="playground-body">
                  <CodeBlock
                    title={hasJsonBody ? "JSON response" : "Response text"}
                    language={hasJsonBody ? "json" : "text"}
                    code={responseBodyText}
                  />
                </div>
              ) : (
                <div
                  id="response-panel-headers"
                  role="tabpanel"
                  aria-labelledby="response-tab-headers"
                  className="table-wrap"
                  data-testid="playground-headers"
                >
                  {responseHeaderEntries.length === 0 ? (
                    <p className="muted small">No response headers were exposed to the browser.</p>
                  ) : (
                    <table className="data-table data-table--compact">
                      <thead>
                        <tr>
                          <th>Header</th>
                          <th>Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {responseHeaderEntries.map(([name, value]) => (
                          <tr key={name}>
                            <td className="mono small">{name}</td>
                            <td className="mono small wrap-anywhere">{value}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <section className="card panel" aria-label="Request history">
        <header className="panel__header">
          <div>
            <h2>History</h2>
            <p className="muted small">Last 20 requests from this page session — stored in memory, never persisted.</p>
          </div>
          <div className="row gap-xs">
            <Badge tone="neutral">{history.length} entries</Badge>
            <button
              type="button"
              className="btn btn--ghost btn--xs"
              onClick={() => setHistory([])}
              disabled={history.length === 0}
            >
              Clear history
            </button>
          </div>
        </header>
        {history.length === 0 ? (
          <EmptyState
            compact
            icon="clock"
            title="No requests sent yet"
            description="Every request you send appears here with its method, path, status and duration. Click an entry to restore it."
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table data-table--compact">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Method</th>
                  <th>URL</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Auth</th>
                </tr>
              </thead>
              <tbody>
                {history.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <button
                        type="button"
                        className="link-button mono small"
                        onClick={() => loadHistoryEntry(entry)}
                        title="Restore this request and response"
                      >
                        {formatTime(entry.at)}
                      </button>
                    </td>
                    <td>
                      <span className={`method method--${entry.method.toLowerCase()}`}>{entry.method}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="link-button mono small history-url"
                        onClick={() => loadHistoryEntry(entry)}
                        title={entry.url}
                      >
                        {truncate(entry.url, 56)}
                      </button>
                    </td>
                    <td>
                      <Badge tone={statusTone(entry.status)}>{entry.status}</Badge>
                    </td>
                    <td className="nowrap">{entry.durationMs.toFixed(1)} ms</td>
                    <td>
                      {entry.auth ? (
                        <Badge tone="accent">bearer</Badge>
                      ) : (
                        <span className="muted small">none</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

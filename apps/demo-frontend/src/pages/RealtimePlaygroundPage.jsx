import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { normalizeRealtimePath } from "@bunbase/sdk";
import { useProject } from "../features/projects/project.context";
import { AccessModeSelect } from "../features/projects/AccessModeSelect";
import { createProjectClient, sdk } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatTime, truncate } from "../lib/format";
import { parseJsonObject, parseJsonValue, stringifyPretty } from "../lib/json";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { Spinner } from "../components/ui/Spinner";

const STATUS_META = {
  idle: { label: "Not connected", tone: "neutral" },
  connecting: { label: "Connecting…", tone: "warning" },
  connected: { label: "Connected", tone: "success" },
  reconnecting: { label: "Reconnecting…", tone: "warning" },
  disconnected: { label: "Disconnected", tone: "neutral" },
  error: { label: "Connection error", tone: "danger" },
};

const INITIAL_VALUE = `{
  "players": 3
}`;

let logCounter = 0;

function nextLogId() {
  logCounter += 1;
  return `log-${Date.now()}-${logCounter}`;
}

export function RealtimePlaygroundPage() {
  const { projectId, publicKey, userSession } = useProject();
  const [accessMode, setAccessMode] = useState("owner");
  const [pathInput, setPathInput] = useState("/rooms/room_1");
  const [valueText, setValueText] = useState(INITIAL_VALUE);
  const [status, setStatus] = useState("idle");
  const [subscriptions, setSubscriptions] = useState([]);
  const [events, setEvents] = useState([]);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [pathError, setPathError] = useState("");
  const [valueError, setValueError] = useState("");
  const [busy, setBusy] = useState("");
  const [clientReady, setClientReady] = useState(false);

  const wsRef = useRef(null);

  const addLog = useCallback((kind, type, payload) => {
    setEvents((prev) =>
      [
        {
          id: nextLogId(),
          at: new Date().toISOString(),
          kind,
          type,
          payload,
        },
        ...prev,
      ].slice(0, 150),
    );
  }, []);

  const accessNeedsUser = accessMode === "user" && !userSession;

  useEffect(() => {
    setEvents([]);
    setSnapshot(null);
    setSubscriptions([]);
    setError("");
    setPathError("");
    setValueError("");
    setClientReady(false);
    setStatus("idle");

    if (!publicKey || accessNeedsUser) {
      wsRef.current = null;
      return undefined;
    }

    let projectClient;
    try {
      if (accessMode === "owner") {
        projectClient = createProjectClient(projectId, publicKey, () => sdk.getAccessToken());
      } else if (accessMode === "user") {
        projectClient = createProjectClient(projectId, publicKey, () => userSession.accessToken);
      } else {
        projectClient = createProjectClient(projectId, publicKey, undefined);
      }
    } catch (err) {
      setError(describeError(err, "Could not create realtime client."));
      wsRef.current = null;
      return undefined;
    }

    const ws = projectClient.realtime.ws({ reconnect: true, maxReconnectDelayMs: 4000 });
    wsRef.current = ws;
    setClientReady(true);

    const offStatus = ws.onStatus((nextStatus) => {
      setStatus(nextStatus);
      setSubscriptions(ws.activeSubscriptions);
      addLog("status", `STATUS_${nextStatus.toUpperCase()}`, { status: nextStatus });
    });
    const offEvent = ws.onEvent((event) => {
      setSubscriptions(ws.activeSubscriptions);
      addLog("event", event.eventType, {
        subscription: event.subscription,
        channel: event.channel,
        eventId: event.eventId,
        createdAt: event.createdAt,
        data: event.data,
      });
      if (event.eventType?.startsWith("realtime.")) {
        setSnapshot({
          path: event.data?.path ?? "",
          value: event.eventType === "realtime.deleted" ? null : (event.data?.value ?? null),
          version: Number(event.data?.version ?? 0),
          updatedAt: event.createdAt ?? new Date().toISOString(),
          exists: event.eventType !== "realtime.deleted",
        });
      }
    });
    const offError = ws.onError((err) => {
      setError(describeError(err, "WebSocket error"));
      addLog("error", err.code ?? "WS_ERROR", { message: err.message });
    });

    return () => {
      offStatus();
      offEvent();
      offError();
      ws.destroy();
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [projectId, publicKey, accessMode, userSession, accessNeedsUser, addLog]);

  const statusMeta = STATUS_META[status] ?? STATUS_META.idle;
  const isConnected = status === "connected";

  function readPath() {
    try {
      const normalized = normalizeRealtimePath(pathInput);
      setPathError("");
      return normalized;
    } catch (err) {
      setPathError(describeError(err, "Invalid realtime path."));
      return null;
    }
  }

  async function handleConnect() {
    const client = wsRef.current;
    if (!client) return;
    setError("");
    setBusy("connect");
    try {
      await client.connect();
      setStatus(client.status);
      setSubscriptions(client.activeSubscriptions);
    } catch (err) {
      setError(describeError(err, "WebSocket connection failed."));
      addLog("error", err?.code ?? "CONNECT_FAILED", { message: describeError(err) });
    } finally {
      setBusy("");
    }
  }

  function handleDisconnect() {
    const client = wsRef.current;
    if (!client) return;
    client.disconnect();
    setStatus(client.status);
    setSubscriptions(client.activeSubscriptions);
  }

  async function handlePing() {
    const client = wsRef.current;
    if (!client || !isConnected) return;
    setBusy("ping");
    setError("");
    try {
      const pong = await client.ping();
      addLog("operation", "PONG", pong);
    } catch (err) {
      setError(describeError(err, "Ping failed."));
    } finally {
      setBusy("");
    }
  }

  async function handleSubscribe() {
    const client = wsRef.current;
    if (!client) return;
    const target = readPath();
    if (!target) return;
    if (!isConnected) {
      setError("Connect to the WebSocket before subscribing.");
      return;
    }
    setBusy("subscribe");
    setError("");
    try {
      const subscription = await client.subscribePath(target, {
        onSnapshot: (initialSnapshot) => {
          setSnapshot(initialSnapshot);
          addLog("snapshot", "SNAPSHOT", initialSnapshot);
        },
      });
      setSubscriptions(client.activeSubscriptions);
      if (subscription.snapshot) setSnapshot(subscription.snapshot);
      addLog("subscription", "SUBSCRIBED", {
        subscription: subscription.subscription,
        exists: subscription.snapshot?.exists ?? null,
      });
    } catch (err) {
      setError(describeError(err, "Subscription failed."));
      addLog("error", err?.code ?? "SUBSCRIBE_FAILED", { path: target, message: describeError(err) });
    } finally {
      setBusy("");
    }
  }

  async function unsubscribeFrom(rawPath) {
    const client = wsRef.current;
    if (!client) return;
    let target;
    try {
      target = normalizeRealtimePath(rawPath);
    } catch (err) {
      setPathError(describeError(err, "Invalid realtime path."));
      return;
    }
    const name = `path:${target}`;
    if (!client.activeSubscriptions.includes(name)) {
      setError(`No active subscription for ${target}.`);
      return;
    }
    setBusy(`unsubscribe:${target}`);
    setError("");
    try {
      await client.unsubscribePath(target);
      setSubscriptions(client.activeSubscriptions);
      addLog("subscription", "UNSUBSCRIBED", { subscription: name });
    } catch (err) {
      setError(describeError(err, "Unsubscribe failed."));
    } finally {
      setBusy("");
    }
  }

  async function handlePathOperation(operation) {
    const client = wsRef.current;
    if (!client) return;
    const target = readPath();
    if (!target) return;
    if (!isConnected) {
      setError("Connect to the WebSocket before sending operations.");
      return;
    }
    setValueError("");
    setError("");
    let parsedValue;
    if (operation === "set") {
      const parsed = parseJsonValue(valueText, { label: "Value JSON" });
      if (!parsed.ok) {
        setValueError(parsed.error);
        return;
      }
      parsedValue = parsed.value;
    } else if (operation === "update") {
      const parsed = parseJsonObject(valueText, { label: "Update value JSON" });
      if (!parsed.ok) {
        setValueError(`${parsed.error} Update merges top-level fields, so it needs an object.`);
        return;
      }
      parsedValue = parsed.value;
    }
    setBusy(operation);
    try {
      let node;
      if (operation === "set") node = await client.set(target, parsedValue);
      else if (operation === "update") node = await client.update(target, parsedValue);
      else if (operation === "delete") node = await client.delete(target);
      else if (operation === "get") node = await client.get(target);
      setSnapshot(node);
      addLog("operation", `WS_${operation.toUpperCase()}`, { path: target, node });
    } catch (err) {
      setError(describeError(err, `${operation} failed.`));
      addLog("error", err?.code ?? "OPERATION_FAILED", { operation, path: target, message: describeError(err) });
    } finally {
      setBusy("");
    }
  }

  const formattedSnapshot = useMemo(() => {
    if (!snapshot) return null;
    return {
      path: snapshot.path,
      exists: snapshot.exists,
      version: snapshot.version,
      updatedAt: snapshot.updatedAt,
      value: snapshot.value,
    };
  }, [snapshot]);

  const operationDisabled = !isConnected || Boolean(busy);

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Realtime"
        title="Realtime Playground"
        description="Open a real WebSocket connection, subscribe to realtime paths and watch live events arrive through the outbox pipeline. Open a second tab on the same path to see live updates."
      />

      {!publicKey ? (
        <Alert variant="warning" title="No active public API key">
          WebSocket connections need an API key. Create one on the{" "}
          <Link to={`/app/projects/${projectId}/api-keys`} className="text-link">
            API Keys
          </Link>{" "}
          page.
        </Alert>
      ) : null}

      {accessNeedsUser ? (
        <Alert variant="warning" title="Project user token required">
          Access mode “Project user” needs an active project-user session. Sign in on the{" "}
          <Link to={`/app/projects/${projectId}/auth`} className="text-link">
            Authentication
          </Link>{" "}
          page, or switch to Owner / Anonymous.
        </Alert>
      ) : null}

      {error ? (
        <Alert variant="danger" title="Realtime error" onDismiss={() => setError("")}>
          {error}
        </Alert>
      ) : null}

      <div className="realtime-grid">
        <section className="card panel realtime-controls" aria-label="Realtime controls">
          <header className="panel__header">
            <div>
              <h2>Connection</h2>
              <p className="muted small">Uses @bunbase/sdk WebSocket client with auto-reconnect + resubscribe</p>
            </div>
            <Badge tone={statusMeta.tone} dot>
              <span data-testid="realtime-status">{statusMeta.label}</span>
            </Badge>
          </header>

          <div className="connection-bar">
            <div className="connection-bar__actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={handleConnect}
                disabled={!clientReady || isConnected || busy === "connect" || status === "connecting"}
              >
                {busy === "connect" || status === "connecting" ? <Spinner size={14} /> : <Icon name="zap" size={15} />}
                Connect
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={handleDisconnect}
                disabled={!clientReady || status === "idle" || status === "disconnected" || status === "error"}
              >
                Disconnect
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={handlePing}
                disabled={!isConnected || Boolean(busy)}
              >
                Ping
              </button>
            </div>
            {status === "reconnecting" ? (
              <p className="small connection-bar__reconnect">
                <Spinner size={13} /> Reconnecting automatically — retained subscriptions will be restored.
              </p>
            ) : null}
          </div>

          <div className="divider" />

          <AccessModeSelect value={accessMode} onChange={setAccessMode} id="realtime-access-mode" />

          <div className="field">
            <label className="field-label" htmlFor="realtime-path">
              Path
            </label>
            <div className="inline-control">
              <input
                id="realtime-path"
                className={`input mono ${pathError ? "input--invalid" : ""}`.trim()}
                value={pathInput}
                onChange={(event) => {
                  setPathInput(event.target.value);
                  if (pathError) setPathError("");
                }}
                placeholder="/rooms/room_1"
                spellCheck="false"
                aria-invalid={pathError ? "true" : undefined}
              />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={handleSubscribe}
                disabled={!isConnected || Boolean(busy)}
              >
                {busy === "subscribe" ? <Spinner size={14} /> : <Icon name="radio" size={15} />}
                Subscribe
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => unsubscribeFrom(pathInput)}
                disabled={!isConnected || subscriptions.length === 0 || Boolean(busy)}
              >
                Unsubscribe
              </button>
            </div>
            {pathError ? (
              <p className="field-error" role="alert">
                {pathError}
              </p>
            ) : (
              <p className="field-hint">A subscription to /rooms receives events for /rooms and all nested paths.</p>
            )}
          </div>

          <div className="subscriptions-box">
            <div className="subscriptions-box__head">
              <span className="field-label">Active subscriptions</span>
              <Badge tone={subscriptions.length > 0 ? "accent" : "neutral"}>
                <span data-testid="realtime-subscriptions-count">{subscriptions.length}</span>
              </Badge>
            </div>
            {subscriptions.length === 0 ? (
              <p className="muted small">No active subscriptions. Connect and subscribe to a path.</p>
            ) : (
              <ul className="subscription-list">
                {subscriptions.map((name) => {
                  const target = name.replace(/^path:/, "").replace(/^collection:/, "");
                  const isPath = name.startsWith("path:");
                  return (
                    <li key={name} className="subscription-item">
                      <code className="mono">{target}</code>
                      <span className="subscription-item__kind">{isPath ? "path" : "collection"}</span>
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        onClick={() => (isPath ? unsubscribeFrom(target) : null)}
                        disabled={!isPath || Boolean(busy)}
                        aria-label={`Unsubscribe from ${target}`}
                        title="Unsubscribe"
                      >
                        <Icon name="x" size={14} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="divider" />

          <div className="field">
            <label className="field-label" htmlFor="realtime-value">
              Value JSON (for Set / Update)
            </label>
            <textarea
              id="realtime-value"
              className={`textarea textarea--code ${valueError ? "textarea--invalid" : ""}`.trim()}
              rows={7}
              value={valueText}
              onChange={(event) => {
                setValueText(event.target.value);
                if (valueError) setValueError("");
              }}
              spellCheck="false"
              aria-invalid={valueError ? "true" : undefined}
            />
            {valueError ? (
              <p className="field-error" role="alert">
                {valueError}
              </p>
            ) : (
              <p className="field-hint">Set replaces the value; Update merges top-level object fields.</p>
            )}
          </div>

          <div className="operation-grid">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => handlePathOperation("set")}
              disabled={operationDisabled}
            >
              {busy === "set" ? <Spinner size={14} /> : null}
              Set
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => handlePathOperation("update")}
              disabled={operationDisabled}
            >
              {busy === "update" ? <Spinner size={14} /> : null}
              Update
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => handlePathOperation("get")}
              disabled={operationDisabled}
            >
              {busy === "get" ? <Spinner size={14} /> : null}
              Get
            </button>
            <button
              type="button"
              className="btn btn--danger-ghost btn--sm"
              onClick={() => handlePathOperation("delete")}
              disabled={operationDisabled}
            >
              {busy === "delete" ? <Spinner size={14} /> : null}
              Delete
            </button>
          </div>

          <div className="snapshot-box">
            <div className="subscriptions-box__head">
              <span className="field-label">Latest node</span>
              {snapshot ? (
                <Badge tone={snapshot.exists ? "success" : "neutral"}>
                  {snapshot.exists ? `v${snapshot.version}` : "missing"}
                </Badge>
              ) : null}
            </div>
            {snapshot ? (
              <pre className="snapshot-box__pre" tabIndex={0}>
                <code>{stringifyPretty(formattedSnapshot)}</code>
              </pre>
            ) : (
              <p className="muted small">No snapshot yet. Subscribe to a path or press Get while connected.</p>
            )}
          </div>
        </section>

        <section className="card panel realtime-log-panel" aria-label="Live event log">
          <header className="panel__header">
            <div>
              <h2>Live event log</h2>
              <p className="muted small">Newest first · timestamps, event types and payloads</p>
            </div>
            <div className="row gap-xs">
              <Badge tone="neutral">{events.length} entries</Badge>
              <button
                type="button"
                className="btn btn--ghost btn--xs"
                onClick={() => setEvents([])}
                disabled={events.length === 0}
              >
                Clear
              </button>
            </div>
          </header>
          {events.length === 0 ? (
            <EmptyState
              icon="radio"
              title="No events yet"
              description="Connect, subscribe to a path, then press Set in this or another tab. Events will stream in here without a page reload."
            />
          ) : (
            <ol className="event-log" data-testid="realtime-event-log" aria-live="polite">
              {events.map((entry) => (
                <li key={entry.id} className={`event-item event-item--${entry.kind}`}>
                  <div className="event-item__head">
                    <time className="event-item__time" dateTime={entry.at}>
                      {formatTime(entry.at)}
                    </time>
                    <Badge
                      tone={
                        entry.kind === "event"
                          ? "accent"
                          : entry.kind === "error"
                            ? "danger"
                            : entry.kind === "subscription"
                              ? "success"
                              : entry.kind === "operation"
                                ? "blue"
                                : "neutral"
                      }
                    >
                      {entry.kind}
                    </Badge>
                    <span className="event-item__type">{entry.type}</span>
                  </div>
                  <pre className="event-item__payload" tabIndex={0}>
                    <code>{truncate(stringifyPretty(entry.payload).replace(/\n\s*/g, " "), 500)}</code>
                  </pre>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

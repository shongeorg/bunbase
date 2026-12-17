import { BunBaseError, toBunBaseError } from "./errors";
import type {
  RealtimeEventMessage,
  RealtimeNode,
  RealtimeStatus,
  RealtimeSubscribeResult,
  RealtimeSubscription,
  RealtimeSubscriptionHandlers,
} from "./types";

export type MaybeGetter<T> = T | (() => T);

export interface RealtimeWsClientOptions {
  projectId: string;
  /** Public (or secret) API key. Evaluated on every connect/reconnect. */
  apiKey: MaybeGetter<string | null | undefined>;
  /** Optional project-user JWT or platform owner JWT. */
  token?: MaybeGetter<string | null | undefined>;
  /** BunBase HTTP base URL; ws:// / wss:// is derived automatically. */
  baseUrl?: string;
  /** Override the complete WebSocket endpoint URL (without query string). */
  wsUrl?: string;
  WebSocket?: typeof WebSocket;
  /** Automatically reconnect after an unexpected disconnect (default: true). */
  reconnect?: boolean;
  maxReconnectDelayMs?: number;
  requestTimeoutMs?: number;
}

const PATH_RE = /^\/[A-Za-z0-9_\-./]*$/;

export function normalizeRealtimePath(rawPath: string): string {
  if (typeof rawPath !== "string") {
    throw new BunBaseError("Realtime path must be a string", { code: "INVALID_PATH" });
  }
  let path = rawPath.trim();
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/+/g, "/");
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  if (path.includes("..") || !PATH_RE.test(path)) {
    throw new BunBaseError(
      "Realtime path must start with '/' and contain only letters, digits, '_', '-', '.' and '/'",
      { code: "INVALID_PATH" },
    );
  }
  return path;
}

function resolveGetter<T>(value: MaybeGetter<T>): T {
  return typeof value === "function" ? (value as () => T)() : value;
}

function defaultHttpBase(): string {
  const loc = (globalThis as { location?: { origin?: string; href?: string } }).location;
  if (loc?.origin && loc.origin !== "null") return loc.origin;
  return "http://localhost:3000";
}

function defaultWebSocketImpl(): typeof WebSocket {
  const Impl = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (!Impl) {
    throw new BunBaseError("No WebSocket implementation available; pass options.WebSocket", {
      code: "WS_UNAVAILABLE",
    });
  }
  return Impl;
}

function wsErrorStatus(code: string): number {
  if (code === "RULE_DENIED") return 403;
  if (code === "INVALID_API_KEY" || code === "MISSING_API_KEY" || code === "INVALID_TOKEN") return 401;
  if (code === "INVALID_PROJECT_TOKEN" || code === "INVALID_TOKEN_TYPE") return 401;
  return 0;
}

function errorFromServerPayload(payload: any): BunBaseError {
  const code = typeof payload?.code === "string" ? payload.code : "WS_ERROR";
  const message = typeof payload?.message === "string" ? payload.message : "WebSocket error";
  return new BunBaseError(message, {
    code,
    status: wsErrorStatus(code),
    details: payload?.details,
    body: payload,
  });
}

interface PendingRequest {
  expected: string[];
  resolve: (message: any) => void;
  reject: (error: BunBaseError) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface InternalSubscription {
  kind: "collection" | "path";
  target: string;
  subscription: string;
  handlers: RealtimeSubscriptionHandlers;
  snapshot?: RealtimeNode;
}

interface ConnectWaiter {
  resolve: () => void;
  reject: (error: BunBaseError) => void;
}

/**
 * BunBase Realtime WebSocket client.
 *
 * - multiplexes subscriptions and request/response operations over one socket
 * - resolves WS operations by requestId (subscribe, get, set, update, delete, ping)
 * - auto-reconnects with exponential backoff and restores active subscriptions
 */
export class RealtimeWsClient {
  private readonly options: RealtimeWsClientOptions;
  private readonly WebSocketImpl: typeof WebSocket;
  private ws: WebSocket | null = null;
  private statusValue: RealtimeStatus = "idle";
  private manualClose = false;
  private hasConnectedOnce = false;
  private currentSocketReady = false;
  private connectError: BunBaseError | null = null;
  private connectWaiter: ConnectWaiter | null = null;
  private connectPromise: Promise<void> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private requestCounter = 0;
  private pending = new Map<string, PendingRequest>();
  private subscriptions = new Map<string, InternalSubscription>();
  private eventListeners = new Set<(event: RealtimeEventMessage) => void>();
  private statusListeners = new Set<(status: RealtimeStatus) => void>();
  private messageListeners = new Set<(message: any) => void>();
  private errorListeners = new Set<(error: BunBaseError) => void>();

  constructor(options: RealtimeWsClientOptions) {
    if (!options || typeof options.projectId !== "string" || options.projectId.length === 0) {
      throw new BunBaseError("RealtimeWsClient requires projectId", { code: "INVALID_CONFIG" });
    }
    if (typeof options.apiKey === "string" && options.apiKey.length === 0) {
      throw new BunBaseError("RealtimeWsClient requires an apiKey", { code: "INVALID_CONFIG" });
    }
    this.options = options;
    this.WebSocketImpl = options.WebSocket ?? defaultWebSocketImpl();
  }

  get status(): RealtimeStatus {
    return this.statusValue;
  }

  get connected(): boolean {
    return this.statusValue === "connected" && this.ws !== null && this.currentSocketReady;
  }

  get subscriptionsCount(): number {
    return this.subscriptions.size;
  }

  get activeSubscriptions(): string[] {
    return [...this.subscriptions.keys()];
  }

  // -------------------------------------------------------------------------
  // Listeners
  // -------------------------------------------------------------------------

  onEvent(listener: (event: RealtimeEventMessage) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onStatus(listener: (status: RealtimeStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onMessage(listener: (message: any) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onError(listener: (error: BunBaseError) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  private setStatus(status: RealtimeStatus): void {
    if (this.statusValue === status) return;
    this.statusValue = status;
    for (const listener of [...this.statusListeners]) {
      try {
        listener(status);
      } catch {
        // Listener errors must never break the socket loop.
      }
    }
  }

  private emitError(error: BunBaseError): void {
    for (const listener of [...this.errorListeners]) {
      try {
        listener(error);
      } catch {
        // ignore
      }
    }
  }

  // -------------------------------------------------------------------------
  // URL + socket lifecycle
  // -------------------------------------------------------------------------

  private buildUrl(): string {
    const apiKey = resolveGetter(this.options.apiKey);
    if (typeof apiKey !== "string" || apiKey.length === 0) {
      throw new BunBaseError("Missing apiKey for realtime connection", { code: "MISSING_API_KEY", status: 401 });
    }
    const token = resolveGetter(this.options.token);

    let url: URL;
    if (this.options.wsUrl) {
      url = new URL(this.options.wsUrl);
    } else {
      const base = this.options.baseUrl ?? defaultHttpBase();
      const resolvedBase = base && base.length > 0 ? base : defaultHttpBase();
      url = new URL(resolvedBase, defaultHttpBase());
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const prefix = url.pathname.replace(/\/+$/, "");
      url.pathname = `${prefix}/v1/projects/${encodeURIComponent(this.options.projectId)}/realtime/ws`;
    }
    url.search = "";
    url.searchParams.set("apiKey", apiKey);
    if (typeof token === "string" && token.length > 0) url.searchParams.set("token", token);
    return url.toString();
  }

  connect(): Promise<void> {
    if (this.connected) return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.manualClose = false;
    if (this.statusValue === "reconnecting" && this.hasConnectedOnce) {
      return this.openForConnect("reconnect");
    }
    if (this.statusValue === "connecting") return this.connectPromise ?? Promise.resolve();
    return this.openForConnect("initial");
  }

  private openForConnect(mode: "initial" | "reconnect"): Promise<void> {
    this.setStatus(mode === "reconnect" ? "reconnecting" : "connecting");
    const promise = new Promise<void>((resolve, reject) => {
      this.connectWaiter = { resolve, reject };
      try {
        this.openSocket(mode);
      } catch (error) {
        this.connectWaiter = null;
        const err = toBunBaseError(error);
        this.setStatus("error");
        reject(err);
      }
    });
    this.connectPromise = promise;
    void promise.then(
      () => {
        if (this.connectPromise === promise) this.connectPromise = null;
      },
      () => {
        if (this.connectPromise === promise) this.connectPromise = null;
      },
    );
    return promise;
  }

  private openSocket(mode: "initial" | "reconnect"): void {
    let url: string;
    try {
      url = this.buildUrl();
    } catch (error) {
      this.handleConnectFailure(toBunBaseError(error));
      return;
    }

    // Drop any stale half-open socket from an earlier attempt.
    const previous = this.ws;
    this.ws = null;
    if (previous) {
      try {
        previous.close(1000, "replaced");
      } catch {
        // already closed
      }
    }

    this.currentSocketReady = false;
    this.connectError = null;

    let ws: WebSocket;
    try {
      ws = new this.WebSocketImpl(url);
    } catch (error) {
      this.handleConnectFailure(
        new BunBaseError(`Failed to open WebSocket: ${error instanceof Error ? error.message : String(error)}`, {
          code: "WS_CONNECT_FAILED",
        }),
      );
      return;
    }
    this.ws = ws;

    ws.addEventListener("message", (event: any) => {
      if (this.ws !== ws) return;
      this.handleRawMessage(event?.data);
    });

    ws.addEventListener("error", () => {
      if (this.ws !== ws) return;
      if (!this.currentSocketReady) {
        if (!this.connectError) {
          this.connectError = new BunBaseError("WebSocket connection failed", {
            code: "WS_CONNECT_FAILED",
          });
        }
      } else {
        this.emitError(new BunBaseError("WebSocket transport error", { code: "WS_ERROR" }));
      }
      // The close event that follows performs cleanup/retry.
    });

    ws.addEventListener("close", (event: any) => {
      if (this.ws !== ws) return;
      this.ws = null;
      const wasReady = this.currentSocketReady;
      this.currentSocketReady = false;
      this.rejectAllPending(new BunBaseError("WebSocket connection closed", { code: "WS_CLOSED" }));

      if (this.manualClose) {
        this.setStatus("disconnected");
        return;
      }

      if (!wasReady && !this.hasConnectedOnce) {
        // Initial connection failed before the server sent "ready".
        const error =
          this.connectError ??
          new BunBaseError(
            `WebSocket closed before ready${event?.code ? ` (code ${event.code})` : ""}`,
            { code: "WS_CONNECT_FAILED" },
          );
        this.failConnectWaiter(error);
        this.setStatus("error");
        return;
      }

      if (this.options.reconnect === false) {
        if (this.connectWaiter) this.failConnectWaiter(new BunBaseError("WebSocket closed", { code: "WS_CLOSED" }));
        this.setStatus(this.hasConnectedOnce ? "disconnected" : "error");
        return;
      }

      // Previously connected (or a reconnect attempt failed): keep trying.
      this.connectWaiter = null;
      this.scheduleReconnect();
    });

    // mode is kept for clarity; behavior is derived from ready/close events.
    void mode;
  }

  private handleConnectFailure(error: BunBaseError): void {
    this.connectError = error;
    if (this.options.reconnect !== false && this.hasConnectedOnce && !this.manualClose) {
      this.connectWaiter = null;
      this.scheduleReconnect();
      return;
    }
    this.failConnectWaiter(error);
    this.setStatus("error");
  }

  private failConnectWaiter(error: BunBaseError): void {
    const waiter = this.connectWaiter;
    this.connectWaiter = null;
    if (waiter) waiter.reject(error);
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.options.reconnect === false) return;
    if (this.reconnectTimer) return;
    this.setStatus("reconnecting");
    const maxDelay = this.options.maxReconnectDelayMs ?? 8000;
    const delay = Math.min(500 * 2 ** this.reconnectAttempt, maxDelay);
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualClose) return;
      try {
        this.openSocket("reconnect");
      } catch (error) {
        this.emitError(toBunBaseError(error));
        this.scheduleReconnect();
      }
    }, delay);
  }

  disconnect(): void {
    this.manualClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    this.currentSocketReady = false;
    this.reconnectAttempt = 0;
    this.failConnectWaiter(new BunBaseError("WebSocket disconnected by client", { code: "WS_CLOSED" }));
    this.rejectAllPending(new BunBaseError("WebSocket disconnected by client", { code: "WS_CLOSED" }));
    this.setStatus("disconnected");
    if (ws) {
      try {
        ws.close(1000, "client disconnect");
      } catch {
        // already closing
      }
    }
  }

  /** Disconnect and forget every local subscription/listener. */
  destroy(): void {
    this.disconnect();
    this.subscriptions.clear();
    this.eventListeners.clear();
    this.statusListeners.clear();
    this.messageListeners.clear();
    this.errorListeners.clear();
  }

  // -------------------------------------------------------------------------
  // Message handling
  // -------------------------------------------------------------------------

  private handleRawMessage(raw: unknown): void {
    let text: string;
    if (typeof raw === "string") {
      text = raw;
    } else if (raw instanceof ArrayBuffer) {
      text = new TextDecoder().decode(raw);
    } else if (ArrayBuffer.isView(raw)) {
      text = new TextDecoder().decode(raw as Uint8Array);
    } else if (raw && typeof raw === "object" && "toString" in raw) {
      text = String(raw);
    } else {
      return;
    }

    let message: any;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    this.handleMessage(message);
  }

  private handleMessage(message: any): void {
    for (const listener of [...this.messageListeners]) {
      try {
        listener(message);
      } catch {
        // ignore listener failures
      }
    }

    if (message.requestId && this.pending.has(message.requestId)) {
      const request = this.pending.get(message.requestId)!;
      if (message.type === "error") {
        clearTimeout(request.timer);
        this.pending.delete(message.requestId);
        request.reject(errorFromServerPayload(message.error));
        return;
      }
      if (request.expected.includes(message.type)) {
        clearTimeout(request.timer);
        this.pending.delete(message.requestId);
        request.resolve(message);
        return;
      }
      // Unexpected reply type for this request: keep waiting for the expected one.
      return;
    }

    if (message.type === "error") {
      const error = errorFromServerPayload(message.error);
      if (!this.currentSocketReady && !this.hasConnectedOnce) {
        this.connectError = error;
      }
      this.emitError(error);
      return;
    }

    if (message.type === "ready") {
      this.currentSocketReady = true;
      this.hasConnectedOnce = true;
      this.reconnectAttempt = 0;
      this.connectError = null;
      this.setStatus("connected");
      const waiter = this.connectWaiter;
      this.connectWaiter = null;
      const finishConnect = () => {
        if (waiter) waiter.resolve();
      };
      if (this.subscriptions.size > 0) {
        // Manual reconnect: only resolve after retained subscriptions are restored.
        void this.resubscribeAll().then(finishConnect, finishConnect);
      } else {
        finishConnect();
      }
      return;
    }

    if (message.type === "event") {
      const event = message as RealtimeEventMessage;
      const sub = this.subscriptions.get(event.subscription);
      if (sub) {
        sub.snapshot =
          sub.kind === "path"
            ? {
                path: event.data?.path ?? sub.target,
                value: event.eventType === "realtime.deleted" ? null : event.data?.value ?? null,
                version: Number(event.data?.version ?? sub.snapshot?.version ?? 0),
                updatedAt: event.createdAt ?? new Date().toISOString(),
                exists: event.eventType !== "realtime.deleted",
              }
            : sub.snapshot;
        try {
          sub.handlers.onEvent?.(event);
        } catch {
          // ignore
        }
      }
      for (const listener of [...this.eventListeners]) {
        try {
          listener(event);
        } catch {
          // ignore
        }
      }
    }
  }

  private rejectAllPending(error: BunBaseError): void {
    for (const [id, request] of this.pending) {
      clearTimeout(request.timer);
      this.pending.delete(id);
      request.reject(error);
    }
  }

  private nextRequestId(): string {
    this.requestCounter++;
    return `sdk-${this.requestCounter}`;
  }

  private requestRaw(message: Record<string, unknown>, expected: string[]): Promise<any> {
    if (!this.connected || !this.ws) {
      return Promise.reject(
        new BunBaseError("WebSocket is not connected", { code: "WS_NOT_CONNECTED", status: 0 }),
      );
    }
    const requestId = typeof message.requestId === "string" ? message.requestId : this.nextRequestId();
    const timeoutMs = this.options.requestTimeoutMs ?? 15_000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new BunBaseError(`WebSocket request timed out (${String(message.type)})`, { code: "WS_TIMEOUT" }));
      }, timeoutMs);
      this.pending.set(requestId, { expected, resolve, reject, timer });
      try {
        this.ws!.send(JSON.stringify({ ...message, requestId }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        reject(new BunBaseError(error instanceof Error ? error.message : "Failed to send WebSocket message", { code: "WS_SEND_FAILED" }));
      }
    });
  }

  // -------------------------------------------------------------------------
  // Public protocol operations
  // -------------------------------------------------------------------------

  async ping(): Promise<{ ts: number }> {
    const response = await this.requestRaw({ type: "ping" }, ["pong"]);
    return { ts: Number(response.ts ?? Date.now()) };
  }

  async subscribeCollection(
    collection: string,
    handlers: RealtimeSubscriptionHandlers = {},
  ): Promise<RealtimeSubscription> {
    if (typeof collection !== "string" || collection.length === 0) {
      throw new BunBaseError("subscribeCollection requires a collection name", { code: "INVALID_SUBSCRIPTION" });
    }
    const response = await this.requestRaw({ type: "subscribe", collection }, ["subscribed"]);
    const subscription = String(response.subscription ?? `collection:${collection}`);
    return this.rememberSubscription({
      kind: "collection",
      target: collection,
      subscription,
      handlers,
    });
  }

  async subscribePath(path: string, handlers: RealtimeSubscriptionHandlers = {}): Promise<RealtimeSubscription> {
    const target = normalizeRealtimePath(path);
    const response = await this.requestRaw({ type: "subscribe", path: target }, ["subscribed"]);
    const subscription = String(response.subscription ?? `path:${target}`);
    const snapshot = response.snapshot as RealtimeNode | undefined;
    if (snapshot) {
      try {
        handlers.onSnapshot?.(snapshot);
      } catch {
        // ignore
      }
    }
    return this.rememberSubscription({
      kind: "path",
      target,
      subscription,
      handlers,
      snapshot,
    });
  }

  private rememberSubscription(input: InternalSubscription): RealtimeSubscription {
    this.subscriptions.set(input.subscription, input);
    return {
      subscription: input.subscription,
      snapshot: input.snapshot,
      unsubscribe: () => this.unsubscribeSubscription(input.subscription),
    };
  }

  async unsubscribeCollection(collection: string): Promise<void> {
    await this.unsubscribeSubscription(`collection:${collection}`);
  }

  async unsubscribePath(path: string): Promise<void> {
    const target = normalizeRealtimePath(path);
    await this.unsubscribeSubscription(`path:${target}`);
  }

  async unsubscribeSubscription(subscription: string): Promise<void> {
    const sub = this.subscriptions.get(subscription);
    if (!sub) return;
    const message: Record<string, unknown> =
      sub.kind === "collection"
        ? { type: "unsubscribe", collection: sub.target }
        : { type: "unsubscribe", path: sub.target };
    await this.requestRaw(message, ["unsubscribed"]);
    this.subscriptions.delete(subscription);
  }

  private async resubscribeAll(): Promise<void> {
    for (const sub of [...this.subscriptions.values()]) {
      if (!this.connected) return;
      const message: Record<string, unknown> =
        sub.kind === "collection"
          ? { type: "subscribe", collection: sub.target }
          : { type: "subscribe", path: sub.target };
      try {
        const response = await this.requestRaw(message, ["subscribed"]);
        if (response.snapshot) {
          const snapshot = response.snapshot as RealtimeNode;
          sub.snapshot = snapshot;
          try {
            sub.handlers.onSnapshot?.(snapshot);
          } catch {
            // ignore
          }
        }
      } catch (error) {
        const err = toBunBaseError(error);
        this.emitError(err);
        if (err.code === "RULE_DENIED" || err.code === "INVALID_PATH") {
          // The rules or subscription target became invalid; stop tracking it.
          this.subscriptions.delete(sub.subscription);
        }
      }
    }
  }

  async get(path: string): Promise<RealtimeNode> {
    const target = normalizeRealtimePath(path);
    const response = await this.requestRaw({ type: "get", path: target }, ["ack"]);
    return response.node as RealtimeNode;
  }

  async set(path: string, value: unknown): Promise<RealtimeNode> {
    const target = normalizeRealtimePath(path);
    const response = await this.requestRaw({ type: "set", path: target, value }, ["ack"]);
    return response.node as RealtimeNode;
  }

  async update(path: string, value: unknown): Promise<RealtimeNode> {
    const target = normalizeRealtimePath(path);
    const response = await this.requestRaw({ type: "update", path: target, value }, ["ack"]);
    return response.node as RealtimeNode;
  }

  async delete(path: string): Promise<RealtimeNode> {
    const target = normalizeRealtimePath(path);
    const response = await this.requestRaw({ type: "delete", path: target }, ["ack"]);
    return response.node as RealtimeNode;
  }
}

export function isRealtimeSubscribeResult(value: unknown): value is RealtimeSubscribeResult {
  return Boolean(value && typeof value === "object" && "subscription" in value);
}

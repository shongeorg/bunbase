import { BunBaseError } from "./errors";
import {
  normalizeRealtimePath,
  RealtimeWsClient,
  type MaybeGetter,
  type RealtimeWsClientOptions,
} from "./realtime";
import type {
  Account,
  AnalyticsOverview,
  AnalyticsWindow,
  ApiKeyRecord,
  AuthSession,
  CollectionRecord,
  CreatedProject,
  DocumentData,
  DocumentRecord,
  HealthStatus,
  ListDocumentsOptions,
  ListDocumentsResult,
  Project,
  ProjectOverview,
  ProjectUser,
  ProjectUserSession,
  ProjectUserSummary,
  RawRequestOptions,
  RawResponse,
  RealtimeNode,
  RuleTestInput,
  RuleTestResult,
  RulesState,
  Workspace,
} from "./types";

export type FetchLike = (input: any, init?: any) => Promise<Response>;

export interface BunBaseClientOptions {
  /**
   * BunBase API origin, e.g. "http://localhost:3000". In the browser, an empty
   * string or omitted value targets the current origin (useful with a dev proxy).
   */
  baseUrl?: string;
  /** Custom fetch implementation (tests, proxies, instrumentation). */
  fetch?: FetchLike;
  /** Custom WebSocket constructor (tests, Node/Bun polyfills). */
  WebSocket?: typeof WebSocket;
  /** Credentials mode for all fetches; "include" keeps the HttpOnly refresh cookie. */
  credentials?: RequestCredentials;
}

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** Attach the in-memory platform access token and auto-refresh once on 401. */
  auth?: boolean;
  signal?: AbortSignal;
  credentials?: RequestCredentials;
  /** @internal */
  allowRefresh?: boolean;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === lower);
}

function enc(value: string): string {
  return encodeURIComponent(value);
}

function isBinaryBody(body: unknown): boolean {
  if (typeof FormData !== "undefined" && body instanceof FormData) return true;
  if (typeof Blob !== "undefined" && body instanceof Blob) return true;
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) return true;
  if (body instanceof ArrayBuffer) return true;
  if (ArrayBuffer.isView(body)) return true;
  return false;
}

async function readBody(response: Response): Promise<{ text: string; body: unknown }> {
  const text = await response.text();
  if (!text) return { text, body: null };
  try {
    return { text, body: JSON.parse(text) };
  } catch {
    return { text, body: text };
  }
}

function errorFromBody(status: number, statusText: string, body: unknown): BunBaseError {
  const payload = body && typeof body === "object" ? (body as any).error : null;
  const message =
    payload && typeof payload.message === "string"
      ? payload.message
      : statusText || `Request failed with status ${status}`;
  const code = payload && typeof payload.code === "string" ? payload.code : `HTTP_${status}`;
  return new BunBaseError(message, {
    status,
    code,
    details: payload?.details,
    body,
  });
}

function resolveGetter<T>(value: MaybeGetter<T>): T {
  return typeof value === "function" ? (value as () => T)() : value;
}

function defaultBaseUrl(): string {
  const loc = (globalThis as { location?: { origin?: string } }).location;
  if (loc?.origin && loc.origin !== "null") return loc.origin;
  return "http://localhost:3000";
}

export class BunBaseClient {
  readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly WebSocketImpl?: typeof WebSocket;
  private readonly credentials: RequestCredentials;
  private session: AuthSession | null = null;
  private authListeners = new Set<(session: AuthSession | null) => void>();
  private refreshInFlight: Promise<AuthSession> | null = null;

  readonly auth: AuthApi;
  readonly workspaces: WorkspacesApi;
  readonly projects: ProjectsApi;
  readonly apiKeys: ApiKeysApi;
  readonly rules: RulesApi;
  readonly collections: CollectionsApi;
  readonly analytics: AnalyticsApi;
  readonly projectUsers: ProjectUsersApi;

  constructor(options: BunBaseClientOptions = {}) {
    const rawBase = options.baseUrl ?? defaultBaseUrl();
    this.baseUrl = rawBase.replace(/\/+$/, "");
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.WebSocketImpl = options.WebSocket;
    this.credentials = options.credentials ?? "include";

    this.auth = new AuthApi(this);
    this.workspaces = new WorkspacesApi(this);
    this.projects = new ProjectsApi(this);
    this.apiKeys = new ApiKeysApi(this);
    this.rules = new RulesApi(this);
    this.collections = new CollectionsApi(this);
    this.analytics = new AnalyticsApi(this);
    this.projectUsers = new ProjectUsersApi(this);
  }

  // -------------------------------------------------------------------------
  // Session (access token always in memory, never persisted by the SDK)
  // -------------------------------------------------------------------------

  getSession(): AuthSession | null {
    return this.session;
  }

  getAccessToken(): string | null {
    return this.session?.accessToken ?? null;
  }

  isAuthenticated(): boolean {
    return this.session !== null;
  }

  onAuthChange(listener: (session: AuthSession | null) => void): () => void {
    this.authListeners.add(listener);
    return () => this.authListeners.delete(listener);
  }

  /** @internal */
  setSession(session: AuthSession): void {
    this.session = {
      account: session.account,
      accessToken: session.accessToken,
      tokenType: session.tokenType ?? "Bearer",
      expiresIn: session.expiresIn,
    };
    for (const listener of [...this.authListeners]) {
      try {
        listener(this.session);
      } catch {
        // ignore
      }
    }
  }

  /** @internal */
  clearSession(): void {
    if (this.session === null) return;
    this.session = null;
    for (const listener of [...this.authListeners]) {
      try {
        listener(null);
      } catch {
        // ignore
      }
    }
  }

  /** @internal */
  resolveUrl(pathOrUrl: string): string {
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    const path = pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`;
    return `${this.baseUrl}${path}`;
  }

  // -------------------------------------------------------------------------
  // Low-level HTTP
  // -------------------------------------------------------------------------

  /** @internal */
  async fetchResponse(pathOrUrl: string, options: RequestOptions = {}): Promise<Response> {
    const method = (options.method ?? "GET").toUpperCase();
    const baseHeaders: Record<string, string> = { accept: "application/json" };
    for (const [key, value] of Object.entries(options.headers ?? {})) {
      baseHeaders[key] = value;
    }

    let bodyInit: BodyInit | undefined;
    if (options.body !== undefined) {
      if (typeof options.body === "string" || isBinaryBody(options.body)) {
        bodyInit = options.body as BodyInit;
      } else {
        bodyInit = JSON.stringify(options.body);
        if (!hasHeader(baseHeaders, "content-type")) {
          baseHeaders["content-type"] = "application/json";
        }
      }
    }

    const withToken = (token: string | null | undefined): Record<string, string> => {
      const headers = { ...baseHeaders };
      if (options.auth && token && !hasHeader(headers, "authorization")) {
        headers.Authorization = `Bearer ${token}`;
      }
      return headers;
    };

    const doFetch = async (headers: Record<string, string>): Promise<Response> => {
      try {
        return await this.fetchImpl(this.resolveUrl(pathOrUrl), {
          method,
          headers,
          body: bodyInit,
          credentials: options.credentials ?? this.credentials,
          signal: options.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        throw new BunBaseError(
          `Network error: ${error instanceof Error ? error.message : String(error)}`,
          { code: "NETWORK_ERROR" },
        );
      }
    };

    let response = await doFetch(withToken(this.session?.accessToken));

    if (options.auth && response.status === 401 && options.allowRefresh !== false && this.session) {
      try {
        const refreshed = await this.requestRefresh();
        response = await doFetch(withToken(refreshed.accessToken));
      } catch {
        // Refresh failed: surface the original 401 response to the caller.
      }
    }

    return response;
  }

  /**
   * Sends an HTTP request and returns parsed JSON, throwing BunBaseError on non-2xx.
   * Useful for endpoints not covered by a typed helper.
   */
  async request<T = unknown>(pathOrUrl: string, options: RequestOptions = {}): Promise<T> {
    const response = await this.fetchResponse(pathOrUrl, options);
    if (!response.ok) {
      const { body } = await readBody(response);
      throw errorFromBody(response.status, response.statusText, body);
    }
    if (response.status === 204) return undefined as T;
    const { body } = await readBody(response);
    return body as T;
  }

  /**
   * Raw HTTP request that never throws on HTTP error statuses. Returns status,
   * headers, body and duration — the same data the API Playground displays.
   */
  async raw(pathOrUrl: string, options: RawRequestOptions = {}): Promise<RawResponse> {
    const started = performance.now();
    const method = (options.method ?? "GET").toUpperCase();
    const response = await this.fetchResponse(pathOrUrl, {
      method,
      headers: options.headers,
      body: options.body,
      auth: options.auth === true,
      credentials: options.credentials,
      signal: options.signal,
    });
    const { text, body } = await readBody(response);
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return {
      status: response.status,
      statusText: response.statusText,
      ok: response.ok,
      headers,
      body,
      text,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      url: this.resolveUrl(pathOrUrl),
      method,
    };
  }

  /** @internal */
  async requestRefresh(): Promise<AuthSession> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const promise = (async (): Promise<AuthSession> => {
      const response = await this.fetchResponse("/v1/auth/refresh", {
        method: "POST",
        allowRefresh: false,
      });
      if (!response.ok) {
        const { body } = await readBody(response);
        const error = errorFromBody(response.status, response.statusText, body);
        if (response.status === 401) this.clearSession();
        throw error;
      }
      const { body } = await readBody(response);
      const session = body as AuthSession;
      this.setSession(session);
      return session;
    })();
    this.refreshInFlight = promise;
    promise.then(
      () => {
        if (this.refreshInFlight === promise) this.refreshInFlight = null;
      },
      () => {
        if (this.refreshInFlight === promise) this.refreshInFlight = null;
      },
    );
    return promise;
  }

  // -------------------------------------------------------------------------
  // System
  // -------------------------------------------------------------------------

  /** Calls GET /health (also returns the body for 503 degraded responses). */
  async health(): Promise<HealthStatus> {
    const response = await this.fetchResponse("/health");
    const { body } = await readBody(response);
    if (!body || typeof body !== "object") {
      throw errorFromBody(response.status, response.statusText, body);
    }
    return body as HealthStatus;
  }

  // -------------------------------------------------------------------------
  // Project-scoped data plane client
  // -------------------------------------------------------------------------

  project(projectId: string, options: ProjectClientOptions = {}): ProjectClient {
    return new ProjectClient(this, projectId, options);
  }

  realtime(
    projectId: string,
    options: Omit<RealtimeWsClientOptions, "projectId">,
  ): RealtimeWsClient {
    return new RealtimeWsClient({
      ...options,
      projectId,
      baseUrl: options.wsUrl ? undefined : (options.baseUrl ?? this.baseUrl),
      WebSocket: options.WebSocket ?? this.WebSocketImpl,
    });
  }
}

// ---------------------------------------------------------------------------
// Platform auth
// ---------------------------------------------------------------------------

export class AuthApi {
  constructor(private readonly client: BunBaseClient) {}

  private async authenticate(path: string, body: unknown): Promise<AuthSession> {
    const session = await this.client.request<AuthSession>(path, { method: "POST", body });
    this.client.setSession(session);
    return session;
  }

  signUp(input: { email: string; password: string; name?: string }): Promise<AuthSession> {
    return this.authenticate("/v1/auth/signup", input);
  }

  signIn(input: { email: string; password: string }): Promise<AuthSession> {
    return this.authenticate("/v1/auth/signin", input);
  }

  /** Rotate the refresh cookie and obtain a fresh in-memory access token. */
  refresh(): Promise<AuthSession> {
    return this.client.requestRefresh();
  }

  /**
   * Restores the session from the HttpOnly refresh cookie (e.g. after page reload).
   * Returns null when there is no valid refresh session instead of throwing.
   */
  async restoreSession(): Promise<AuthSession | null> {
    try {
      return await this.client.requestRefresh();
    } catch (error) {
      if (error instanceof BunBaseError && error.status === 401) return null;
      throw error;
    }
  }

  async signOut(): Promise<void> {
    try {
      await this.client.fetchResponse("/v1/auth/signout", { method: "POST", allowRefresh: false });
    } catch {
      // Local session is cleared even if the server is unreachable.
    } finally {
      this.client.clearSession();
    }
  }

  async me(): Promise<Account> {
    const response = await this.client.request<{ account: Account }>("/v1/auth/me", { auth: true });
    return response.account;
  }
}

// ---------------------------------------------------------------------------
// Workspaces / projects
// ---------------------------------------------------------------------------

export interface WorkspaceProjectsApi {
  list(): Promise<Project[]>;
  create(input: { name: string }): Promise<CreatedProject>;
}

export class WorkspacesApi {
  constructor(private readonly client: BunBaseClient) {}

  async list(): Promise<Workspace[]> {
    const response = await this.client.request<{ workspaces: Workspace[] }>("/v1/workspaces", {
      auth: true,
    });
    return response.workspaces;
  }

  async create(input: { name: string }): Promise<Workspace> {
    const response = await this.client.request<{ workspace: Workspace }>("/v1/workspaces", {
      method: "POST",
      body: input,
      auth: true,
    });
    return response.workspace;
  }

  projects(workspaceId: string): WorkspaceProjectsApi {
    return {
      list: () => this.client.projects.list(workspaceId),
      create: (input) => this.client.projects.create(workspaceId, input),
    };
  }
}

export class ProjectsApi {
  constructor(private readonly client: BunBaseClient) {}

  async list(workspaceId: string): Promise<Project[]> {
    const response = await this.client.request<{ projects: Project[] }>(
      `/v1/workspaces/${enc(workspaceId)}/projects`,
      { auth: true },
    );
    return response.projects;
  }

  create(workspaceId: string, input: { name: string }): Promise<CreatedProject> {
    return this.client.request<CreatedProject>(`/v1/workspaces/${enc(workspaceId)}/projects`, {
      method: "POST",
      body: input,
      auth: true,
    });
  }

  async get(projectId: string): Promise<ProjectOverview> {
    const response = await this.client.request<{ project: ProjectOverview }>(
      `/v1/projects/${enc(projectId)}`,
      { auth: true },
    );
    return response.project;
  }

  async delete(projectId: string): Promise<void> {
    await this.client.request<void>(`/v1/projects/${enc(projectId)}`, {
      method: "DELETE",
      auth: true,
    });
  }
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

export class ApiKeysApi {
  constructor(private readonly client: BunBaseClient) {}

  async list(projectId: string): Promise<ApiKeyRecord[]> {
    const response = await this.client.request<{ apiKeys: ApiKeyRecord[] }>(
      `/v1/projects/${enc(projectId)}/api-keys`,
      { auth: true },
    );
    return response.apiKeys;
  }

  async create(
    projectId: string,
    input: { type: "public" | "secret"; name?: string },
  ): Promise<ApiKeyRecord> {
    const response = await this.client.request<{ apiKey: ApiKeyRecord }>(
      `/v1/projects/${enc(projectId)}/api-keys`,
      { method: "POST", body: input, auth: true },
    );
    return response.apiKey;
  }

  async revoke(projectId: string, keyId: string): Promise<void> {
    await this.client.request<void>(
      `/v1/projects/${enc(projectId)}/api-keys/${enc(keyId)}`,
      { method: "DELETE", auth: true },
    );
  }
}

// ---------------------------------------------------------------------------
// Security rules
// ---------------------------------------------------------------------------

export class RulesApi {
  constructor(private readonly client: BunBaseClient) {}

  async get(projectId: string): Promise<RulesState> {
    const response = await this.client.request<{ rules: RulesState }>(
      `/v1/projects/${enc(projectId)}/rules`,
      { auth: true },
    );
    return response.rules;
  }

  async saveDraft(projectId: string, rules: unknown): Promise<RulesState> {
    const response = await this.client.request<{ rules: RulesState }>(
      `/v1/projects/${enc(projectId)}/rules`,
      { method: "PUT", body: { rules }, auth: true },
    );
    return response.rules;
  }

  async publish(projectId: string): Promise<RulesState> {
    const response = await this.client.request<{ rules: RulesState }>(
      `/v1/projects/${enc(projectId)}/rules/publish`,
      { method: "POST", auth: true },
    );
    return response.rules;
  }

  async test(projectId: string, input: RuleTestInput): Promise<RuleTestResult> {
    const response = await this.client.request<{ result: RuleTestResult }>(
      `/v1/projects/${enc(projectId)}/rules/test`,
      { method: "POST", body: input, auth: true },
    );
    return response.result;
  }
}

// ---------------------------------------------------------------------------
// Collections (owner / console)
// ---------------------------------------------------------------------------

export class CollectionsApi {
  constructor(private readonly client: BunBaseClient) {}

  async list(projectId: string): Promise<CollectionRecord[]> {
    const response = await this.client.request<{ collections: CollectionRecord[] }>(
      `/v1/projects/${enc(projectId)}/collections`,
      { auth: true },
    );
    return response.collections;
  }

  async create(projectId: string, input: string | { name: string }): Promise<CollectionRecord> {
    const name = typeof input === "string" ? input : input.name;
    const response = await this.client.request<{ collection: CollectionRecord }>(
      `/v1/projects/${enc(projectId)}/collections`,
      { method: "POST", body: { name }, auth: true },
    );
    return response.collection;
  }

  async delete(projectId: string, name: string): Promise<void> {
    await this.client.request<void>(
      `/v1/projects/${enc(projectId)}/collections/${enc(name)}`,
      { method: "DELETE", auth: true },
    );
  }
}

// ---------------------------------------------------------------------------
// Project users (owner-only listing)
// ---------------------------------------------------------------------------

export class ProjectUsersApi {
  constructor(private readonly client: BunBaseClient) {}

  async list(projectId: string, options: { limit?: number } = {}): Promise<ProjectUserSummary[]> {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    const qs = params.toString();
    const response = await this.client.request<{ users: ProjectUserSummary[] }>(
      `/v1/projects/${enc(projectId)}/auth/users${qs ? `?${qs}` : ""}`,
      { auth: true },
    );
    return response.users;
  }

  /** Owner-only profile data update (merge). Use `{ data: { role: "manager" } }` to promote a user. */
  async update(
    projectId: string,
    userId: string,
    input: { data: Record<string, unknown> },
  ): Promise<ProjectUserSummary> {
    const response = await this.client.request<{ user: ProjectUserSummary }>(
      `/v1/projects/${enc(projectId)}/auth/users/${enc(userId)}`,
      { method: "PATCH", auth: true, body: input },
    );
    return response.user;
  }
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export class AnalyticsApi {
  constructor(private readonly client: BunBaseClient) {}

  async overview(
    projectId: string,
    options: { window?: AnalyticsWindow; signal?: AbortSignal } = {},
  ): Promise<AnalyticsOverview> {
    const params = new URLSearchParams();
    if (options.window) params.set("window", options.window);
    const qs = params.toString();
    const response = await this.client.request<{ analytics: AnalyticsOverview }>(
      `/v1/projects/${enc(projectId)}/analytics/overview${qs ? `?${qs}` : ""}`,
      { auth: true, signal: options.signal },
    );
    return response.analytics;
  }
}

// ---------------------------------------------------------------------------
// Project-scoped client: end-user auth + data plane + realtime
// ---------------------------------------------------------------------------

export interface ProjectClientOptions {
  /** Public or secret API key for this project. */
  apiKey?: MaybeGetter<string | null | undefined>;
  /** Optional project-user JWT or platform owner JWT (string or getter). */
  token?: MaybeGetter<string | null | undefined>;
  WebSocket?: typeof WebSocket;
}

export class ProjectClient {
  readonly auth: ProjectAuthApi;
  readonly realtime: ProjectRealtimeApi;

  constructor(
    private readonly client: BunBaseClient,
    readonly projectId: string,
    private readonly options: ProjectClientOptions = {},
  ) {
    this.auth = new ProjectAuthApi(this);
    this.realtime = new ProjectRealtimeApi(this);
  }

  /** @internal */
  get bunbase(): BunBaseClient {
    return this.client;
  }

  /** @internal */
  get tokenOption(): MaybeGetter<string | null | undefined> | undefined {
    return this.options.token;
  }

  /** @internal */
  get webSocketImpl(): typeof WebSocket | undefined {
    return this.options.WebSocket;
  }

  /** @internal */
  resolveApiKey(): string {
    const apiKey = resolveGetter(this.options.apiKey);
    if (typeof apiKey !== "string" || apiKey.length === 0) {
      throw new BunBaseError("API key is required for project operations", {
        code: "MISSING_API_KEY",
        status: 401,
      });
    }
    return apiKey;
  }

  /** @internal */
  resolveToken(): string | undefined {
    const token = resolveGetter(this.options.token);
    return typeof token === "string" && token.length > 0 ? token : undefined;
  }

  /** @internal */
  dataHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "x-api-key": this.resolveApiKey() };
    const token = this.resolveToken();
    if (token) headers.authorization = `Bearer ${token}`;
    return headers;
  }

  documents(collection: string): DocumentsApi {
    return new DocumentsApi(this, collection);
  }

  /** Alias separating data-plane access from management APIs. */
  get data(): { documents: (collection: string) => DocumentsApi; realtime: ProjectRealtimeApi } {
    return {
      documents: (collection: string) => this.documents(collection),
      realtime: this.realtime,
    };
  }
}

export class ProjectAuthApi {
  constructor(private readonly project: ProjectClient) {}

  async signUp(input: {
    email: string;
    password: string;
    data?: Record<string, unknown>;
  }): Promise<ProjectUserSession> {
    return this.project.bunbase.request<ProjectUserSession>(
      `/v1/projects/${enc(this.project.projectId)}/auth/signup`,
      {
        method: "POST",
        headers: { "x-api-key": this.project.resolveApiKey() },
        body: input,
      },
    );
  }

  async signIn(input: { email: string; password: string }): Promise<ProjectUserSession> {
    return this.project.bunbase.request<ProjectUserSession>(
      `/v1/projects/${enc(this.project.projectId)}/auth/signin`,
      {
        method: "POST",
        headers: { "x-api-key": this.project.resolveApiKey() },
        body: input,
      },
    );
  }

  /** Returns the end user for the current project token (or an explicit token). */
  async me(token?: string): Promise<ProjectUser> {
    const bearer = token ?? this.project.resolveToken();
    if (!bearer) {
      throw new BunBaseError("Missing project user token", { code: "MISSING_TOKEN", status: 401 });
    }
    const response = await this.project.bunbase.request<{
      user: { id: string; email: string | null; data?: Record<string, unknown>; createdAt?: string };
    }>(
      `/v1/projects/${enc(this.project.projectId)}/auth/me`,
      {
        headers: {
          "x-api-key": this.project.resolveApiKey(),
          authorization: `Bearer ${bearer}`,
        },
      },
    );
    return {
      id: response.user.id,
      projectId: this.project.projectId,
      email: response.user.email ?? "",
      data: response.user.data ?? {},
      createdAt: response.user.createdAt ?? "",
    };
  }
}

export class DocumentsApi {
  private readonly basePath: string;

  constructor(
    private readonly project: ProjectClient,
    private readonly collection: string,
  ) {
    this.basePath = `/v1/projects/${enc(project.projectId)}/collections/${enc(collection)}/documents`;
  }

  async list(options: ListDocumentsOptions = {}): Promise<ListDocumentsResult> {
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set("limit", String(options.limit));
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.order) params.set("order", options.order);
    if (options.where !== undefined) params.set("where", JSON.stringify(options.where));
    const qs = params.toString();
    return this.project.bunbase.request<ListDocumentsResult>(`${this.basePath}${qs ? `?${qs}` : ""}`, {
      headers: this.project.dataHeaders(),
    });
  }

  async create(input: { data: DocumentData; id?: string }): Promise<DocumentRecord> {
    const response = await this.project.bunbase.request<{ document: DocumentRecord }>(this.basePath, {
      method: "POST",
      headers: this.project.dataHeaders(),
      body: { data: input.data, ...(input.id !== undefined ? { id: input.id } : {}) },
    });
    return response.document;
  }

  async get(id: string): Promise<DocumentRecord> {
    const response = await this.project.bunbase.request<{ document: DocumentRecord }>(
      `${this.basePath}/${enc(id)}`,
      { headers: this.project.dataHeaders() },
    );
    return response.document;
  }

  async update(
    id: string,
    data: DocumentData,
    options: { merge?: boolean } = {},
  ): Promise<DocumentRecord> {
    const body: { data: DocumentData; merge?: boolean } = { data };
    if (options.merge === false) body.merge = false;
    const response = await this.project.bunbase.request<{ document: DocumentRecord }>(
      `${this.basePath}/${enc(id)}`,
      { method: "PATCH", headers: this.project.dataHeaders(), body },
    );
    return response.document;
  }

  async replace(id: string, data: DocumentData): Promise<DocumentRecord> {
    const response = await this.project.bunbase.request<{ document: DocumentRecord }>(
      `${this.basePath}/${enc(id)}`,
      { method: "PUT", headers: this.project.dataHeaders(), body: { data } },
    );
    return response.document;
  }

  async delete(id: string): Promise<void> {
    await this.project.bunbase.request<void>(`${this.basePath}/${enc(id)}`, {
      method: "DELETE",
      headers: this.project.dataHeaders(),
    });
  }
}

export class ProjectRealtimeApi {
  constructor(private readonly project: ProjectClient) {}

  private path(path: string): string {
    return `/v1/projects/${enc(this.project.projectId)}/realtime/path${normalizeRealtimePath(path)}`;
  }

  async get(path: string): Promise<RealtimeNode> {
    const response = await this.project.bunbase.request<{ node: RealtimeNode }>(this.path(path), {
      headers: this.project.dataHeaders(),
    });
    return response.node;
  }

  async set(path: string, value: unknown): Promise<RealtimeNode> {
    const response = await this.project.bunbase.request<{ node: RealtimeNode }>(this.path(path), {
      method: "PUT",
      headers: this.project.dataHeaders(),
      body: { value },
    });
    return response.node;
  }

  async update(path: string, value: unknown): Promise<RealtimeNode> {
    const response = await this.project.bunbase.request<{ node: RealtimeNode }>(this.path(path), {
      method: "PATCH",
      headers: this.project.dataHeaders(),
      body: { value },
    });
    return response.node;
  }

  async delete(path: string): Promise<void> {
    await this.project.bunbase.request<void>(this.path(path), {
      method: "DELETE",
      headers: this.project.dataHeaders(),
    });
  }

  /** Creates a WebSocket client using this project's API key and token getter. */
  ws(
    options: {
      token?: MaybeGetter<string | null | undefined>;
      reconnect?: boolean;
      maxReconnectDelayMs?: number;
      requestTimeoutMs?: number;
      baseUrl?: string;
      wsUrl?: string;
      WebSocket?: typeof WebSocket;
    } = {},
  ): RealtimeWsClient {
    const token = "token" in options ? options.token : this.project.tokenOption;
    return new RealtimeWsClient({
      projectId: this.project.projectId,
      apiKey: () => this.project.resolveApiKey(),
      token,
      baseUrl: options.baseUrl ?? this.project.bunbase.baseUrl,
      wsUrl: options.wsUrl,
      WebSocket: options.WebSocket ?? this.project.webSocketImpl,
      reconnect: options.reconnect,
      maxReconnectDelayMs: options.maxReconnectDelayMs,
      requestTimeoutMs: options.requestTimeoutMs,
    });
  }
}

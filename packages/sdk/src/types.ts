// ---------------------------------------------------------------------------
// Shared API types (mirror the BunBase REST responses)
// ---------------------------------------------------------------------------

export interface Account {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  createdAt: string;
}

export interface AuthSession {
  account: Account;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

export interface Workspace {
  id: string;
  accountId: string;
  name: string;
  createdAt: string;
}

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  status: "active" | "suspended" | "deleted";
  createdAt: string;
  updatedAt: string;
}

export interface ProjectOverview extends Project {
  stats: {
    collections: number;
    documents: number;
    realtimeNodes: number;
    apiKeys: number;
  };
  publicKeys: {
    id: string;
    name: string;
    key: string;
    createdAt: string;
  }[];
}

export interface ApiKeyRecord {
  id: string;
  projectId: string;
  type: "public" | "secret";
  name: string;
  prefix: string;
  publicKey?: string;
  /** Plaintext key — only present on creation. */
  key?: string;
  createdAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

export interface CreatedProject {
  project: Project;
  apiKeys: {
    public: ApiKeyRecord;
    secret: ApiKeyRecord;
  };
}

export interface RulesState {
  projectId: string;
  draft: unknown;
  published: unknown;
  version: number;
  updatedAt: string;
  publishedAt: string | null;
}

export interface RuleTestInput {
  rules?: unknown;
  useDraft?: boolean;
  action: string;
  collection?: string;
  path?: string;
  auth?: { uid?: string; email?: string } | null;
  document?: unknown;
  requestData?: unknown;
  method?: string;
}

export interface RuleTestResult {
  allowed: boolean;
  reason: string;
  action: string;
  evaluated: "collection" | "realtime";
}

export interface CollectionRecord {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
}

export type DocumentData = Record<string, unknown>;

export interface DocumentRecord {
  id: string;
  projectId: string;
  collection: string;
  data: DocumentData;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ListDocumentsOptions {
  limit?: number;
  cursor?: string;
  order?: "asc" | "desc";
  where?: DocumentData;
}

export interface ListDocumentsResult {
  documents: DocumentRecord[];
  nextCursor: string | null;
}

export interface ProjectUser {
  id: string;
  projectId: string;
  email: string;
  data: DocumentData;
  createdAt: string;
}

export interface ProjectUserSummary {
  id: string;
  email: string;
  data: DocumentData;
  createdAt: string;
}

export interface ProjectUserSession {
  user: ProjectUser;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

export interface RealtimeNode {
  path: string;
  value: unknown;
  version: number;
  updatedAt: string | null;
  exists: boolean;
}

export interface HealthStatus {
  status: "ok" | "degraded";
  services: {
    postgres: boolean;
    redis: boolean;
    kafka: boolean;
  };
  timestamp: string;
}

export type AnalyticsWindow = "15m" | "1h" | "24h" | "7d";

export interface AnalyticsSeriesPoint {
  timestamp: string;
  requests: number;
  errors: number;
  avgLatencyMs: number;
}

export interface AnalyticsEndpointRow {
  method: string;
  path: string;
  requests: number;
  errors: number;
  avgLatencyMs: number;
}

export interface AnalyticsOverview {
  window: AnalyticsWindow;
  windowMs: number;
  requests: number;
  errors: number;
  errorRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  activeConnections: number;
  activeSubscriptions: number;
  series: AnalyticsSeriesPoint[];
  endpoints: AnalyticsEndpointRow[];
  statusCodes: { status: number; count: number }[];
  recentErrors: {
    method: string;
    path: string;
    status: number;
    durationMs: number;
    createdAt: string;
  }[];
}

export interface RawRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  /** Attach the in-memory platform access token (with automatic refresh on 401). */
  auth?: boolean;
  credentials?: RequestCredentials;
  signal?: AbortSignal;
}

export interface RawResponse {
  status: number;
  statusText: string;
  ok: boolean;
  headers: Record<string, string>;
  body: unknown;
  text: string;
  durationMs: number;
  url: string;
  method: string;
}

// ---------------------------------------------------------------------------
// WebSocket protocol
// ---------------------------------------------------------------------------

export type RealtimeStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface RealtimeEventMessage {
  type: "event";
  subscription: string;
  channel: string;
  eventId: string;
  eventType: string;
  data: any;
  createdAt: string;
}

export interface RealtimeSnapshot extends RealtimeNode {}

export interface RealtimeSubscriptionHandlers {
  onEvent?: (event: RealtimeEventMessage) => void;
  onSnapshot?: (snapshot: RealtimeSnapshot) => void;
}

export interface RealtimeSubscribeResult {
  subscription: string;
  snapshot?: RealtimeSnapshot;
}

export interface RealtimeSubscription extends RealtimeSubscribeResult {
  unsubscribe(): Promise<void>;
}

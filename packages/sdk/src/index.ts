import { BunBaseClient, type BunBaseClientOptions } from "./client";

export {
  BunBaseClient,
  AuthApi,
  WorkspacesApi,
  ProjectsApi,
  ApiKeysApi,
  RulesApi,
  CollectionsApi,
  ProjectUsersApi,
  AnalyticsApi,
  ProjectClient,
  ProjectAuthApi,
  DocumentsApi,
  ProjectRealtimeApi,
  type BunBaseClientOptions,
  type FetchLike,
  type RequestOptions,
  type WorkspaceProjectsApi,
  type ProjectClientOptions,
} from "./client";

export { BunBaseError, isBunBaseError, toBunBaseError, type BunBaseErrorOptions } from "./errors";
export {
  RealtimeWsClient,
  normalizeRealtimePath,
  isRealtimeSubscribeResult,
  type RealtimeWsClientOptions,
  type MaybeGetter,
} from "./realtime";
export type * from "./types";

/** Convenience factory: `const client = createClient({ baseUrl: "http://localhost:3000" })`. */
export function createClient(options: BunBaseClientOptions = {}): BunBaseClient {
  return new BunBaseClient(options);
}

/** Default export mirrors the named `createClient` helper for CommonJS-style ergonomics. */
export default createClient;

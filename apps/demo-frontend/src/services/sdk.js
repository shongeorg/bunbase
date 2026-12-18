import { createClient } from "@bunbase/sdk";

/**
 * Empty string means "same origin": in development Vite proxies /v1 and /health
 * to BunBase (http://localhost:3000). Set VITE_API_URL to call BunBase directly.
 */
export const API_BASE_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

/** Shared console SDK client. The platform access token lives only in its memory. */
export const sdk = createClient({ baseUrl: API_BASE_URL });

/** Fresh, isolated SDK client — used by the SDK Demo page like a third-party app would. */
export function createFreshClient() {
  return createClient({ baseUrl: API_BASE_URL });
}

export function getDisplayApiUrl() {
  if (API_BASE_URL) return API_BASE_URL;
  if (typeof window !== "undefined" && window.location?.origin) return window.location.origin;
  return "http://localhost:3000";
}

export function getPublicKey(project) {
  return project?.publicKeys?.[0]?.key ?? null;
}

/**
 * Creates a project-scoped data-plane client.
 * @param {string} projectId
 * @param {string} publicKey
 * @param {string | (() => string | null | undefined) | undefined} token
 */
export function createProjectClient(projectId, publicKey, token) {
  if (!publicKey) {
    throw new Error("This project has no active public API key. Create one on the API Keys page.");
  }
  return sdk.project(projectId, { apiKey: publicKey, token });
}

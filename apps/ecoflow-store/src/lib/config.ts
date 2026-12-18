/** Public (non-secret) BunBase project coordinates for the EcoFlow demo shop. */
export const PROJECT_ID =
  import.meta.env.PUBLIC_BUNBASE_PROJECT_ID ?? "proj_NG3WViJKqjTtztfbTvLI";

export const PUBLIC_KEY =
  import.meta.env.PUBLIC_BUNBASE_PUBLIC_KEY ??
  "bb_pk_live_XaAyDTYNdXdn9-Yy2U3WUgPR9To1PeOS";

/**
 * Empty string means "same origin": in dev Astro proxies /v1 + WebSocket to
 * BunBase on :3000. Set PUBLIC_BUNBASE_API_URL for direct cross-origin calls.
 */
export const CLIENT_API_URL = (import.meta.env.PUBLIC_BUNBASE_API_URL ?? "").replace(/\/+$/, "");

export const STORE = {
  name: "EcoFlow Store",
  city: "Київ",
  phone: "+380 44 000 24 15",
  email: "hello@ecoflow-store.ua",
  address: "м. Київ, вул. Хрещатик, 22 (самовивіз)",
  hours: "Щодня 09:00–20:00",
};

export function assetUrl(path: string | undefined): string {
  if (!path) return "/assets/products/delta-2.svg";
  if (/^(https?:)?\/\//.test(path) || path.startsWith("/")) return path;
  return `/${path}`;
}

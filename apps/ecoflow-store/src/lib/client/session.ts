import type { ProjectSessionUser, SessionState } from "../types";

const STORAGE_KEY = "ecoflow.session.v1";

let current: SessionState | null = null;
let loaded = false;

function safeStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function load(): SessionState | null {
  if (loaded) return current;
  loaded = true;
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionState;
    if (
      parsed &&
      typeof parsed.accessToken === "string" &&
      parsed.user &&
      typeof parsed.user.id === "string" &&
      typeof parsed.user.email === "string"
    ) {
      if (typeof parsed.expiresAt === "number" && parsed.expiresAt > 0 && parsed.expiresAt < Date.now()) {
        storage.removeItem(STORAGE_KEY);
        return null;
      }
      current = parsed;
    }
  } catch {
    storage.removeItem(STORAGE_KEY);
  }
  return current;
}

function persist() {
  const storage = safeStorage();
  if (!storage) return;
  try {
    if (current) storage.setItem(STORAGE_KEY, JSON.stringify(current));
    else storage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be unavailable in private mode; in-memory session still works.
  }
}

function notify() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("ecoflow:auth", { detail: current }));
}

export function getSession(): SessionState | null {
  return load();
}

export function getAccessToken(): string | null {
  return load()?.accessToken ?? null;
}

export function getCurrentUser(): ProjectSessionUser | null {
  return load()?.user ?? null;
}

export function getRole(): string {
  const role = load()?.user?.data?.role;
  return typeof role === "string" ? role : "guest";
}

export function isManager(): boolean {
  return getRole() === "manager";
}

export function setSession(input: {
  accessToken: string;
  expiresIn?: number;
  user: ProjectSessionUser;
}) {
  loaded = true;
  current = {
    accessToken: input.accessToken,
    expiresAt: Date.now() + Math.max(0, input.expiresIn ?? 3600) * 1000,
    user: {
      id: input.user.id,
      email: input.user.email,
      data: input.user.data ?? {},
    },
  };
  persist();
  notify();
}

export function clearSession() {
  loaded = true;
  current = null;
  persist();
  notify();
}

export function sessionDisplayName(session: SessionState | null = getSession()): string {
  if (!session) return "";
  const data = session.user.data ?? {};
  const name = data.displayName ?? data.name ?? (typeof data.fullName === "string" ? data.fullName : "");
  return typeof name === "string" && name.trim().length > 0 ? name : session.user.email.split("@")[0]!;
}

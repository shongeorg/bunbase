import { expect } from "bun:test";
import { BunBaseError, createClient } from "@bunbase/sdk";

/** Base URL of the BunBase API. Start it with `bun run dev` at the repo root. */
export const API_URL = (process.env.API_URL ?? "http://localhost:3000").replace(/\/+$/, "");
export const PASSWORD = "password123";

export function uniqueSuffix() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor(check, timeoutMs = 10_000, description = "condition") {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = check();
    if (value) return value;
    await sleep(40);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

/**
 * Minimal cookie jar for the refresh cookie (bb_refresh). Bun's fetch does not
 * persist cookies like a browser, so this emulates the console's browser session.
 */
export function createCookieJar() {
  let refreshCookie = null;
  const fetchWithCookies = async (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (refreshCookie && !headers.has("cookie")) headers.set("cookie", refreshCookie);
    const response = await fetch(input, { ...init, headers });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) {
      const match = /bb_refresh=([^;]*)/.exec(setCookie);
      if (match) refreshCookie = match[1] ? `bb_refresh=${match[1]}` : null;
    }
    return response;
  };
  return {
    fetch: fetchWithCookies,
    getRefreshCookie: () => refreshCookie,
    setRefreshCookie: (value) => {
      refreshCookie = value;
    },
  };
}

export function createJarClient() {
  const jar = createCookieJar();
  const client = createClient({ baseUrl: API_URL, fetch: jar.fetch });
  return { jar, client };
}

export async function expectBunBaseError(promise, expected = {}) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BunBaseError);
    if (expected.status !== undefined) expect(error.status).toBe(expected.status);
    if (expected.code !== undefined) expect(error.code).toBe(expected.code);
    return error;
  }
  throw new Error(`Expected BunBaseError ${JSON.stringify(expected)} but the promise resolved`);
}

/**
 * Creates a fresh platform account, workspace and project with default keys.
 * Call `cleanup()` in a finally block.
 */
export async function createOwnerWithProject(label) {
  const suffix = uniqueSuffix();
  const { jar, client } = createJarClient();
  const email = `${label}-${suffix}@example.com`;
  const session = await client.auth.signUp({ email, password: PASSWORD, name: `${label} Tester` });
  const workspace = await client.workspaces.create({ name: `${label} Workspace ${suffix}` });
  const created = await client.projects.create(workspace.id, { name: `${label} Project ${suffix}` });
  const projectId = created.project.id;
  const publicKey = created.apiKeys.public.key;
  const secretKey = created.apiKeys.secret.key;
  let deleted = false;

  return {
    client,
    jar,
    email,
    password: PASSWORD,
    session,
    workspace,
    project: created.project,
    projectId,
    publicKey,
    secretKey,
    created,
    async cleanup() {
      if (deleted) return;
      deleted = true;
      if (client.isAuthenticated()) {
        await client.projects.delete(projectId).catch(() => {});
        await client.auth.signOut().catch(() => {});
      }
    },
  };
}

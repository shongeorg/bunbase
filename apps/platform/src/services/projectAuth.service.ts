import { withProject } from "../db/client";
import { hashPassword, signJwt, verifyJwt, verifyPassword } from "../lib/crypto";
import { conflict, notFound, unauthorized } from "../lib/errors";
import { newProjectUserId } from "../lib/ids";
import type { RuleAuthContext } from "../lib/rules";
import { normalizeEmail, validatePassword } from "./auth.service";

export interface ProjectUser {
  id: string;
  projectId: string;
  email: string;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface ProjectUserSession {
  user: ProjectUser;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

const PROJECT_TOKEN_TTL_SECONDS = 3600;
export const DEFAULT_PROJECT_USER_ROLE = "customer";

function roleFromData(data: Record<string, unknown>): string {
  return typeof data.role === "string" && data.role.trim().length > 0
    ? data.role.trim()
    : DEFAULT_PROJECT_USER_ROLE;
}

function mapProjectUser(row: Record<string, any>): ProjectUser {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    email: String(row.email),
    data: (row.data ?? {}) as Record<string, unknown>,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

async function issueProjectToken(user: ProjectUser): Promise<ProjectUserSession> {
  const { token, expiresAt } = await signJwt(
    {
      sub: user.id,
      typ: "project_user",
      aud: user.projectId,
      uid: user.id,
      email: user.email,
      role: roleFromData(user.data),
    },
    PROJECT_TOKEN_TTL_SECONDS,
  );
  return {
    user,
    accessToken: token,
    tokenType: "Bearer",
    expiresIn: Math.max(0, expiresAt - Math.floor(Date.now() / 1000)),
  };
}

export async function signUpProjectUser(
  projectId: string,
  input: { email: string; password: string; data?: Record<string, unknown> },
): Promise<ProjectUserSession> {
  const email = normalizeEmail(input.email);
  validatePassword(input.password);
  const extraData =
    input.data && typeof input.data === "object" && !Array.isArray(input.data) ? input.data : {};
  // Self-service signup can never grant a privileged role: roles are owner-managed.
  const safeData = { ...extraData, role: DEFAULT_PROJECT_USER_ROLE };
  const passwordHash = await hashPassword(input.password);
  const id = newProjectUserId();

  return withProject(projectId, async (tx) => {
    const existing = await tx`
      select id from project_data.project_users
      where project_id = ${projectId} and lower(email) = ${email}
      limit 1
    `;
    if (existing.length > 0) {
      throw conflict("A project user with this email already exists", "PROJECT_USER_EXISTS");
    }
    const rows = await tx`
      insert into project_data.project_users (id, project_id, email, password_hash, data)
      values (${id}, ${projectId}, ${email}, ${passwordHash}, ${tx.json(safeData)})
      returning *
    `;
    return issueProjectToken(mapProjectUser(rows[0] as Record<string, any>));
  });
}

export async function signInProjectUser(
  projectId: string,
  input: { email: string; password: string },
): Promise<ProjectUserSession> {
  const email = normalizeEmail(input.email);
  if (typeof input.password !== "string" || input.password.length === 0) {
    throw unauthorized("Invalid email or password", "INVALID_CREDENTIALS");
  }

  const row = await withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.project_users
      where project_id = ${projectId} and lower(email) = ${email}
      limit 1
    `;
    return rows[0] as Record<string, any> | undefined;
  });

  if (!row) throw unauthorized("Invalid email or password", "INVALID_CREDENTIALS");
  const ok = await verifyPassword(input.password, String(row.password_hash));
  if (!ok) throw unauthorized("Invalid email or password", "INVALID_CREDENTIALS");
  return issueProjectToken(mapProjectUser(row));
}

export interface ProjectUserSummary {
  id: string;
  email: string;
  data: Record<string, unknown>;
  createdAt: string;
}

/** Owner-only update of a project user's profile data (e.g. promote to `role: "manager"`). */
export async function updateProjectUserData(
  projectId: string,
  userId: string,
  patch: Record<string, unknown>,
): Promise<ProjectUserSummary> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    throw conflict("Profile data must be an object", "INVALID_PROJECT_USER_DATA");
  }
  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.project_users
      where project_id = ${projectId} and id = ${userId}
      limit 1
    `;
    const existing = rows[0] as Record<string, any> | undefined;
    if (!existing) throw notFound("Project user not found", "PROJECT_USER_NOT_FOUND");
    const currentData = (existing.data ?? {}) as Record<string, unknown>;
    const nextData = { ...currentData, ...patch };
    if (typeof nextData.role !== "string" || nextData.role.trim().length === 0) {
      nextData.role = DEFAULT_PROJECT_USER_ROLE;
    }
    const updated = await tx`
      update project_data.project_users
      set data = ${tx.json(nextData)}
      where project_id = ${projectId} and id = ${userId}
      returning id, email, data, created_at
    `;
    const row = updated[0] as Record<string, any>;
    return {
      id: String(row.id),
      email: String(row.email),
      data: (row.data ?? {}) as Record<string, unknown>,
      createdAt: new Date(row.created_at).toISOString(),
    };
  });
}

export async function getProjectUser(
  projectId: string,
  userId: string,
): Promise<ProjectUserSummary> {
  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select id, email, data, created_at from project_data.project_users
      where project_id = ${projectId} and id = ${userId}
      limit 1
    `;
    const row = rows[0] as Record<string, any> | undefined;
    if (!row) throw notFound("Project user not found", "PROJECT_USER_NOT_FOUND");
    return {
      id: String(row.id),
      email: String(row.email),
      data: (row.data ?? {}) as Record<string, unknown>,
      createdAt: new Date(row.created_at).toISOString(),
    };
  });
}

/** Owner-only list of end users registered in a project (never includes password hashes). */
export async function listProjectUsers(projectId: string, limit = 100): Promise<ProjectUserSummary[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 100, 1), 500);
  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select id, email, data, created_at from project_data.project_users
      where project_id = ${projectId}
      order by created_at desc
      limit ${safeLimit}
    `;
    return rows.map((row: any) => ({
      id: String(row.id),
      email: String(row.email),
      data: (row.data ?? {}) as Record<string, unknown>,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  });
}

/** Verifies a project-scoped end-user JWT and returns the rules auth context. */
export async function verifyProjectUserToken(
  token: string,
  projectId: string,
): Promise<RuleAuthContext> {
  const claims = await verifyJwt(token);
  if (claims.typ !== "project_user" || claims.aud !== projectId) {
    throw unauthorized("Token is not valid for this project", "INVALID_PROJECT_TOKEN");
  }
  return {
    uid: String(claims.sub),
    email: typeof claims.email === "string" ? claims.email : undefined,
    token: claims,
  };
}

export const projectAccessTokenTtlSeconds = PROJECT_TOKEN_TTL_SECONDS;

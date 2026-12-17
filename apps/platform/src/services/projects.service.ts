import { appSql, withProject } from "../db/client";
import { randomToken, sha256Hex } from "../lib/crypto";
import { badRequest, notFound, unauthorized } from "../lib/errors";
import { newApiKeyId, newProjectId, newWorkspaceId } from "../lib/ids";

// ---------------------------------------------------------------------------
// Workspaces
// ---------------------------------------------------------------------------

export interface Workspace {
  id: string;
  accountId: string;
  name: string;
  createdAt: string;
}

export async function listWorkspaces(accountId: string): Promise<Workspace[]> {
  const rows = await appSql`
    select id, account_id, name, created_at from platform.workspaces
    where account_id = ${accountId} order by created_at asc
  `;
  return rows.map((row: any) => ({
    id: String(row.id),
    accountId: String(row.account_id),
    name: String(row.name),
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

export async function createWorkspace(accountId: string, name: string): Promise<Workspace> {
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (cleanName.length < 1 || cleanName.length > 120) {
    throw badRequest("Workspace name must be 1-120 characters", "INVALID_NAME");
  }
  const id = newWorkspaceId();
  const rows = await appSql`
    insert into platform.workspaces (id, account_id, name)
    values (${id}, ${accountId}, ${cleanName})
    returning id, account_id, name, created_at
  `;
  const row = rows[0]!;
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    name: String(row.name),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function assertWorkspaceOwned(accountId: string, workspaceId: string): Promise<void> {
  const rows = await appSql`
    select id from platform.workspaces where id = ${workspaceId} and account_id = ${accountId} limit 1
  `;
  if (rows.length === 0) throw notFound("Workspace not found", "WORKSPACE_NOT_FOUND");
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

export interface ApiKeyRecord {
  id: string;
  projectId: string;
  type: "public" | "secret";
  name: string;
  prefix: string;
  publicKey?: string;
  createdAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  /** Plaintext key returned only once, at creation. */
  key?: string;
}

function mapKeyRow(row: Record<string, any>, includeKey?: string): ApiKeyRecord {
  const record: ApiKeyRecord = {
    id: String(row.id),
    projectId: String(row.project_id),
    type: row.type as "public" | "secret",
    name: String(row.name),
    prefix: String(row.key_prefix),
    createdAt: new Date(row.created_at).toISOString(),
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
  };
  if (row.type === "public" && row.public_value) record.publicKey = String(row.public_value);
  if (includeKey) record.key = includeKey;
  return record;
}

function generateApiKey(type: "public" | "secret"): { key: string; prefix: string; hash: string } {
  const kind = type === "public" ? "pk" : "sk";
  const key = `bb_${kind}_live_${randomToken(24)}`;
  return { key, prefix: key.slice(0, 16), hash: sha256Hex(key) };
}

export async function createApiKey(
  projectId: string,
  type: "public" | "secret",
  name = "default",
): Promise<ApiKeyRecord> {
  if (type !== "public" && type !== "secret") {
    throw badRequest("Key type must be 'public' or 'secret'", "INVALID_KEY_TYPE");
  }
  const cleanName = typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : "default";
  const id = newApiKeyId();
  const key = generateApiKey(type);
  const rows = await appSql`
    insert into platform.api_keys (id, project_id, type, name, key_prefix, key_hash, public_value)
    values (${id}, ${projectId}, ${type}, ${cleanName}, ${key.prefix}, ${key.hash},
            ${type === "public" ? key.key : null})
    returning *
  `;
  return mapKeyRow(rows[0] as Record<string, any>, key.key);
}

export async function listApiKeys(projectId: string): Promise<ApiKeyRecord[]> {
  const rows = await appSql`
    select * from platform.api_keys where project_id = ${projectId}
    order by created_at asc
  `;
  return rows.map((row: any) => mapKeyRow(row as Record<string, any>));
}

export async function revokeApiKey(projectId: string, keyId: string): Promise<void> {
  const rows = await appSql`
    update platform.api_keys set revoked_at = now()
    where id = ${keyId} and project_id = ${projectId} and revoked_at is null
    returning id
  `;
  if (rows.length === 0) throw notFound("API key not found", "API_KEY_NOT_FOUND");
}

export interface ResolvedApiKey {
  keyId: string;
  keyType: "public" | "secret";
  projectId: string;
  workspaceId: string;
  accountId: string;
}

export async function resolveApiKey(rawKey: string): Promise<ResolvedApiKey> {
  if (!rawKey || !rawKey.startsWith("bb_")) {
    throw unauthorized("Invalid API key", "INVALID_API_KEY");
  }
  const rows = await appSql`
    select k.id, k.type, k.project_id, p.workspace_id, p.status, w.account_id
    from platform.api_keys k
    join platform.projects p on p.id = k.project_id
    join platform.workspaces w on w.id = p.workspace_id
    where k.key_hash = ${sha256Hex(rawKey)} and k.revoked_at is null
    limit 1
  `;
  const row = rows[0];
  if (!row || row.status !== "active") {
    throw unauthorized("Invalid or revoked API key", "INVALID_API_KEY");
  }
  // Update last used timestamp without blocking the request path.
  void appSql`update platform.api_keys set last_used_at = now() where id = ${row.id}`.catch(() => {});

  return {
    keyId: String(row.id),
    keyType: row.type as "public" | "secret",
    projectId: String(row.project_id),
    workspaceId: String(row.workspace_id),
    accountId: String(row.account_id),
  };
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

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
  publicKeys: { id: string; name: string; key: string; createdAt: string }[];
}

function mapProjectRow(row: Record<string, any>): Project {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    name: String(row.name),
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function listProjects(accountId: string, workspaceId: string): Promise<Project[]> {
  await assertWorkspaceOwned(accountId, workspaceId);
  const rows = await appSql`
    select p.* from platform.projects p
    join platform.workspaces w on w.id = p.workspace_id
    where p.workspace_id = ${workspaceId} and w.account_id = ${accountId}
    order by p.created_at asc
  `;
  return rows.map((row: any) => mapProjectRow(row as Record<string, any>));
}

export interface CreatedProject {
  project: Project;
  apiKeys: { public: ApiKeyRecord; secret: ApiKeyRecord };
}

export async function createProject(
  accountId: string,
  workspaceId: string,
  name: string,
): Promise<CreatedProject> {
  await assertWorkspaceOwned(accountId, workspaceId);
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (cleanName.length < 1 || cleanName.length > 120) {
    throw badRequest("Project name must be 1-120 characters", "INVALID_NAME");
  }

  const projectId = newProjectId();
  const publicKey = generateApiKey("public");
  const secretKey = generateApiKey("secret");
  const publicKeyId = newApiKeyId();
  const secretKeyId = newApiKeyId();

  const project = await appSql.begin(async (tx) => {
    const projectRows = await tx`
      insert into platform.projects (id, workspace_id, name)
      values (${projectId}, ${workspaceId}, ${cleanName})
      returning *
    `;
    await tx`
      insert into platform.security_rules (project_id, draft_rules, published_rules, version)
      values (${projectId}, ${tx.json({})}, ${tx.json({})}, 0)
    `;
    await tx`
      insert into platform.api_keys (id, project_id, type, name, key_prefix, key_hash, public_value)
      values (${publicKeyId}, ${projectId}, 'public', 'default', ${publicKey.prefix}, ${publicKey.hash}, ${publicKey.key})
    `;
    await tx`
      insert into platform.api_keys (id, project_id, type, name, key_prefix, key_hash, public_value)
      values (${secretKeyId}, ${projectId}, 'secret', 'default', ${secretKey.prefix}, ${secretKey.hash}, null)
    `;
    return mapProjectRow(projectRows[0] as Record<string, any>);
  });

  return {
    project,
    apiKeys: {
      public: {
        id: publicKeyId,
        projectId,
        type: "public",
        name: "default",
        prefix: publicKey.prefix,
        publicKey: publicKey.key,
        key: publicKey.key,
        createdAt: project.createdAt,
        revokedAt: null,
        lastUsedAt: null,
      },
      secret: {
        id: secretKeyId,
        projectId,
        type: "secret",
        name: "default",
        prefix: secretKey.prefix,
        key: secretKey.key,
        createdAt: project.createdAt,
        revokedAt: null,
        lastUsedAt: null,
      },
    },
  };
}

export async function assertProjectOwned(accountId: string, projectId: string): Promise<Project> {
  const rows = await appSql`
    select p.* from platform.projects p
    join platform.workspaces w on w.id = p.workspace_id
    where p.id = ${projectId} and w.account_id = ${accountId}
    limit 1
  `;
  const row = rows[0];
  if (!row) throw notFound("Project not found", "PROJECT_NOT_FOUND");
  return mapProjectRow(row as Record<string, any>);
}

export async function getProjectOverview(accountId: string, projectId: string): Promise<ProjectOverview> {
  const project = await assertProjectOwned(accountId, projectId);
  const [counts, publicKeys, apiKeyCounts] = await Promise.all([
    // project_data tables are protected by RLS, so their counts must run with the
    // tenant context set; platform.api_keys is control-plane data.
    withProject(projectId, async (tx) => {
      const rows = await tx`
        select
          (select count(*)::int from project_data.collections where project_id = ${projectId}) as collections,
          (select count(*)::int from project_data.documents where project_id = ${projectId}) as documents,
          (select count(*)::int from project_data.realtime_nodes where project_id = ${projectId}) as realtime_nodes
      `;
      return rows[0]!;
    }),
    appSql`
      select id, name, public_value, created_at from platform.api_keys
      where project_id = ${projectId} and type = 'public' and revoked_at is null
      order by created_at asc
    `,
    appSql`
      select count(*)::int as api_keys from platform.api_keys
      where project_id = ${projectId} and revoked_at is null
    `,
  ]);
  const row = counts;
  return {
    ...project,
    stats: {
      collections: Number(row.collections),
      documents: Number(row.documents),
      realtimeNodes: Number(row.realtime_nodes),
      apiKeys: Number(apiKeyCounts[0]?.api_keys ?? 0),
    },
    publicKeys: publicKeys.map((k: any) => ({
      id: String(k.id),
      name: String(k.name),
      key: String(k.public_value),
      createdAt: new Date(k.created_at).toISOString(),
    })),
  };
}

export async function deleteProject(accountId: string, projectId: string): Promise<void> {
  await assertProjectOwned(accountId, projectId);
  await appSql`delete from platform.projects where id = ${projectId}`;
}

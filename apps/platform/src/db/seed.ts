import { config } from "../config";
import { hashPassword } from "../lib/crypto";
import { adminSql, closeDatabases } from "./client";
import { runMigrations } from "./migrate";

/**
 * Idempotent seed: creates the pre-registered platform admin account and a default
 * workspace if they do not exist yet (project.md: admin is ready right after migration).
 */
export async function seedAdmin(): Promise<{ accountId: string; workspaceId: string; created: boolean }> {
  const email = config.seedAdminEmail.trim().toLowerCase();
  const existing = await adminSql`
    select id from platform.accounts where lower(email) = ${email} limit 1
  `;

  let accountId: string;
  let created = false;

  if (existing.length > 0) {
    accountId = String(existing[0]!.id);
  } else {
    const passwordHash = await hashPassword(config.seedAdminPassword);
    accountId = "acc_admin";
    await adminSql`
      insert into platform.accounts (id, email, name, password_hash, role)
      values (${accountId}, ${email}, ${"BunBase Admin"}, ${passwordHash}, ${"admin"})
    `;
    created = true;
    console.log(`[seed] created admin account ${email}`);
  }

  const workspaces = await adminSql`
    select id from platform.workspaces where account_id = ${accountId} order by created_at asc limit 1
  `;
  let workspaceId: string;
  if (workspaces.length > 0) {
    workspaceId = String(workspaces[0]!.id);
  } else {
    workspaceId = "ws_admin";
    await adminSql`
      insert into platform.workspaces (id, account_id, name)
      values (${workspaceId}, ${accountId}, ${"Personal"})
    `;
    console.log(`[seed] created default workspace for admin`);
  }

  return { accountId, workspaceId, created };
}

if (import.meta.main) {
  try {
    await runMigrations();
    await seedAdmin();
  } catch (error) {
    console.error("[seed] failed:", error);
    process.exitCode = 1;
  } finally {
    await closeDatabases();
  }
}

import { SQL } from "bun";
import { config } from "../config";

/** Admin/migration connection (superuser in local Docker). Do not use for request handling. */
export const adminSql = new SQL(config.databaseUrl);

/** Runtime connection as non-superuser `bunbase_app`, so RLS policies are enforced. */
export const appSql = new SQL(config.appDatabaseUrl);

export type Tx = InstanceType<typeof SQL>;

/**
 * Runs `fn` inside a transaction with `app.project_id` set locally.
 * Every tenant data-plane query must go through this helper so RLS policies match.
 */
export async function withProject<T>(projectId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return appSql.begin(async (tx) => {
    await tx`select set_config('app.project_id', ${projectId}, true)`;
    return fn(tx);
  });
}

export async function pingDatabase(): Promise<boolean> {
  try {
    await appSql`select 1`;
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabases(): Promise<void> {
  await Promise.allSettled([appSql.close(), adminSql.close()]);
}

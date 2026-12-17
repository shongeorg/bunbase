import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { adminSql, closeDatabases } from "./client";

const migrationsDir = join(import.meta.dir, "..", "migrations");

export async function runMigrations(): Promise<string[]> {
  await adminSql`
    create table if not exists public.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `;

  const appliedRows = await adminSql`select name from public.schema_migrations order by name`;
  const applied = new Set(appliedRows.map((row: any) => String(row.name)));
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sqlText = readFileSync(join(migrationsDir, file), "utf8");
    await adminSql.begin(async (tx) => {
      await tx.unsafe(sqlText);
      await tx`insert into public.schema_migrations (name) values (${file})`;
    });
    newlyApplied.push(file);
    console.log(`[migrate] applied ${file}`);
  }

  if (newlyApplied.length === 0) {
    console.log("[migrate] database is up to date");
  }
  return newlyApplied;
}

if (import.meta.main) {
  try {
    await runMigrations();
    // project.md: the pre-registered admin account exists immediately after migration.
    const { seedAdmin } = await import("./seed");
    await seedAdmin();
  } catch (error) {
    console.error("[migrate] failed:", error);
    process.exitCode = 1;
  } finally {
    await closeDatabases();
  }
}

import { appSql } from "../db/client";
import { badRequest, notFound } from "../lib/errors";
import {
  compileRules,
  evaluateCollectionRule,
  evaluateRealtimeRule,
  RulesError,
  type CompiledRules,
  type RuleAction,
  type RuleAuthContext,
  type RuleContext,
  type RuleResult,
  type RealtimeAction,
} from "../lib/rules";

export interface RulesState {
  projectId: string;
  draft: unknown;
  published: unknown;
  version: number;
  updatedAt: string;
  publishedAt: string | null;
}

function wrapRulesError(error: unknown): never {
  if (error instanceof RulesError) {
    throw badRequest(error.message, "INVALID_RULES", { position: error.position });
  }
  throw error;
}

function mapState(projectId: string, row: Record<string, any>): RulesState {
  return {
    projectId,
    draft: row.draft_rules,
    published: row.published_rules,
    version: Number(row.version),
    updatedAt: new Date(row.updated_at).toISOString(),
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
  };
}

async function ensureRulesRow(projectId: string): Promise<void> {
  await appSql`
    insert into platform.security_rules (project_id, draft_rules, published_rules, version)
    values (${projectId}, ${appSql.json({})}, ${appSql.json({})}, 0)
    on conflict (project_id) do nothing
  `;
}

export async function getRulesState(projectId: string): Promise<RulesState> {
  await ensureRulesRow(projectId);
  const rows = await appSql`select * from platform.security_rules where project_id = ${projectId} limit 1`;
  if (rows.length === 0) throw notFound("Rules not found", "RULES_NOT_FOUND");
  return mapState(projectId, rows[0] as Record<string, any>);
}

export async function saveDraftRules(projectId: string, rules: unknown): Promise<RulesState> {
  if (typeof rules !== "object" || rules === null || Array.isArray(rules)) {
    throw badRequest("Rules must be a JSON object", "INVALID_RULES");
  }
  try {
    compileRules(rules);
  } catch (error) {
    wrapRulesError(error);
  }
  await ensureRulesRow(projectId);
  const rows = await appSql`
    update platform.security_rules
    set draft_rules = ${appSql.json(rules)}, updated_at = now()
    where project_id = ${projectId}
    returning *
  `;
  return mapState(projectId, rows[0] as Record<string, any>);
}

export async function publishDraftRules(projectId: string): Promise<RulesState> {
  const current = await getRulesState(projectId);
  try {
    compileRules(current.draft);
  } catch (error) {
    wrapRulesError(error);
  }
  const rows = await appSql`
    update platform.security_rules
    set published_rules = draft_rules,
        version = version + 1,
        published_at = now(),
        updated_at = now()
    where project_id = ${projectId}
    returning *
  `;
  validatedRulesCache.delete(projectId);
  return mapState(projectId, rows[0] as Record<string, any>);
}

interface CachedRules {
  publishedJson: string;
  compiled: CompiledRules;
}

const validatedRulesCache = new Map<string, CachedRules>();

/**
 * Returns compiled *published* rules for a project (draft rules never affect traffic).
 */
export async function getPublishedCompiledRules(projectId: string): Promise<CompiledRules> {
  const rows = await appSql`
    select published_rules from platform.security_rules where project_id = ${projectId} limit 1
  `;
  const published = rows[0]?.published_rules ?? {};
  const serialized = JSON.stringify(published);
  const cached = validatedRulesCache.get(projectId);
  if (cached && cached.publishedJson === serialized) return cached.compiled;

  let compiled: CompiledRules;
  try {
    compiled = compileRules(published);
  } catch (error) {
    // Published rules were validated on save/publish; fall back to deny-all if corrupted.
    console.error(`[rules] failed to compile published rules for ${projectId}:`, error);
    compiled = compileRules({});
  }
  validatedRulesCache.set(projectId, { publishedJson: serialized, compiled });
  return compiled;
}

export interface RuleTestInput {
  action: string;
  collection?: string;
  path?: string;
  auth?: { uid?: string; email?: string } | null;
  document?: unknown;
  requestData?: unknown;
  method?: string;
}

export interface RuleTestResult extends RuleResult {
  action: string;
  evaluated: "collection" | "realtime";
}

export function testCompiledRules(
  compiled: CompiledRules,
  input: RuleTestInput,
): RuleTestResult {
  const auth: RuleAuthContext | null =
    input.auth && typeof input.auth === "object"
      ? {
          uid: String(input.auth.uid ?? "simulated-user"),
          email: input.auth.email ? String(input.auth.email) : undefined,
        }
      : null;

  if (input.collection) {
    const action = input.action as RuleAction;
    const context: RuleContext = {
      auth,
      document: input.document ?? null,
      request: {
        method: input.method ?? action.toUpperCase(),
        path: `/collections/${input.collection}`,
        data: input.requestData ?? input.document ?? null,
        collection: input.collection,
      },
    };
    const result = evaluateCollectionRule(compiled, input.collection, action, context);
    return { ...result, action: input.action, evaluated: "collection" };
  }

  if (input.path) {
    const action = input.action === "write" || input.action === "create" || input.action === "update" || input.action === "delete"
      ? "write"
      : ("read" as RealtimeAction);
    const context: RuleContext = {
      auth,
      document: input.document ?? null,
      request: {
        method: input.method ?? "PUT",
        path: input.path,
        data: input.requestData ?? null,
      },
    };
    const result = evaluateRealtimeRule(compiled, input.path, action, context);
    return { ...result, action: input.action, evaluated: "realtime" };
  }

  throw badRequest("Rule test requires either 'collection' or 'path'", "INVALID_RULE_TEST");
}

export async function testRules(
  projectId: string,
  input: RuleTestInput & { rules?: unknown; useDraft?: boolean },
): Promise<RuleTestResult> {
  let compiled: CompiledRules;
  if (input.rules !== undefined) {
    try {
      compiled = compileRules(input.rules);
    } catch (error) {
      wrapRulesError(error);
    }
  } else if (input.useDraft !== false) {
    const state = await getRulesState(projectId);
    try {
      compiled = compileRules(state.draft);
    } catch (error) {
      wrapRulesError(error);
    }
  } else {
    compiled = await getPublishedCompiledRules(projectId);
  }
  return testCompiledRules(compiled, input);
}

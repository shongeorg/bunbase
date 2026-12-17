import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { newCollectionId, newDocumentId } from "../lib/ids";
import {
  evaluateCollectionRule,
  evaluateRealtimeRule,
  type RuleAuthContext,
  type RuleContext,
  type RuleResult,
} from "../lib/rules";
import { withProject, type Tx } from "../db/client";
import { insertOutboxEvent } from "./outbox.service";
import { getPublishedCompiledRules } from "./rules.service";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const COLLECTION_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const DOCUMENT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function validateCollectionName(name: string): string {
  if (typeof name !== "string" || !COLLECTION_NAME_RE.test(name)) {
    throw badRequest(
      "Collection name must start with a letter and contain only letters, digits, '_' or '-' (max 64 chars)",
      "INVALID_COLLECTION_NAME",
    );
  }
  return name;
}

export function validateDocumentId(id: string): string {
  if (typeof id !== "string" || !DOCUMENT_ID_RE.test(id)) {
    throw badRequest(
      "Document id must be 1-128 chars of letters, digits, '_' or '-'",
      "INVALID_DOCUMENT_ID",
    );
  }
  return id;
}

function ensurePlainObject(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw badRequest(message, "INVALID_DOCUMENT_DATA");
  }
  return value as Record<string, unknown>;
}

function ruleDenied(reason: string): AppError {
  return new AppError(403, "RULE_DENIED", `Permission denied: ${reason}`);
}

function buildRuleContext(
  auth: RuleAuthContext | null,
  document: unknown,
  request: RuleContext["request"],
): RuleContext {
  return { auth, document: document ?? null, request };
}

function mapDocument(row: Record<string, any>): DocumentRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    collection: String(row.collection),
    data: (row.data ?? {}) as Record<string, unknown>,
    version: Number(row.version),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Collections
// ---------------------------------------------------------------------------

export interface CollectionRecord {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
}

export async function listCollections(projectId: string): Promise<CollectionRecord[]> {
  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select id, project_id, name, created_at from project_data.collections
      where project_id = ${projectId}
      order by name asc
    `;
    return rows.map((row: any) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      name: String(row.name),
      createdAt: new Date(row.created_at).toISOString(),
    }));
  });
}

export async function createCollection(projectId: string, name: string): Promise<CollectionRecord> {
  validateCollectionName(name);
  return withProject(projectId, async (tx) => {
    const id = newCollectionId();
    const rows = await tx`
      insert into project_data.collections (id, project_id, name)
      values (${id}, ${projectId}, ${name})
      on conflict (project_id, name) do nothing
      returning id, project_id, name, created_at
    `;
    if (rows.length === 0) throw conflict("Collection already exists", "COLLECTION_EXISTS");
    const row = rows[0]!;
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      name: String(row.name),
      createdAt: new Date(row.created_at).toISOString(),
    };
  });
}

export async function deleteCollection(projectId: string, name: string): Promise<void> {
  validateCollectionName(name);
  await withProject(projectId, async (tx) => {
    const existing = await tx`
      select id from project_data.collections where project_id = ${projectId} and name = ${name} limit 1
    `;
    if (existing.length === 0) throw notFound("Collection not found", "COLLECTION_NOT_FOUND");
    await tx`delete from project_data.documents where project_id = ${projectId} and collection = ${name}`;
    await tx`delete from project_data.collections where project_id = ${projectId} and name = ${name}`;
  });
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export interface DocumentRecord {
  id: string;
  projectId: string;
  collection: string;
  data: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export async function createDocument(
  projectId: string,
  collection: string,
  input: { id?: string; data: unknown },
  auth: RuleAuthContext | null,
  bypassRules = false,
): Promise<DocumentRecord> {
  validateCollectionName(collection);
  const data = ensurePlainObject(input.data, "Document data must be a JSON object");
  const id = input.id !== undefined && input.id !== "" ? validateDocumentId(input.id) : newDocumentId();

  if (!bypassRules) {
    const compiled = await getPublishedCompiledRules(projectId);
    const context = buildRuleContext(auth, data, {
      method: "POST",
      path: `/v1/projects/${projectId}/collections/${collection}/documents`,
      data,
      collection,
      docId: id,
    });
    const decision = evaluateCollectionRule(compiled, collection, "create", context);
    if (!decision.allowed) throw ruleDenied(decision.reason);
  }

  return withProject(projectId, async (tx) => {
    // Auto-register collection on first write (SDK ergonomics), no-op if it exists.
    await tx`
      insert into project_data.collections (id, project_id, name)
      values (${newCollectionId()}, ${projectId}, ${collection})
      on conflict (project_id, name) do nothing
    `;
    const rows = await tx`
      insert into project_data.documents (id, project_id, collection, data)
      values (${id}, ${projectId}, ${collection}, ${tx.json(data)})
      on conflict (project_id, collection, id) do nothing
      returning *
    `;
    if (rows.length === 0) throw conflict("Document already exists", "DOCUMENT_EXISTS");
    const document = mapDocument(rows[0]!);
    await insertOutboxEvent(tx, {
      projectId,
      topic: `collection:${collection}`,
      eventType: "document.created",
      payload: { collection, documentId: id, document, operation: "created" },
    });
    return document;
  });
}

export async function getDocument(
  projectId: string,
  collection: string,
  docId: string,
  auth: RuleAuthContext | null,
  bypassRules = false,
): Promise<DocumentRecord> {
  validateCollectionName(collection);
  validateDocumentId(docId);
  const compiled = bypassRules ? null : await getPublishedCompiledRules(projectId);

  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.documents
      where project_id = ${projectId} and collection = ${collection} and id = ${docId}
      limit 1
    `;
    if (rows.length === 0) throw notFound("Document not found", "DOCUMENT_NOT_FOUND");
    const document = mapDocument(rows[0]!);
    if (compiled) {
      const decision = evaluateCollectionRule(
        compiled,
        collection,
        "read",
        buildRuleContext(auth, document.data, {
          method: "GET",
          path: `/v1/projects/${projectId}/collections/${collection}/documents/${docId}`,
          collection,
          docId,
        }),
      );
      if (!decision.allowed) throw ruleDenied(decision.reason);
    }
    return document;
  });
}

export interface ListDocumentsOptions {
  limit?: number;
  cursor?: string;
  order?: "asc" | "desc";
  where?: Record<string, unknown>;
}

interface DecodedCursor {
  createdAt: string;
  id: string;
}

function encodeCursor(document: { createdAt: string; id: string }): string {
  return Buffer.from(JSON.stringify({ createdAt: document.createdAt, id: document.id })).toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): DecodedCursor {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") throw new Error();
    return parsed as DecodedCursor;
  } catch {
    throw badRequest("Invalid cursor", "INVALID_CURSOR");
  }
}

export async function listDocuments(
  projectId: string,
  collection: string,
  options: ListDocumentsOptions,
  auth: RuleAuthContext | null,
  bypassRules = false,
): Promise<{ documents: DocumentRecord[]; nextCursor: string | null }> {
  validateCollectionName(collection);
  const limit = Math.min(Math.max(Number(options.limit ?? 20) || 20, 1), 100);
  const order = options.order === "asc" ? "asc" : "desc";
  const comparator = order === "asc" ? ">" : "<";
  const cursor = options.cursor ? decodeCursor(options.cursor) : null;

  let whereFilter: Record<string, unknown> | null = null;
  if (options.where !== undefined) {
    whereFilter = ensurePlainObject(options.where, "'where' must be a JSON object");
  }

  const compiled = bypassRules ? null : await getPublishedCompiledRules(projectId);

  return withProject(projectId, async (tx) => {
    const clauses = ["project_id = $1", "collection = $2"];
    const params: unknown[] = [projectId, collection];
    if (cursor) {
      params.push(cursor.createdAt, cursor.id);
      const p1 = params.length - 1;
      const p2 = params.length;
      clauses.push(`(created_at, id) ${comparator} ($${p1}::timestamptz, $${p2})`);
    }
    if (whereFilter) {
      // Pass the object itself: Bun serializes objects as JSONB objects, while a
      // pre-stringified value would be sent as a JSON *string* and never match.
      params.push(whereFilter);
      clauses.push(`data @> $${params.length}::jsonb`);
    }
    params.push(limit);
    const limitPlaceholder = `$${params.length}`;

    // Keep microsecond precision for the pagination cursor: JS Date truncates to
    // milliseconds, which would make a document created within the same
    // millisecond eligible for the next page again.
    const query =
      `select *, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_created_at ` +
      `from project_data.documents where ${clauses.join(" and ")} ` +
      `order by created_at ${order}, id ${order} limit ${limitPlaceholder}`;
    const rows = await tx.unsafe(query, params as any[]);
    const cursorTimeById = new Map<string, string>(
      rows.map((row: Record<string, any>) => [String(row.id), String(row.cursor_created_at)]),
    );
    const mapped = rows.map((row: Record<string, any>) => mapDocument(row));

    const path = `/v1/projects/${projectId}/collections/${collection}/documents`;
    let allowed = mapped;
    if (compiled) {
      allowed = mapped.filter((document: DocumentRecord) =>
        evaluateCollectionRule(
          compiled,
          collection,
          "read",
          buildRuleContext(auth, document.data, {
            method: "GET",
            path,
            collection,
          }),
        ).allowed,
      );

      // If there are no rows at all, still enforce static read rules (e.g. auth != null).
      if (mapped.length === 0) {
        const decision: RuleResult = evaluateCollectionRule(
          compiled,
          collection,
          "read",
          buildRuleContext(auth, null, { method: "GET", path, collection }),
        );
        if (!decision.allowed) throw ruleDenied(decision.reason);
      }
    }

    const hasMore = rows.length === limit;
    const lastAllowed = allowed.length > 0 ? allowed[allowed.length - 1]! : null;
    const lastCursorTime = lastAllowed ? cursorTimeById.get(lastAllowed.id) ?? lastAllowed.createdAt : null;
    return {
      documents: allowed,
      nextCursor:
        hasMore && lastAllowed && lastCursorTime
          ? encodeCursor({ createdAt: lastCursorTime, id: lastAllowed.id })
          : null,
    };
  });
}

export async function updateDocument(
  projectId: string,
  collection: string,
  docId: string,
  input: { data: unknown; merge?: boolean },
  auth: RuleAuthContext | null,
  method: "PATCH" | "PUT" = "PATCH",
  bypassRules = false,
): Promise<DocumentRecord> {
  validateCollectionName(collection);
  validateDocumentId(docId);
  const patch = ensurePlainObject(input.data, "Document data must be a JSON object");
  const compiled = bypassRules ? null : await getPublishedCompiledRules(projectId);

  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.documents
      where project_id = ${projectId} and collection = ${collection} and id = ${docId}
      limit 1
    `;
    if (rows.length === 0) throw notFound("Document not found", "DOCUMENT_NOT_FOUND");
    const existing = mapDocument(rows[0]!);

    // PATCH merges top-level fields by default; PUT (or merge:false) replaces the document.
    const merge = method === "PATCH" && input.merge !== false;
    const nextData = merge ? { ...existing.data, ...patch } : patch;

    if (compiled) {
      const decision = evaluateCollectionRule(
        compiled,
        collection,
        "update",
        buildRuleContext(auth, existing.data, {
          method,
          path: `/v1/projects/${projectId}/collections/${collection}/documents/${docId}`,
          data: nextData,
          collection,
          docId,
        }),
      );
      if (!decision.allowed) throw ruleDenied(decision.reason);
    }

    const updatedRows = await tx`
      update project_data.documents
      set data = ${tx.json(nextData)}, version = version + 1, updated_at = now()
      where project_id = ${projectId} and collection = ${collection} and id = ${docId}
      returning *
    `;
    const updated = mapDocument(updatedRows[0]!);
    await insertOutboxEvent(tx, {
      projectId,
      topic: `collection:${collection}`,
      eventType: "document.updated",
      payload: {
        collection,
        documentId: docId,
        document: updated,
        previousDocument: existing,
        operation: "updated",
      },
    });
    return updated;
  });
}

export async function deleteDocument(
  projectId: string,
  collection: string,
  docId: string,
  auth: RuleAuthContext | null,
  bypassRules = false,
): Promise<DocumentRecord> {
  validateCollectionName(collection);
  validateDocumentId(docId);
  const compiled = bypassRules ? null : await getPublishedCompiledRules(projectId);

  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.documents
      where project_id = ${projectId} and collection = ${collection} and id = ${docId}
      limit 1
    `;
    if (rows.length === 0) throw notFound("Document not found", "DOCUMENT_NOT_FOUND");
    const existing = mapDocument(rows[0]!);

    if (compiled) {
      const decision = evaluateCollectionRule(
        compiled,
        collection,
        "delete",
        buildRuleContext(auth, existing.data, {
          method: "DELETE",
          path: `/v1/projects/${projectId}/collections/${collection}/documents/${docId}`,
          collection,
          docId,
        }),
      );
      if (!decision.allowed) throw ruleDenied(decision.reason);
    }

    await tx`
      delete from project_data.documents
      where project_id = ${projectId} and collection = ${collection} and id = ${docId}
    `;
    await insertOutboxEvent(tx, {
      projectId,
      topic: `collection:${collection}`,
      eventType: "document.deleted",
      payload: {
        collection,
        documentId: docId,
        document: null,
        previousDocument: existing,
        operation: "deleted",
      },
    });
    return existing;
  });
}

// ---------------------------------------------------------------------------
// Realtime Database nodes (path-based key/value API)
// ---------------------------------------------------------------------------

export interface RealtimeNodeRecord {
  path: string;
  value: unknown;
  version: number;
  updatedAt: string | null;
  exists: boolean;
}

const REALTIME_PATH_RE = /^\/[A-Za-z0-9_\-./]*$/;

export function normalizeRealtimePath(rawPath: string): string {
  if (typeof rawPath !== "string") throw badRequest("Realtime path must be a string", "INVALID_PATH");
  let path = rawPath.trim();
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/+/g, "/");
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  if (path.includes("..") || !REALTIME_PATH_RE.test(path)) {
    throw badRequest(
      "Realtime path must start with '/' and contain only letters, digits, '_', '-', '.' and '/'",
      "INVALID_PATH",
    );
  }
  return path;
}

function mapRealtimeNode(row: Record<string, any>): RealtimeNodeRecord {
  return {
    path: String(row.path),
    value: row.value ?? null,
    version: Number(row.version),
    updatedAt: new Date(row.updated_at).toISOString(),
    exists: true,
  };
}

export async function getRealtimeNode(
  projectId: string,
  rawPath: string,
  auth: RuleAuthContext | null,
  bypassRules = false,
): Promise<RealtimeNodeRecord> {
  const path = normalizeRealtimePath(rawPath);
  const compiled = bypassRules ? null : await getPublishedCompiledRules(projectId);

  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.realtime_nodes
      where project_id = ${projectId} and path = ${path}
      limit 1
    `;
    const existing = rows[0] ? mapRealtimeNode(rows[0]!) : null;
    if (compiled) {
      const decision = evaluateRealtimeRule(
        compiled,
        path,
        "read",
        buildRuleContext(auth, existing?.value ?? null, {
          method: "GET",
          path,
          data: null,
        }),
      );
      if (!decision.allowed) throw ruleDenied(decision.reason);
    }
    return (
      existing ?? {
        path,
        value: null,
        version: 0,
        updatedAt: null,
        exists: false,
      }
    );
  });
}

export async function setRealtimeNode(
  projectId: string,
  rawPath: string,
  value: unknown,
  auth: RuleAuthContext | null,
  options: { merge?: boolean; method?: "PUT" | "PATCH" } = {},
  bypassRules = false,
): Promise<RealtimeNodeRecord> {
  const path = normalizeRealtimePath(rawPath);
  if (value === undefined) throw badRequest("Missing 'value'", "INVALID_VALUE");
  const compiled = bypassRules ? null : await getPublishedCompiledRules(projectId);
  const merge = options.merge === true || options.method === "PATCH";

  return withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.realtime_nodes
      where project_id = ${projectId} and path = ${path}
      limit 1
    `;
    const existing = rows[0] ? mapRealtimeNode(rows[0]!) : null;
    const existingValue = existing?.value ?? null;

    const isMergeable =
      merge && typeof existingValue === "object" && existingValue !== null && !Array.isArray(existingValue);

    const nextValue = isMergeable
      ? { ...(existingValue as Record<string, unknown>), ...ensurePlainObject(value, "PATCH value must be a JSON object") }
      : value;

    const method = options.method ?? "PUT";
    if (compiled) {
      const decision = evaluateRealtimeRule(
        compiled,
        path,
        "write",
        buildRuleContext(auth, existingValue, {
          method,
          path,
          data: nextValue,
        }),
      );
      if (!decision.allowed) throw ruleDenied(decision.reason);
    }

    // Setting null removes the node (Firebase-like), emitting a delete event.
    if (nextValue === null) {
      if (!existing) {
        return { path, value: null, version: 0, updatedAt: null, exists: false };
      }
      await tx`delete from project_data.realtime_nodes where project_id = ${projectId} and path = ${path}`;
      await insertOutboxEvent(tx, {
        projectId,
        topic: `path:${path}`,
        eventType: "realtime.deleted",
        payload: { path, value: null, previousValue: existingValue, operation: "deleted" },
      });
      return { path, value: null, version: existing.version + 1, updatedAt: null, exists: false };
    }

    const upserted = await tx`
      insert into project_data.realtime_nodes (project_id, path, value, version)
      values (${projectId}, ${path}, ${tx.json(nextValue)}, 1)
      on conflict (project_id, path) do update
        set value = excluded.value,
            version = project_data.realtime_nodes.version + 1,
            updated_at = now()
      returning *
    `;
    const node = mapRealtimeNode(upserted[0]!);
    await insertOutboxEvent(tx, {
      projectId,
      topic: `path:${path}`,
      eventType: "realtime.updated",
      payload: {
        path,
        value: node.value,
        version: node.version,
        operation: existing ? "updated" : "created",
      },
    });
    return node;
  });
}

export async function deleteRealtimeNode(
  projectId: string,
  rawPath: string,
  auth: RuleAuthContext | null,
  bypassRules = false,
): Promise<void> {
  const path = normalizeRealtimePath(rawPath);
  const compiled = bypassRules ? null : await getPublishedCompiledRules(projectId);

  await withProject(projectId, async (tx) => {
    const rows = await tx`
      select * from project_data.realtime_nodes
      where project_id = ${projectId} and path = ${path}
      limit 1
    `;
    if (rows.length === 0) throw notFound("Realtime node not found", "NODE_NOT_FOUND");
    const existingValue = rows[0]!.value ?? null;
    if (compiled) {
      const decision = evaluateRealtimeRule(
        compiled,
        path,
        "write",
        buildRuleContext(auth, existingValue, { method: "DELETE", path, data: null }),
      );
      if (!decision.allowed) throw ruleDenied(decision.reason);
    }

    await tx`delete from project_data.realtime_nodes where project_id = ${projectId} and path = ${path}`;
    await insertOutboxEvent(tx, {
      projectId,
      topic: `path:${path}`,
      eventType: "realtime.deleted",
      payload: { path, value: null, previousValue: existingValue, operation: "deleted" },
    });
  });
}

/**
 * Checks whether a WebSocket client may subscribe to a collection or realtime path.
 * Returns an optional initial snapshot for path subscriptions.
 */
export async function authorizeSubscription(
  projectId: string,
  target: { collection?: string; path?: string },
  auth: RuleAuthContext | null,
  bypassRules = false,
): Promise<{ snapshot?: RealtimeNodeRecord }> {
  if (bypassRules) {
    if (target.path) {
      const path = normalizeRealtimePath(target.path);
      const node = await withProject(projectId, async (tx) => {
        const rows = await tx`
          select * from project_data.realtime_nodes where project_id = ${projectId} and path = ${path} limit 1
        `;
        return rows[0]
          ? mapRealtimeNode(rows[0]!)
          : { path, value: null, version: 0, updatedAt: null, exists: false };
      });
      return { snapshot: node };
    }
    return {};
  }

  if (target.collection) {
    validateCollectionName(target.collection);
    const compiled = await getPublishedCompiledRules(projectId);
    const decision = evaluateCollectionRule(
      compiled,
      target.collection,
      "read",
      buildRuleContext(auth, null, {
        method: "SUBSCRIBE",
        path: `/v1/projects/${projectId}/collections/${target.collection}`,
        collection: target.collection,
      }),
    );
    if (!decision.allowed) throw ruleDenied(decision.reason);
    return {};
  }

  if (target.path) {
    const path = normalizeRealtimePath(target.path);
    const compiled = await getPublishedCompiledRules(projectId);
    const snapshot = await withProject(projectId, async (tx) => {
      const rows = await tx`
        select * from project_data.realtime_nodes
        where project_id = ${projectId} and path = ${path}
        limit 1
      `;
      return rows[0] ? mapRealtimeNode(rows[0]!) : null;
    });
    const decision = evaluateRealtimeRule(
      compiled,
      path,
      "read",
      buildRuleContext(auth, snapshot?.value ?? null, { method: "SUBSCRIBE", path, data: null }),
    );
    if (!decision.allowed) throw ruleDenied(decision.reason);
    return {
      snapshot: snapshot ?? {
        path,
        value: null,
        version: 0,
        updatedAt: null,
        exists: false,
      },
    };
  }

  throw badRequest("Subscribe requires either 'collection' or 'path'", "INVALID_SUBSCRIPTION");
}

export type { Tx };

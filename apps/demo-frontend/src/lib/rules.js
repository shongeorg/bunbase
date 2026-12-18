export const RULES_TEMPLATE = `{
  "collections": {
    "posts": {
      "read": "auth != null",
      "create": "auth != null && request.data.ownerId == auth.uid",
      "update": "auth.uid == document.ownerId",
      "delete": "auth.uid == document.ownerId"
    }
  },
  "realtime": {
    "/rooms/**": {
      "read": "auth != null",
      "write": "auth != null"
    }
  }
}`;

export const DEMO_COLLECTION = "sdk_demo";
export const DEMO_REALTIME_PATH = "/sdk_demo/room_1";

export const DEMO_COLLECTION_RULES = {
  read: "auth != null",
  create: "auth != null && request.data.ownerId == auth.uid",
  update: "auth.uid == document.ownerId",
  delete: "auth.uid == document.ownerId",
};

export const DEMO_REALTIME_RULES = {
  read: "auth != null",
  write: "auth != null",
};

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Adds the `sdk_demo` collection and `/sdk_demo/**` realtime rules while preserving
 * every other rule. Returns a brand-new object so callers can publish it as a draft.
 */
export function mergeDemoRules(currentRules) {
  const base = isPlainObject(currentRules) ? currentRules : {};
  const collections = isPlainObject(base.collections) ? { ...base.collections } : {};
  const realtime = isPlainObject(base.realtime) ? { ...base.realtime } : {};
  collections[DEMO_COLLECTION] = { ...DEMO_COLLECTION_RULES };
  realtime["/sdk_demo/**"] = { ...DEMO_REALTIME_RULES };
  return { ...base, collections, realtime };
}

export function testRulesForCollection(rules) {
  return rules?.collections?.["sdk_demo"] ?? null;
}

export function describeRulesState(rulesState) {
  if (!rulesState) return { hasDraft: false, hasPublished: false, version: 0 };
  const hasDraft = rulesState.draft !== null && rulesState.draft !== undefined;
  const hasPublished = rulesState.published !== null && rulesState.published !== undefined;
  return { hasDraft, hasPublished, version: Number(rulesState.version ?? 0) };
}

import { describe, expect, test } from "bun:test";
import {
  compileRules,
  evaluateCollectionRule,
  evaluateRealtimeRule,
  parseRuleExpression,
  RulesError,
  type RuleContext,
} from "../src/lib/rules";

const baseCtx = (overrides: Partial<RuleContext> = {}): RuleContext => ({
  auth: null,
  document: null,
  request: { method: "GET", path: "/", data: null },
  ...overrides,
});

const sampleRules = {
  collections: {
    posts: {
      read: "auth != null",
      create: "auth != null && request.data.ownerId == auth.uid",
      update: "auth.uid == document.ownerId",
      delete: "auth.uid == document.ownerId",
    },
    public: {
      read: "true",
      create: "request.data.published == true || auth.uid in ['admin', 'editor']",
      update: "false",
      delete: "false",
    },
  },
  realtime: {
    "/rooms/**": {
      read: "auth != null",
      write: "auth != null && request.data.players < 100",
    },
    "/rooms/lobby": {
      read: "true",
      write: "auth != null",
    },
  },
};

describe("Rules Engine: compiler", () => {
  test("validates structure and unknown actions", () => {
    expect(() => compileRules({ unknown: {} })).toThrow(RulesError);
    expect(() =>
      compileRules({ collections: { posts: { publish: "true" } } }),
    ).toThrow(RulesError);
    expect(() =>
      compileRules({ collections: { posts: { read: 123 } } }),
    ).toThrow(RulesError);
    expect(() =>
      compileRules({ realtime: { rooms: { read: "true" } } }),
    ).toThrow(RulesError);
  });

  test("rejects syntax errors at compile time", () => {
    expect(() => compileRules({ collections: { posts: { read: "auth === " } } })).toThrow(
      RulesError,
    );
    expect(() => parseRuleExpression("auth != null &&")).toThrow(RulesError);
    expect(() => parseRuleExpression("unterminated 'string")).toThrow(RulesError);
    expect(() => parseRuleExpression("a == b )")).toThrow(RulesError);
  });

  test("does not execute arbitrary JS (no eval)", () => {
    expect(() => compileRules({ collections: { posts: { read: "process.exit(1)" } } })).toThrow(
      RulesError,
    );
    expect(() => compileRules({ collections: { posts: { read: "globalThis.foo = 1" } } })).toThrow(
      RulesError,
    );
  });
});

describe("Rules Engine: collection evaluation", () => {
  const rules = compileRules(sampleRules);

  test("default deny when collection or action has no rule", () => {
    const missingCollection = evaluateCollectionRule(rules, "secret", "read", baseCtx());
    expect(missingCollection.allowed).toBe(false);
    expect(missingCollection.reason).toContain("No rules defined");

    const missingAction = evaluateCollectionRule(
      rules,
      "public",
      "delete",
      baseCtx({ auth: { uid: "u1" } }),
    );
    expect(missingAction.allowed).toBe(false);
  });

  test("auth != null", () => {
    expect(evaluateCollectionRule(rules, "posts", "read", baseCtx()).allowed).toBe(false);
    expect(
      evaluateCollectionRule(rules, "posts", "read", baseCtx({ auth: { uid: "u1" } })).allowed,
    ).toBe(true);
  });

  test("owner check uses existing document vs request.data", () => {
    const allowed = evaluateCollectionRule(
      rules,
      "posts",
      "update",
      baseCtx({ auth: { uid: "u1" }, document: { ownerId: "u1" } }),
    );
    expect(allowed.allowed).toBe(true);

    const denied = evaluateCollectionRule(
      rules,
      "posts",
      "update",
      baseCtx({ auth: { uid: "u2" }, document: { ownerId: "u1" } }),
    );
    expect(denied.allowed).toBe(false);
  });

  test("create checks request.data.ownerId", () => {
    const allowed = evaluateCollectionRule(
      rules,
      "posts",
      "create",
      baseCtx({
        auth: { uid: "u1" },
        request: { method: "POST", path: "/", data: { ownerId: "u1" } },
      }),
    );
    expect(allowed.allowed).toBe(true);

    const denied = evaluateCollectionRule(
      rules,
      "posts",
      "create",
      baseCtx({
        auth: { uid: "u2" },
        request: { method: "POST", path: "/", data: { ownerId: "u1" } },
      }),
    );
    expect(denied.allowed).toBe(false);
  });

  test("boolean precedence (|| vs &&), arrays, in operator", () => {
    const ctxEditor = baseCtx({
      auth: { uid: "editor" },
      request: { method: "POST", path: "/", data: { published: false } },
    });
    expect(evaluateCollectionRule(rules, "public", "create", ctxEditor).allowed).toBe(true);

    const ctxAnon = baseCtx({
      request: { method: "POST", path: "/", data: { published: true } },
    });
    expect(evaluateCollectionRule(rules, "public", "create", ctxAnon).allowed).toBe(true);

    const ctxAnonDraft = baseCtx({
      request: { method: "POST", path: "/", data: { published: false } },
    });
    expect(evaluateCollectionRule(rules, "public", "create", ctxAnonDraft).allowed).toBe(false);
  });

  test("wildcard collection rules work", () => {
    const wildcard = compileRules({
      collections: { "*": { read: "auth != null" } },
    });
    expect(evaluateCollectionRule(wildcard, "anything", "read", baseCtx()).allowed).toBe(false);
    expect(
      evaluateCollectionRule(wildcard, "anything", "read", baseCtx({ auth: { uid: "u" } }))
        .allowed,
    ).toBe(true);
  });

  test("non-boolean expressions are denied", () => {
    const nonBool = compileRules({ collections: { posts: { read: "auth.uid" } } });
    const result = evaluateCollectionRule(
      nonBool,
      "posts",
      "read",
      baseCtx({ auth: { uid: "u1" } }),
    );
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("boolean");
  });

  test("missing properties evaluate safely without throwing", () => {
    const rules2 = compileRules({
      collections: { posts: { read: "document.meta.score >= 10" } },
    });
    expect(
      evaluateCollectionRule(rules2, "posts", "read", baseCtx({ document: {} })).allowed,
    ).toBe(false);
    expect(
      evaluateCollectionRule(
        rules2,
        "posts",
        "read",
        baseCtx({ document: { meta: { score: 12 } } }),
      ).allowed,
    ).toBe(true);
  });
});

describe("Rules Engine: realtime evaluation", () => {
  const rules = compileRules(sampleRules);

  test("** matches descendants and exact base path", () => {
    const ctx = baseCtx({
      auth: { uid: "u1" },
      request: { method: "PUT", path: "/rooms/room_1", data: { players: 5 } },
    });
    expect(evaluateRealtimeRule(rules, "/rooms/room_1", "read", ctx).allowed).toBe(true);
    expect(evaluateRealtimeRule(rules, "/rooms/room_1/sub", "read", ctx).allowed).toBe(true);
    expect(evaluateRealtimeRule(rules, "/rooms", "read", ctx).allowed).toBe(true);
  });

  test("more specific exact rule overrides glob", () => {
    const anon = baseCtx({ request: { method: "GET", path: "/rooms/lobby", data: null } });
    // /rooms/** requires auth, but exact /rooms/lobby allows read
    expect(evaluateRealtimeRule(rules, "/rooms/lobby", "read", anon).allowed).toBe(true);
    expect(evaluateRealtimeRule(rules, "/rooms/other", "read", anon).allowed).toBe(false);
  });

  test("write rule sees request.data and can deny", () => {
    const ctx = baseCtx({
      auth: { uid: "u1" },
      request: { method: "PUT", path: "/rooms/room_1", data: { players: 150 } },
    });
    expect(evaluateRealtimeRule(rules, "/rooms/room_1", "write", ctx).allowed).toBe(false);

    const ctxOk = baseCtx({
      auth: { uid: "u1" },
      request: { method: "PUT", path: "/rooms/room_1", data: { players: 3 } },
    });
    expect(evaluateRealtimeRule(rules, "/rooms/room_1", "write", ctxOk).allowed).toBe(true);
  });

  test("no matching realtime rule denies", () => {
    const result = evaluateRealtimeRule(rules, "/public/feed", "read", baseCtx());
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("No rules defined");
  });
});

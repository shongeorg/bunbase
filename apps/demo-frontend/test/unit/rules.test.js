import { describe, expect, test } from "bun:test";
import {
  DEMO_COLLECTION,
  DEMO_COLLECTION_RULES,
  DEMO_REALTIME_PATH,
  DEMO_REALTIME_RULES,
  RULES_TEMPLATE,
  describeRulesState,
  mergeDemoRules,
  testRulesForCollection,
} from "../../src/lib/rules";

describe("rules constants", () => {
  test("RULES_TEMPLATE is a valid rules document", () => {
    const parsed = JSON.parse(RULES_TEMPLATE);
    expect(Object.keys(parsed.collections)).toEqual(["posts"]);
    expect(parsed.collections.posts.read).toBe("auth != null");
    expect(parsed.realtime["/rooms/**"]).toEqual({ read: "auth != null", write: "auth != null" });
  });

  test("demo identifiers match the SDK demo page", () => {
    expect(DEMO_COLLECTION).toBe("sdk_demo");
    expect(DEMO_REALTIME_PATH).toBe("/sdk_demo/room_1");
    expect(DEMO_COLLECTION_RULES.update).toBe("auth.uid == document.ownerId");
    expect(DEMO_REALTIME_RULES.write).toBe("auth != null");
  });
});

describe("mergeDemoRules", () => {
  test("adds sdk_demo collection and realtime rules while preserving others", () => {
    const existing = {
      collections: { posts: { read: "true" } },
      realtime: { "/rooms/**": { read: "auth != null" } },
      custom: { keep: true },
    };
    const merged = mergeDemoRules(existing);

    expect(merged.collections.posts).toEqual({ read: "true" });
    expect(merged.collections.sdk_demo).toEqual(DEMO_COLLECTION_RULES);
    expect(merged.realtime["/rooms/**"]).toEqual({ read: "auth != null" });
    expect(merged.realtime["/sdk_demo/**"]).toEqual(DEMO_REALTIME_RULES);
    expect(merged.custom).toEqual({ keep: true });
  });

  test("does not mutate the input and returns fresh nested objects", () => {
    const existing = { collections: { sdk_demo: { read: "false" } } };
    const snapshot = JSON.stringify(existing);
    const merged = mergeDemoRules(existing);

    expect(JSON.stringify(existing)).toBe(snapshot);
    expect(merged.collections).not.toBe(existing.collections);
    expect(merged.collections.sdk_demo).toEqual(DEMO_COLLECTION_RULES);
    expect(merged.collections.sdk_demo).not.toBe(DEMO_COLLECTION_RULES);
    expect(merged.realtime["/sdk_demo/**"]).not.toBe(DEMO_REALTIME_RULES);
  });

  test("overrides an existing sdk_demo definition", () => {
    const merged = mergeDemoRules({ collections: { sdk_demo: { read: "false", write: "false" } } });
    expect(merged.collections.sdk_demo).toEqual(DEMO_COLLECTION_RULES);
  });

  test("handles null, arrays and non-object collections/realtime gracefully", () => {
    for (const input of [null, undefined, [], "text", 42]) {
      const merged = mergeDemoRules(input);
      expect(merged.collections[DEMO_COLLECTION]).toEqual(DEMO_COLLECTION_RULES);
      expect(merged.realtime["/sdk_demo/**"]).toEqual(DEMO_REALTIME_RULES);
    }
    const weird = mergeDemoRules({ collections: [], realtime: "nope" });
    expect(weird.collections[DEMO_COLLECTION]).toEqual(DEMO_COLLECTION_RULES);
    expect(weird.realtime["/sdk_demo/**"]).toEqual(DEMO_REALTIME_RULES);
  });
});

describe("testRulesForCollection", () => {
  test("returns the sdk_demo collection rules or null", () => {
    expect(testRulesForCollection({ collections: { sdk_demo: DEMO_COLLECTION_RULES } })).toEqual(
      DEMO_COLLECTION_RULES,
    );
    expect(testRulesForCollection({ collections: {} })).toBeNull();
    expect(testRulesForCollection(null)).toBeNull();
    expect(testRulesForCollection({})).toBeNull();
  });
});

describe("describeRulesState", () => {
  test("reports draft and published presence plus version", () => {
    expect(describeRulesState(null)).toEqual({ hasDraft: false, hasPublished: false, version: 0 });
    expect(describeRulesState({ draft: {}, published: null, version: 3 })).toEqual({
      hasDraft: true,
      hasPublished: false,
      version: 3,
    });
    expect(describeRulesState({ draft: undefined, published: { collections: {} }, version: 3 })).toEqual({
      hasDraft: false,
      hasPublished: true,
      version: 3,
    });
    expect(describeRulesState({ draft: null, published: null })).toEqual({
      hasDraft: false,
      hasPublished: false,
      version: 0,
    });
    expect(describeRulesState({ draft: null, published: null, version: "5" })).toEqual({
      hasDraft: false,
      hasPublished: false,
      version: 5,
    });
  });
});

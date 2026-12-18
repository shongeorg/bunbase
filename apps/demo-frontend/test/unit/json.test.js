import { describe, expect, test } from "bun:test";
import {
  jsonType,
  listFieldTypes,
  parseJson,
  parseJsonObject,
  parseJsonValue,
  previewValue,
  stringifyPretty,
  summarizeDocumentData,
} from "../../src/lib/json";

describe("jsonType", () => {
  test("distinguishes null, arrays, objects and primitives", () => {
    expect(jsonType(null)).toBe("null");
    expect(jsonType([1, 2])).toBe("array");
    expect(jsonType({})).toBe("object");
    expect(jsonType("x")).toBe("string");
    expect(jsonType(42)).toBe("number");
    expect(jsonType(true)).toBe("boolean");
    expect(jsonType(undefined)).toBe("undefined");
  });
});

describe("stringifyPretty", () => {
  test("pretty-prints JSON with two spaces", () => {
    expect(stringifyPretty({ a: 1, b: [true, null] })).toBe('{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}');
  });

  test("falls back to String for circular values", () => {
    const value = {};
    value.self = value;
    expect(stringifyPretty(value)).toBe("[object Object]");
  });
});

describe("parseJson", () => {
  test("rejects empty and invalid input with a labelled error", () => {
    expect(parseJson("")).toEqual({ ok: false, error: "JSON cannot be empty." });
    expect(parseJson("   ", "Body")).toEqual({ ok: false, error: "Body cannot be empty." });
    const invalid = parseJson("{ nope", "Body");
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toStartWith("Body is not valid JSON:");
    expect(parseJson(null).ok).toBe(false);
  });

  test("parses valid primitives, arrays and objects", () => {
    expect(parseJson("42")).toEqual({ ok: true, value: 42 });
    expect(parseJson('"hi"')).toEqual({ ok: true, value: "hi" });
    expect(parseJson("[1,2]")).toEqual({ ok: true, value: [1, 2] });
    expect(parseJson('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(parseJson("null")).toEqual({ ok: true, value: null });
  });
});

describe("parseJsonObject", () => {
  test("handles empty input according to allowEmpty", () => {
    expect(parseJsonObject("", { label: "Document JSON" })).toEqual({
      ok: false,
      error: "Document JSON cannot be empty.",
    });
    expect(parseJsonObject("   ", { allowEmpty: true })).toEqual({ ok: true, value: {} });
  });

  test("rejects non-object JSON values", () => {
    for (const text of ["[]", "null", '"text"', "42", "true"]) {
      const result = parseJsonObject(text, { label: "Rules" });
      expect(result.ok).toBe(false);
      expect(result.error).toBe("Rules must be a JSON object ({ ... }).");
    }
  });

  test("accepts a JSON object including nested values", () => {
    expect(parseJsonObject('{"name":"Alex","tags":["a"],"meta":{"x":1}}')).toEqual({
      ok: true,
      value: { name: "Alex", tags: ["a"], meta: { x: 1 } },
    });
  });

  test("propagates syntax errors", () => {
    const result = parseJsonObject("{bad", { label: "Body" });
    expect(result.ok).toBe(false);
    expect(result.error).toStartWith("Body is not valid JSON:");
  });
});

describe("parseJsonValue", () => {
  test("returns undefined for empty input only when allowed", () => {
    expect(parseJsonValue("")).toEqual({ ok: false, error: "JSON cannot be empty." });
    expect(parseJsonValue("", { allowEmpty: true })).toEqual({ ok: true, value: undefined });
  });

  test("accepts any JSON value including null", () => {
    expect(parseJsonValue("null")).toEqual({ ok: true, value: null });
    expect(parseJsonValue("[1,2]")).toEqual({ ok: true, value: [1, 2] });
    expect(parseJsonValue('"hello"')).toEqual({ ok: true, value: "hello" });
    expect(parseJsonValue("{bad").ok).toBe(false);
  });
});

describe("previewValue", () => {
  test("renders compact JSON previews and truncates long values", () => {
    expect(previewValue("hi")).toBe('"hi"');
    expect(previewValue(42)).toBe("42");
    expect(previewValue(true)).toBe("true");
    expect(previewValue(null)).toBe("null");
    expect(previewValue(undefined)).toBe("undefined");
    expect(previewValue({ a: 1 })).toBe('{"a":1}');
    expect(previewValue("abcdefghij", 6)).toBe('"abcd…');
  });

  test("handles circular objects without throwing", () => {
    const value = {};
    value.self = value;
    expect(previewValue(value)).toBe("[object Object]");
  });
});

describe("listFieldTypes", () => {
  test("describes top-level fields with type and preview", () => {
    const fields = listFieldTypes({
      name: "Alex",
      age: 25,
      active: true,
      tags: ["a"],
      meta: { nested: 1 },
      nothing: null,
    });
    expect(fields.map((field) => [field.key, field.type])).toEqual([
      ["name", "string"],
      ["age", "number"],
      ["active", "boolean"],
      ["tags", "array"],
      ["meta", "object"],
      ["nothing", "null"],
    ]);
    expect(fields[0].preview).toBe('"Alex"');
    expect(fields[4].preview).toBe('{"nested":1}');
  });

  test("returns an empty list for non-object values", () => {
    expect(listFieldTypes(null)).toEqual([]);
    expect(listFieldTypes([1, 2])).toEqual([]);
    expect(listFieldTypes("text")).toEqual([]);
    expect(listFieldTypes({})).toEqual([]);
  });
});

describe("summarizeDocumentData", () => {
  test("summarizes the first four fields with previews", () => {
    expect(summarizeDocumentData({ a: 1, b: "x" })).toBe('a: 1 · b: "x"');
    expect(summarizeDocumentData({})).toBe("—");
    expect(summarizeDocumentData(null)).toBe("—");
  });

  test("limits the summary to four fields and truncates previews", () => {
    const summary = summarizeDocumentData({ a: 1, b: 2, c: 3, d: 4, e: 5 });
    expect(summary).toBe("a: 1 · b: 2 · c: 3 · d: 4");
    const long = summarizeDocumentData({ text: "x".repeat(100) });
    expect(long).toContain("…");
  });
});

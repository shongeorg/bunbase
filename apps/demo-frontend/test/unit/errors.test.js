import { describe, expect, test } from "bun:test";
import { describeError, getErrorDetails, getErrorMessage, isAuthError } from "../../src/lib/errors";

describe("getErrorMessage", () => {
  test("extracts the best available message", () => {
    expect(getErrorMessage("plain text")).toBe("plain text");
    expect(getErrorMessage(new Error("boom"))).toBe("boom");
    expect(getErrorMessage({ message: "api failure" })).toBe("api failure");
  });

  test("uses the fallback for empty or unusable errors", () => {
    expect(getErrorMessage(null, "Fallback")).toBe("Fallback");
    expect(getErrorMessage(undefined)).toBe("Something went wrong.");
    expect(getErrorMessage("", "Fallback")).toBe("Fallback");
    expect(getErrorMessage({ message: "" }, "Fallback")).toBe("Fallback");
    expect(getErrorMessage({}, "Fallback")).toBe("Fallback");
  });
});

describe("getErrorDetails", () => {
  test("returns empty string when details are absent", () => {
    expect(getErrorDetails(null)).toBe("");
    expect(getErrorDetails({})).toBe("");
    expect(getErrorDetails({ details: null })).toBe("");
    expect(getErrorDetails({ details: undefined })).toBe("");
  });

  test("returns string details as-is and pretty-prints objects", () => {
    expect(getErrorDetails({ details: "raw detail" })).toBe("raw detail");
    expect(getErrorDetails({ details: { field: "email" } })).toBe('{\n  "field": "email"\n}');
  });

  test("falls back to String for unserializable details", () => {
    const details = {};
    details.self = details;
    expect(getErrorDetails({ details })).toBe("[object Object]");
  });
});

describe("isAuthError", () => {
  test("is true only for 401 and 403", () => {
    expect(isAuthError({ status: 401 })).toBe(true);
    expect(isAuthError({ status: 403 })).toBe(true);
    expect(isAuthError({ status: 404 })).toBe(false);
    expect(isAuthError({ status: 500 })).toBe(false);
    expect(isAuthError(new Error("x"))).toBe(false);
    expect(isAuthError(null)).toBe(false);
  });
});

describe("describeError", () => {
  test("appends the error code when the message does not include it", () => {
    expect(describeError({ message: "Forbidden", code: "FORBIDDEN" })).toBe("Forbidden (FORBIDDEN)");
  });

  test("does not duplicate a code already present in the message", () => {
    expect(describeError({ message: "Forbidden (FORBIDDEN)", code: "FORBIDDEN" })).toBe(
      "Forbidden (FORBIDDEN)",
    );
  });

  test("uses the fallback message when needed", () => {
    expect(describeError(null, "Could not load.")).toBe("Could not load.");
    expect(describeError({ code: "X" }, "Fallback")).toBe("Fallback (X)");
    expect(describeError("nope")).toBe("nope");
  });
});

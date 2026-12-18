import { describe, expect, test } from "bun:test";
import { decodeJwt, formatRemainingTime, getJwtExpiry, isJwtExpired } from "../../src/lib/jwt";

function base64Url(value) {
  return Buffer.from(JSON.stringify(value), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function makeToken(payload, header = { alg: "HS256", typ: "JWT" }, signature = "sig") {
  return `${base64Url(header)}.${base64Url(payload)}.${signature}`;
}

describe("decodeJwt", () => {
  test("decodes header, payload and signature", () => {
    const token = makeToken({ sub: "user-1", email: "ada@example.com", exp: 1_900_000_000 });
    const decoded = decodeJwt(token);
    expect(decoded.header).toEqual({ alg: "HS256", typ: "JWT" });
    expect(decoded.payload).toEqual({ sub: "user-1", email: "ada@example.com", exp: 1_900_000_000 });
    expect(decoded.signature).toBe("sig");
  });

  test("decodes UTF-8 payloads correctly", () => {
    const token = makeToken({ name: "Привіт 🌍" });
    expect(decodeJwt(token).payload.name).toBe("Привіт 🌍");
  });

  test("returns null for malformed tokens", () => {
    expect(decodeJwt(null)).toBeNull();
    expect(decodeJwt("")).toBeNull();
    expect(decodeJwt("only-one-part")).toBeNull();
    expect(decodeJwt("a.b")).toBeNull();
    expect(decodeJwt("!!!.!!!.sig")).toBeNull();
    expect(decodeJwt(`${Buffer.from("not json").toString("base64url")}.${base64Url({})}.sig`)).toBeNull();
  });
});

describe("getJwtExpiry and isJwtExpired", () => {
  test("returns expiry in milliseconds or null when missing", () => {
    const token = makeToken({ exp: 1_900_000_000 });
    expect(getJwtExpiry(token)).toBe(1_900_000_000_000);
    expect(getJwtExpiry(makeToken({ sub: "no-exp" }))).toBeNull();
    expect(getJwtExpiry(makeToken({ exp: "not-a-number" }))).toBeNull();
    expect(getJwtExpiry("invalid")).toBeNull();
  });

  test("checks expiry against the supplied clock", () => {
    const token = makeToken({ exp: 1_000 });
    expect(isJwtExpired(token, 1_000_000 - 1)).toBe(false);
    expect(isJwtExpired(token, 1_000_000)).toBe(true);
    expect(isJwtExpired(token, 2_000_000)).toBe(true);
    expect(isJwtExpired("invalid")).toBe(true);
  });
});

describe("formatRemainingTime", () => {
  test("handles unknown, expired, minutes and hours", () => {
    const now = 10_000_000;
    expect(formatRemainingTime(null, now)).toBe("unknown");
    expect(formatRemainingTime(undefined, now)).toBe("unknown");
    expect(formatRemainingTime(now, now)).toBe("expired");
    expect(formatRemainingTime(now - 5_000, now)).toBe("expired");
    expect(formatRemainingTime(now + 45_000, now)).toBe("0m 45s");
    expect(formatRemainingTime(now + 125_000, now)).toBe("2m 05s");
    expect(formatRemainingTime(now + 59 * 60_000 + 59_000, now)).toBe("59m 59s");
    expect(formatRemainingTime(now + 3_600_000, now)).toBe("1h 0m");
    expect(formatRemainingTime(now + 5_400_000, now)).toBe("1h 30m");
  });
});

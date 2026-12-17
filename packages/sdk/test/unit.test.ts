import { describe, expect, test } from "bun:test";
import {
  BunBaseError,
  createClient,
  isBunBaseError,
  normalizeRealtimePath,
  RealtimeWsClient,
} from "../src/index";

describe("SDK unit", () => {
  test("normalizeRealtimePath matches server normalization", () => {
    expect(normalizeRealtimePath("rooms/room_1")).toBe("/rooms/room_1");
    expect(normalizeRealtimePath("//rooms//room_1/")).toBe("/rooms/room_1");
    expect(normalizeRealtimePath("/")).toBe("/");
    expect(normalizeRealtimePath(" /a/b.c ")).toBe("/a/b.c");
    expect(() => normalizeRealtimePath("../etc")).toThrow(BunBaseError);
    expect(() => normalizeRealtimePath("/a b")).toThrow(/Realtime path/);
    try {
      normalizeRealtimePath("/a b");
    } catch (error) {
      expect(isBunBaseError(error)).toBe(true);
      expect((error as BunBaseError).code).toBe("INVALID_PATH");
    }
  });

  test("BunBaseError exposes status, code, details and body", () => {
    const error = new BunBaseError("Denied", {
      status: 403,
      code: "RULE_DENIED",
      details: { field: "x" },
      body: { error: { code: "RULE_DENIED" } },
    });
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(BunBaseError);
    expect(error.name).toBe("BunBaseError");
    expect(error.status).toBe(403);
    expect(error.code).toBe("RULE_DENIED");
    expect(error.details).toEqual({ field: "x" });
    expect(isBunBaseError(error)).toBe(true);
    expect(isBunBaseError(new Error("plain"))).toBe(false);
  });

  test("project operations validate configuration before hitting the network", async () => {
    const client = createClient({ baseUrl: "http://localhost:1" });
    const project = client.project("proj_test", { apiKey: "" });
    expect(() => project.resolveApiKey()).toThrow(/API key is required/);
    await expect(project.documents("posts").list()).rejects.toMatchObject({
      code: "MISSING_API_KEY",
      status: 401,
    });
  });

  test("RealtimeWsClient rejects operations when not connected", async () => {
    const ws = new RealtimeWsClient({
      projectId: "proj_test",
      apiKey: "bb_pk_live_test",
      baseUrl: "http://localhost:1",
    });
    expect(ws.status).toBe("idle");
    await expect(ws.ping()).rejects.toMatchObject({ code: "WS_NOT_CONNECTED" });
    expect(() => ws.subscribePath("/a b")).toThrow(/Realtime path/);
  });

  test("requestJson maps HTTP errors to BunBaseError using a mock fetch", async () => {
    const mockFetch = async () =>
      new Response(JSON.stringify({ error: { code: "NOPE", message: "No access", details: { x: 1 } } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    const client = createClient({ baseUrl: "http://mock.local", fetch: mockFetch });
    try {
      await client.projects.get("proj_x");
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(BunBaseError);
      const err = error as BunBaseError;
      expect(err.status).toBe(403);
      expect(err.code).toBe("NOPE");
      expect(err.message).toBe("No access");
      expect(err.details).toEqual({ x: 1 });
    }
  });

  test("raw() reports non-2xx responses without throwing", async () => {
    const mockFetch = async () =>
      new Response("plain failure", { status: 502, statusText: "Bad Gateway" });
    const client = createClient({ baseUrl: "http://mock.local", fetch: mockFetch });
    const result = await client.raw("/anything", { method: "POST", body: { hello: "world" } });
    expect(result.ok).toBe(false);
    expect(result.status).toBe(502);
    expect(result.body).toBe("plain failure");
    expect(result.text).toBe("plain failure");
    expect(result.method).toBe("POST");
  });
});

import { config } from "../config";
import { unauthorized } from "./errors";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  return Buffer.from(bytes).toString("base64url");
}

export function base64UrlDecode(input: string): Uint8Array {
  return new Uint8Array(Buffer.from(input, "base64url"));
}

export function sha256Hex(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

export function randomToken(bytes = 32): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    return false;
  }
}

let jwtKeyPromise: Promise<CryptoKey> | null = null;

function getJwtKey(): Promise<CryptoKey> {
  jwtKeyPromise ??= crypto.subtle.importKey(
    "raw",
    encoder.encode(config.jwtSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return jwtKeyPromise;
}

export interface JwtClaims {
  sub: string;
  typ: "platform" | "project_user";
  iat: number;
  exp: number;
  [key: string]: unknown;
}

export async function signJwt(
  payload: Record<string, unknown>,
  ttlSeconds: number,
): Promise<{ token: string; expiresAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  const claims: JwtClaims = {
    ...payload,
    sub: String(payload.sub ?? ""),
    typ: (payload.typ as JwtClaims["typ"]) ?? "platform",
    iat: now,
    exp: now + ttlSeconds,
  };

  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(JSON.stringify(claims));
  const data = `${header}.${body}`;
  const signature = await crypto.subtle.sign("HMAC", await getJwtKey(), encoder.encode(data));
  return { token: `${data}.${base64UrlEncode(new Uint8Array(signature))}`, expiresAt: claims.exp };
}

export async function verifyJwt(token: string): Promise<JwtClaims> {
  const parts = token.split(".");
  if (parts.length !== 3) throw unauthorized("Malformed token", "INVALID_TOKEN");
  const [header, body, signature] = parts as [string, string, string];

  try {
    const key = await getJwtKey();
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signature) as any,
      encoder.encode(`${header}.${body}`),
    );
    if (!valid) throw unauthorized("Invalid token signature", "INVALID_TOKEN");

    const claims = JSON.parse(decoder.decode(base64UrlDecode(body))) as JwtClaims;
    if (typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) {
      throw unauthorized("Token expired", "TOKEN_EXPIRED");
    }
    return claims;
  } catch (error) {
    if (error instanceof Error && (error as { status?: number }).status === 401) throw error;
    throw unauthorized("Invalid token", "INVALID_TOKEN");
  }
}

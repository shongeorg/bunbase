import { config } from "../config";
import { verifyJwt, type JwtClaims } from "../lib/crypto";
import { forbidden, tooManyRequests, unauthorized } from "../lib/errors";
import type { RuleAuthContext } from "../lib/rules";
import { rateLimit } from "../infra/redis";
import { findAccountById, type Account } from "./auth.service";
import {
  assertProjectOwned,
  resolveApiKey,
  type ResolvedApiKey,
} from "./projects.service";

export function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1]!.trim() : null;
}

export interface PlatformAuth {
  account: Account;
  claims: JwtClaims;
}

/** Requires a valid platform access token (Authorization: Bearer <JWT>). */
export async function requirePlatformAuth(
  headers: Record<string, string | undefined>,
): Promise<PlatformAuth> {
  const token = extractBearer(headers.authorization ?? headers.Authorization);
  if (!token) throw unauthorized("Missing Authorization: Bearer <access token>", "MISSING_TOKEN");
  const claims = await verifyJwt(token);
  if (claims.typ !== "platform") {
    throw unauthorized("Expected a platform access token", "INVALID_TOKEN_TYPE");
  }
  const account = await findAccountById(String(claims.sub));
  if (!account) throw unauthorized("Account no longer exists", "INVALID_TOKEN");
  return { account, claims };
}

/**
 * Resolves the API key for a project-scoped data-plane request and applies rate limiting.
 * Accepts x-api-key header (or `apiKey` query parameter for WebSocket upgrades).
 */
export async function requireProjectApiKey(
  projectId: string,
  headers: Record<string, string | undefined>,
  queryApiKey?: string,
  options: { skipRateLimit?: boolean } = {},
): Promise<ResolvedApiKey> {
  const rawKey = headers["x-api-key"] ?? queryApiKey;
  if (!rawKey) throw unauthorized("Missing API key (send x-api-key header)", "MISSING_API_KEY");

  const resolved = await resolveApiKey(rawKey);
  if (resolved.projectId !== projectId) {
    throw forbidden("API key does not belong to this project", "API_KEY_PROJECT_MISMATCH");
  }

  if (!options.skipRateLimit) {
    const limit = await rateLimit(`key:${resolved.keyId}`, config.rateLimitMax, 60);
    if (!limit.allowed) {
      throw tooManyRequests(`Rate limit exceeded (${config.rateLimitMax} requests/minute)`, "RATE_LIMITED");
    }
  }
  return resolved;
}

export interface ProjectRequestAuth {
  projectId: string;
  keyId: string;
  keyType: "public" | "secret";
  /** End-user identity evaluated by Security Rules (null = anonymous). */
  auth: RuleAuthContext | null;
  /** Secret API key or the owning platform account bypasses rules. */
  bypassRules: boolean;
}

/**
 * Authenticates a data-plane request:
 *  - x-api-key is required (public or secret project key).
 *  - optional Authorization: Bearer <project-user JWT> provides the rules `auth` context.
 *  - optional Authorization: Bearer <platform JWT> of the project owner acts as admin (bypass).
 *  - if no API key is provided, a platform owner JWT alone is also accepted (console convenience).
 */
export async function authenticateProjectRequest(
  projectId: string,
  headers: Record<string, string | undefined>,
  queryApiKey?: string,
): Promise<ProjectRequestAuth> {
  const rawKey = headers["x-api-key"] ?? queryApiKey;
  const bearer = extractBearer(headers.authorization ?? headers.Authorization);

  if (!rawKey) {
    if (bearer) {
      const claims = await verifyJwt(bearer);
      if (claims.typ === "platform") {
        await assertProjectOwned(String(claims.sub), projectId);
        return {
          projectId,
          keyId: "platform",
          keyType: "secret",
          auth: null,
          bypassRules: true,
        };
      }
    }
    throw unauthorized("Missing API key (send x-api-key header)", "MISSING_API_KEY");
  }

  const resolved = await requireProjectApiKey(projectId, headers, queryApiKey);
  let auth: RuleAuthContext | null = null;
  let bypassRules = resolved.keyType === "secret";

  if (bearer) {
    const claims = await verifyJwt(bearer);
    if (claims.typ === "project_user") {
      if (claims.aud !== projectId) {
        throw unauthorized("Token is not valid for this project", "INVALID_PROJECT_TOKEN");
      }
      auth = {
        uid: String(claims.sub),
        email: typeof claims.email === "string" ? claims.email : undefined,
        token: claims,
      };
    } else if (claims.typ === "platform") {
      await assertProjectOwned(String(claims.sub), projectId);
      bypassRules = true;
    } else {
      throw unauthorized("Unsupported token type", "INVALID_TOKEN_TYPE");
    }
  }

  return {
    projectId,
    keyId: resolved.keyId,
    keyType: resolved.keyType,
    auth,
    bypassRules,
  };
}

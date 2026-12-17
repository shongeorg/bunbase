import { Elysia, t } from "elysia";
import { config } from "../config";
import { buildCookie, parseCookies } from "../lib/cookies";
import { unauthorized } from "../lib/errors";
import {
  refreshSession,
  revokeRefreshToken,
  signIn,
  signUp,
  findAccountById,
  type Session,
} from "../services/auth.service";
import { requirePlatformAuth } from "../services/requestAuth";

export const REFRESH_COOKIE = "bb_refresh";

export function refreshCookieHeader(session: Session): string {
  return buildCookie(REFRESH_COOKIE, session.refreshToken, {
    maxAge: session.refreshTokenMaxAge,
    path: "/v1/auth",
    httpOnly: true,
    sameSite: "Lax",
    secure: config.isProduction,
  });
}

export function clearRefreshCookieHeader(): string {
  return buildCookie(REFRESH_COOKIE, "", {
    maxAge: 0,
    path: "/v1/auth",
    httpOnly: true,
    sameSite: "Lax",
    secure: config.isProduction,
  });
}

function sessionBody(session: Session) {
  return {
    account: session.account,
    accessToken: session.accessToken,
    tokenType: "Bearer" as const,
    expiresIn: session.expiresIn,
  };
}

export const authRoutes = new Elysia({ prefix: "/v1/auth" })
  .post(
    "/signup",
    async ({ body, set }) => {
      const session = await signUp(body);
      set.status = 201;
      set.headers["set-cookie"] = refreshCookieHeader(session);
      return sessionBody(session);
    },
    {
      body: t.Object({
        email: t.String(),
        password: t.String(),
        name: t.Optional(t.String()),
      }),
    },
  )
  .post(
    "/signin",
    async ({ body, set }) => {
      const session = await signIn(body);
      set.headers["set-cookie"] = refreshCookieHeader(session);
      return sessionBody(session);
    },
    {
      body: t.Object({
        email: t.String(),
        password: t.String(),
      }),
    },
  )
  .post("/refresh", async ({ headers, set }) => {
    const cookies = parseCookies(headers.cookie ?? null);
    const session = await refreshSession(cookies[REFRESH_COOKIE]);
    set.headers["set-cookie"] = refreshCookieHeader(session);
    return sessionBody(session);
  })
  .post("/signout", async ({ headers, set }) => {
    const cookies = parseCookies(headers.cookie ?? null);
    await revokeRefreshToken(cookies[REFRESH_COOKIE]);
    set.headers["set-cookie"] = clearRefreshCookieHeader();
    return { ok: true };
  })
  .get("/me", async ({ headers }) => {
    const { account } = await requirePlatformAuth(headers);
    const fresh = await findAccountById(account.id);
    if (!fresh) throw unauthorized("Account no longer exists", "INVALID_TOKEN");
    return { account: fresh };
  });

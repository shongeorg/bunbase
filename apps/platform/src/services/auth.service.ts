import { config } from "../config";
import { appSql } from "../db/client";
import { hashPassword, randomToken, sha256Hex, signJwt, verifyPassword } from "../lib/crypto";
import { badRequest, conflict, unauthorized } from "../lib/errors";
import { newAccountId, newRefreshTokenId } from "../lib/ids";

export interface Account {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  createdAt: string;
}

interface AccountRow {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  password_hash: string;
  created_at: string | Date;
}

function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export interface Session {
  account: Account;
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshTokenMaxAge: number;
}

export function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) {
    throw badRequest("Invalid email address", "INVALID_EMAIL");
  }
  return normalized;
}

export function validatePassword(password: string): void {
  if (typeof password !== "string" || password.length < 8 || password.length > 256) {
    throw badRequest("Password must be between 8 and 256 characters", "INVALID_PASSWORD");
  }
}

async function issueSession(account: AccountRow): Promise<Session> {
  const { token: accessToken, expiresAt } = await signJwt(
    {
      sub: account.id,
      typ: "platform",
      email: account.email,
      role: account.role,
    },
    config.accessTokenTtlSeconds,
  );

  const refreshToken = randomToken(32);
  const refreshTokenId = newRefreshTokenId();
  const expiresAtDate = new Date(Date.now() + config.refreshTokenTtlSeconds * 1000);
  await appSql`
    insert into platform.refresh_tokens (id, account_id, token_hash, expires_at)
    values (${refreshTokenId}, ${account.id}, ${sha256Hex(refreshToken)}, ${expiresAtDate.toISOString()})
  `;

  return {
    account: toAccount(account),
    accessToken,
    expiresIn: Math.max(0, expiresAt - Math.floor(Date.now() / 1000)),
    refreshToken,
    refreshTokenMaxAge: config.refreshTokenTtlSeconds,
  };
}

export async function signUp(input: { email: string; password: string; name?: string }): Promise<Session> {
  const email = normalizeEmail(input.email);
  validatePassword(input.password);
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 120) : "";

  const existing = await appSql`select id from platform.accounts where lower(email) = ${email} limit 1`;
  if (existing.length > 0) throw conflict("An account with this email already exists", "EMAIL_TAKEN");

  const id = newAccountId();
  const passwordHash = await hashPassword(input.password);
  const rows = await appSql`
    insert into platform.accounts (id, email, name, password_hash, role)
    values (${id}, ${email}, ${name}, ${passwordHash}, ${"user"})
    returning id, email, name, role, password_hash, created_at
  `;
  return issueSession(rows[0] as AccountRow);
}

export async function signIn(input: { email: string; password: string }): Promise<Session> {
  const email = normalizeEmail(input.email);
  if (typeof input.password !== "string" || input.password.length === 0) {
    throw unauthorized("Invalid email or password", "INVALID_CREDENTIALS");
  }
  const rows = await appSql`
    select id, email, name, role, password_hash, created_at
    from platform.accounts where lower(email) = ${email} limit 1
  `;
  const row = rows[0] as AccountRow | undefined;
  if (!row) {
    // Keep a similar timing profile for unknown accounts.
    await Bun.password.verify(input.password, await hashPassword("dummy-password-value"));
    throw unauthorized("Invalid email or password", "INVALID_CREDENTIALS");
  }
  const ok = await verifyPassword(input.password, row.password_hash);
  if (!ok) throw unauthorized("Invalid email or password", "INVALID_CREDENTIALS");
  return issueSession(row);
}

export async function refreshSession(refreshToken: string | undefined): Promise<Session> {
  if (!refreshToken) throw unauthorized("Missing refresh token", "MISSING_REFRESH_TOKEN");
  const tokenHash = sha256Hex(refreshToken);
  const rows = await appSql`
    select rt.id as token_id, rt.expires_at, rt.revoked_at,
           a.id, a.email, a.name, a.role, a.password_hash, a.created_at
    from platform.refresh_tokens rt
    join platform.accounts a on a.id = rt.account_id
    where rt.token_hash = ${tokenHash}
    limit 1
  `;
  const row = rows[0] as (AccountRow & { token_id: string; expires_at: string | Date; revoked_at: string | Date | null }) | undefined;
  if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
    throw unauthorized("Invalid or expired refresh token", "INVALID_REFRESH_TOKEN");
  }

  // Rotate: revoke the old token before issuing a new pair.
  await appSql`update platform.refresh_tokens set revoked_at = now() where id = ${row.token_id}`;
  return issueSession(row);
}

export async function revokeRefreshToken(refreshToken: string | undefined): Promise<void> {
  if (!refreshToken) return;
  await appSql`
    update platform.refresh_tokens set revoked_at = now()
    where token_hash = ${sha256Hex(refreshToken)} and revoked_at is null
  `;
}

export async function findAccountById(accountId: string): Promise<Account | null> {
  const rows = await appSql`
    select id, email, name, role, password_hash, created_at
    from platform.accounts where id = ${accountId} limit 1
  `;
  const row = rows[0] as AccountRow | undefined;
  return row ? toAccount(row) : null;
}

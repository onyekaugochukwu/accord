import { randomBytes, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, getWorkspace, getWorkspaceById, runWithWorkspace, type WorkspaceRow, type UserRow } from './db.js';
import { env } from './env.js';
import { hashToken, verifyPassword } from './crypto.js';
import { HttpError, now } from './util.js';

export const SESSION_COOKIE = 'accord_session';

export interface AuthUser {
  id: string;
  workspaceId: string;
  name: string;
  username: string | null;
  email: string;
  role: 'admin' | 'member' | 'bot';
  canReview: boolean;
  mfaEnabled: boolean;
  emailVerified: boolean;
  mustChangePassword: boolean;
  locale: string;
  avatar: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  workspace?: WorkspaceRow;
}

export function toAuthUser(user: UserRow): AuthUser {
  return {
    id: user.id,
    workspaceId: user.workspace_id,
    name: user.name,
    username: user.username,
    email: user.email,
    role: user.role,
    canReview: user.role === 'admin' || Boolean(user.can_review),
    mfaEnabled: Boolean(user.totp_enabled),
    emailVerified: Boolean(user.email_verified),
    mustChangePassword: Boolean(user.must_change_password),
    locale: user.locale || 'en',
    avatar: user.avatar,
  };
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function userFromToken(token: string | undefined): AuthUser | undefined {
  if (!token) return undefined;
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash=? AND s.expires_at > ? AND u.disabled=0`,
    )
    .get(tokenHash, now()) as UserRow | undefined;
  if (row) {
    const last = lastSeenUpdates.get(tokenHash) ?? 0;
    if (now() - last > 5 * 60_000) {
      lastSeenUpdates.set(tokenHash, now());
      db.prepare('UPDATE sessions SET last_seen=? WHERE token_hash=?').run(now(), tokenHash);
    }
  }
  return row ? toAuthUser(row) : undefined;
}

const lastSeenUpdates = new Map<string, number>();

export function createSession(
  userId: string,
  meta: { userAgent?: string; ip?: string } = {},
): { token: string; expiresAt: number; sessionId: string } {
  const token = randomBytes(32).toString('base64url');
  const id = randomUUID();
  const expiresAt = now() + env.sessionDays * 24 * 60 * 60 * 1000;
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
  db.prepare(
    'INSERT INTO sessions (id,token_hash,user_id,expires_at,created_at,user_agent,ip,last_seen) VALUES (?,?,?,?,?,?,?,?)',
  ).run(
    id,
    hashToken(token),
    userId,
    expiresAt,
    now(),
    (meta.userAgent ?? '').slice(0, 300),
    (meta.ip ?? '').slice(0, 80),
    now(),
  );
  return { token, expiresAt, sessionId: id };
}

export function setSessionCookie(req: Request, res: Response, token: string, expiresAt: number): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    path: '/',
    expires: new Date(expiresAt),
  });
}

export function clearSession(req: Request, res: Response): void {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token));
  res.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: req.secure });
}

export function attachAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  const user = userFromToken(token);
  if (user) {
    const workspace = getWorkspaceById(user.workspaceId);
    if (workspace) {
      req.user = user;
      req.workspace = workspace;
      runWithWorkspace(workspace, next);
      return;
    }
  }
  next();
}

export function requireAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  if (!req.user) throw new HttpError(401, 'Not signed in');
  if (!req.workspace || req.workspace.id !== req.user.workspaceId) {
    throw new HttpError(403, 'Workspace not found');
  }
  next();
}

export function requireAdmin(req: AuthedRequest, _res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin') throw new HttpError(403, 'Admins only');
  next();
}

export function requireReviewer(req: AuthedRequest, _res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin' && !req.user?.canReview) {
    throw new HttpError(403, 'Reviewers only');
  }
  next();
}

export function assertSameOrigin(req: Request, _res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  const allowed = new Set<string>();
  const host = req.get('host');
  if (host) {
    allowed.add(`${req.protocol}://${host}`);
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (env.appOrigin) allowed.add(env.appOrigin.replace(/\/$/, ''));
  if (!env.isProduction) {
    allowed.add('http://localhost:5173');
    allowed.add('http://127.0.0.1:5173');
  }
  if (!allowed.has(origin)) throw new HttpError(403, 'Cross-origin request rejected');
  next();
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkLoginThrottle(key: string): void {
  const current = loginAttempts.get(key);
  if (current && current.resetAt > now() && current.count >= 12) {
    throw new HttpError(429, 'Too many login attempts. Try again later.');
  }
}

export function recordLoginFailure(key: string): void {
  const current = loginAttempts.get(key);
  if (!current || current.resetAt <= now()) {
    loginAttempts.set(key, { count: 1, resetAt: now() + 15 * 60_000 });
  } else {
    current.count += 1;
  }
}

export function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

export async function findUsersByCredentials(email: string, password: string): Promise<UserRow[]> {
  const rows = db
    .prepare("SELECT * FROM users WHERE lower(email)=lower(?) AND role != 'bot' AND disabled=0")
    .all(email.trim()) as unknown as UserRow[];
  const matches = await Promise.all(rows.map((user) => verifyPassword(password, user.password_hash)));
  return rows.filter((_, index) => matches[index]);
}

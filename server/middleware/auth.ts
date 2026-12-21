import type { NextFunction, Request, Response } from 'express';
import type { PermissionKey, UserRole } from '../../shared/constants.js';
import type { AuthUser } from '../../shared/types.js';
import { getDb } from '../db/connection.js';
import { hashSessionToken, parseCookies } from '../utils/crypto.js';

export const SESSION_COOKIE_NAME = 'emporio_session';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionTokenHash?: string;
    }
  }
}

export function getUserPermissions(role: UserRole): PermissionKey[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT permission_key FROM role_permissions WHERE role = ? AND allowed = 1')
    .all(role) as Array<{ permission_key: PermissionKey }>;
  return rows.map((r) => r.permission_key);
}

export function loadUserFromRequest(req: Request): AuthUser | null {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = hashSessionToken(rawToken);
  const db = getDb();
  const now = new Date().toISOString();

  const row = db
    .prepare(`
      SELECT u.id, u.name, u.email, u.role, u.active, u.must_change_password, u.last_login_at, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as
    | {
        id: number;
        name: string;
        email: string;
        role: UserRole;
        active: number;
        must_change_password: number;
        last_login_at: string | null;
        expires_at: string;
      }
    | undefined;

  if (!row || row.expires_at <= now || row.active !== 1) {
    if (row && row.expires_at <= now) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
    return null;
  }

  req.sessionTokenHash = tokenHash;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
    lastLoginAt: row.last_login_at,
    permissions: getUserPermissions(row.role),
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const user = loadUserFromRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão expirada ou não autenticada. Faça login novamente.' });
    return;
  }
  req.user = user;
  next();
}

export function requirePermission(...required: PermissionKey[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Não autenticado.' });
      return;
    }
    const permSet = new Set(req.user.permissions);
    const hasAll = required.every((p) => permSet.has(p));
    if (!hasAll) {
      res.status(403).json({
        error: 'Acesso negado. Seu perfil não possui permissão para executar esta ação.',
        missingPermissions: required.filter((p) => !permSet.has(p)),
      });
      return;
    }
    next();
  };
}

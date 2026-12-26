import type { Context, Next } from 'hono';
import type { PermissionKey, UserRole } from '../../shared/constants.js';
import type { AuthUser } from '../../shared/types.js';
import type { DbClient } from '../db/client.js';
import type { AppEnv } from '../types.js';
import { hashSessionToken, parseCookies } from '../utils/crypto.js';

export const SESSION_COOKIE_NAME = 'emporio_session';

export async function getUserPermissions(db: DbClient, role: UserRole): Promise<PermissionKey[]> {
  const rows = await db.all<{ permission_key: PermissionKey }>(
    'SELECT permission_key FROM role_permissions WHERE role = ? AND allowed = 1',
    role,
  );
  return rows.map((r) => r.permission_key);
}

export async function loadUserFromRequest(c: Context<AppEnv>): Promise<AuthUser | null> {
  const cookies = parseCookies(c.req.header('cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = await hashSessionToken(rawToken);
  const db = c.get('db');
  const now = new Date().toISOString();

  const row = await db.get<{
    id: number;
    name: string;
    email: string;
    role: UserRole;
    active: number;
    must_change_password: number;
    last_login_at: string | null;
    expires_at: string;
  }>(
    `SELECT u.id, u.name, u.email, u.role, u.active, u.must_change_password, u.last_login_at, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    tokenHash,
  );

  if (!row || row.expires_at <= now || row.active !== 1) {
    if (row && row.expires_at <= now) {
      await db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
    }
    return null;
  }

  c.set('sessionTokenHash', tokenHash);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active === 1,
    mustChangePassword: row.must_change_password === 1,
    lastLoginAt: row.last_login_at,
    permissions: await getUserPermissions(db, row.role),
  };
}

export async function requireAuth(c: Context<AppEnv>, next: Next) {
  const user = await loadUserFromRequest(c);
  if (!user) {
    return c.json({ error: 'Sessão expirada ou não autenticada. Faça login novamente.' }, 401);
  }
  c.set('user', user);
  await next();
}

export function requirePermission(...required: PermissionKey[]) {
  return async (c: Context<AppEnv>, next: Next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Não autenticado.' }, 401);
    }
    const permSet = new Set(user.permissions);
    const hasAll = required.every((p) => permSet.has(p));
    if (!hasAll) {
      return c.json(
        {
          error: 'Acesso negado. Seu perfil não possui permissão para executar esta ação.',
          missingPermissions: required.filter((p) => !permSet.has(p)),
        },
        403,
      );
    }
    await next();
  };
}

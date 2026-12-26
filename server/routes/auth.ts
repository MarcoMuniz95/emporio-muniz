import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { z } from 'zod';
import type { UserRole } from '../../shared/constants.js';
import { getUserPermissions, requireAuth, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { generateSessionToken, hashPassword, hashSessionToken, verifyPassword } from '../utils/crypto.js';
import { getClientIp, HttpError, isSecureRequest, parseBody, readJsonBody } from '../utils/http.js';
import { checkRateLimit, clearRateLimit, recordFailedAttempt } from '../utils/rateLimit.js';

export const authRouter = new Hono<AppEnv>();

const loginSchema = z.object({
  email: z.string().email('E-mail inválido.'),
  password: z.string().min(1, 'Informe a senha.'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Informe a senha atual.'),
  newPassword: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres.'),
});

authRouter.post('/login', async (c) => {
  const { email, password } = parseBody(loginSchema, await readJsonBody(c));
  const db = c.get('db');
  const ip = getClientIp(c);
  const normalizedEmail = email.trim().toLowerCase();
  const rateKey = `login:${ip}:${normalizedEmail}`;

  await checkRateLimit(db, rateKey);

  const userRow = await db.get<{
    id: number;
    name: string;
    email: string;
    password_hash: string;
    role: UserRole;
    active: number;
    must_change_password: number;
    last_login_at: string | null;
  }>(
    `SELECT id, name, email, password_hash, role, active, must_change_password, last_login_at
     FROM users WHERE email = ?`,
    normalizedEmail,
  );

  if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
    await recordFailedAttempt(db, rateKey);
    throw new HttpError(401, 'E-mail ou senha incorretos.');
  }
  if (userRow.active !== 1) {
    throw new HttpError(403, 'Usuário desativado. Contate o administrador.');
  }

  await clearRateLimit(db, rateKey);

  const rawToken = generateSessionToken();
  const tokenHash = await hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7); // 7 days
  const ua = (c.req.header('user-agent') ?? '').slice(0, 240);

  await db.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO sessions (token_hash, user_id, expires_at, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      tokenHash,
      userRow.id,
      expiresAt.toISOString(),
      ip,
      ua,
      now.toISOString(),
    );

    await tx.run(
      'UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?',
      now.toISOString(),
      now.toISOString(),
      userRow.id,
    );

    await logAudit(tx, {
      userId: userRow.id,
      userName: userRow.name,
      action: 'LOGIN',
      module: 'AUTENTICACAO',
      entityType: 'user',
      entityId: userRow.id,
      ipAddress: ip,
    });
  });

  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecureRequest(c),
    path: '/',
    maxAge: 60 * 60 * 24 * 7,
  });

  const permissions = await getUserPermissions(db, userRow.role);

  return c.json({
    user: {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: userRow.role,
      active: true,
      mustChangePassword: userRow.must_change_password === 1,
      lastLoginAt: now.toISOString(),
      permissions,
    },
  });
});

authRouter.post('/logout', requireAuth, async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const tokenHash = c.get('sessionTokenHash');
  const ip = getClientIp(c);

  await db.transaction(async (tx) => {
    if (tokenHash) {
      await tx.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
    }
    if (user) {
      await logAudit(tx, {
        userId: user.id,
        userName: user.name,
        action: 'LOGOUT',
        module: 'AUTENTICACAO',
        entityType: 'user',
        entityId: user.id,
        ipAddress: ip,
      });
    }
  });

  await db.run('DELETE FROM sessions WHERE expires_at <= ?', new Date().toISOString());
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

authRouter.get('/me', requireAuth, (c) => {
  return c.json({ user: c.get('user') });
});

authRouter.post('/change-password', requireAuth, async (c) => {
  const { currentPassword, newPassword } = parseBody(changePasswordSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const userRow = await db.get<{ id: number; name: string; password_hash: string }>(
    'SELECT id, name, password_hash FROM users WHERE id = ?',
    user.id,
  );

  if (!userRow || !(await verifyPassword(currentPassword, userRow.password_hash))) {
    throw new HttpError(400, 'A senha atual está incorreta.');
  }

  const now = new Date().toISOString();
  const nextHash = await hashPassword(newPassword);
  const currentTokenHash = c.get('sessionTokenHash');
  const ip = getClientIp(c);

  await db.transaction(async (tx) => {
    await tx.run(
      'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
      nextHash,
      now,
      userRow.id,
    );

    // Revoke all other active sessions when password changes
    if (currentTokenHash) {
      await tx.run(
        'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?',
        userRow.id,
        currentTokenHash,
      );
    } else {
      await tx.run('DELETE FROM sessions WHERE user_id = ?', userRow.id);
    }

    await logAudit(tx, {
      userId: userRow.id,
      userName: userRow.name,
      action: 'PASSWORD_CHANGED',
      module: 'AUTENTICACAO',
      entityType: 'user',
      entityId: userRow.id,
      ipAddress: ip,
    });
  });

  return c.json({ ok: true, message: 'Senha atualizada com sucesso.' });
});

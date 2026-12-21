import { Router } from 'express';
import { z } from 'zod';
import type { UserRole } from '../../shared/constants.js';
import { getDb, withTransaction } from '../db/connection.js';
import { getUserPermissions, requireAuth, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';
import { generateSessionToken, hashPassword, hashSessionToken, verifyPassword } from '../utils/crypto.js';
import { getClientIp, HttpError, parseBody } from '../utils/http.js';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email('E-mail inválido.'),
  password: z.string().min(1, 'Informe a senha.'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Informe a senha atual.'),
  newPassword: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres.'),
});

authRouter.post('/login', (req, res) => {
  const { email, password } = parseBody(loginSchema, req.body);
  const db = getDb();
  const userRow = db
    .prepare(`
      SELECT id, name, email, password_hash, role, active, must_change_password, last_login_at
      FROM users WHERE email = ?
    `)
    .get(email.trim()) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: UserRole;
        active: number;
        must_change_password: number;
        last_login_at: string | null;
      }
    | undefined;

  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    throw new HttpError(401, 'E-mail ou senha incorretos.');
  }
  if (userRow.active !== 1) {
    throw new HttpError(403, 'Usuário desativado. Contate o administrador.');
  }

  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7); // 7 days

  withTransaction((tx) => {
    tx.prepare(`
      INSERT INTO sessions (token_hash, user_id, expires_at, ip_address, user_agent, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      tokenHash,
      userRow.id,
      expiresAt.toISOString(),
      getClientIp(req),
      String(req.headers['user-agent'] ?? '').slice(0, 240),
      now.toISOString(),
    );

    tx.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(
      now.toISOString(),
      now.toISOString(),
      userRow.id,
    );

    logAudit(tx, {
      userId: userRow.id,
      userName: userRow.name,
      action: 'LOGIN',
      module: 'AUTENTICACAO',
      entityType: 'user',
      entityId: userRow.id,
      ipAddress: getClientIp(req),
    });
  });

  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 1000 * 60 * 60 * 24 * 7,
  });

  res.json({
    user: {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: userRow.role,
      active: true,
      mustChangePassword: userRow.must_change_password === 1,
      lastLoginAt: now.toISOString(),
      permissions: getUserPermissions(userRow.role),
    },
  });
});

authRouter.post('/logout', requireAuth, (req, res) => {
  const db = getDb();
  withTransaction((tx) => {
    if (req.sessionTokenHash) {
      tx.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    if (req.user) {
      logAudit(tx, {
        userId: req.user.id,
        userName: req.user.name,
        action: 'LOGOUT',
        module: 'AUTENTICACAO',
        entityType: 'user',
        entityId: req.user.id,
        ipAddress: getClientIp(req),
      });
    }
  });
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.post('/change-password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = parseBody(changePasswordSchema, req.body);
  const db = getDb();
  const userRow = db
    .prepare('SELECT id, name, password_hash FROM users WHERE id = ?')
    .get(req.user!.id) as { id: number; name: string; password_hash: string } | undefined;

  if (!userRow || !verifyPassword(currentPassword, userRow.password_hash)) {
    throw new HttpError(400, 'A senha atual está incorreta.');
  }

  const now = new Date().toISOString();
  withTransaction((tx) => {
    tx.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
    ).run(hashPassword(newPassword), now, userRow.id);

    logAudit(tx, {
      userId: userRow.id,
      userName: userRow.name,
      action: 'PASSWORD_CHANGED',
      module: 'AUTENTICACAO',
      entityType: 'user',
      entityId: userRow.id,
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true, message: 'Senha atualizada com sucesso.' });
});

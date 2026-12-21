import { Router } from 'express';
import { z } from 'zod';
import { PERMISSION_DEFINITIONS, USER_ROLES, type UserRole } from '../../shared/constants.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';
import { hashPassword } from '../utils/crypto.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const usersRouter = Router();
usersRouter.use(requireAuth);

const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome completo.'),
  email: z.string().trim().email('E-mail inválido.'),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.'),
  role: z.enum(USER_ROLES),
  active: z.boolean().optional().default(true),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome completo.'),
  email: z.string().trim().email('E-mail inválido.'),
  role: z.enum(USER_ROLES),
  active: z.boolean(),
  password: z.string().min(6, 'A nova senha deve ter no mínimo 6 caracteres.').optional().or(z.literal('')),
});

const updatePermissionsSchema = z.object({
  role: z.enum(USER_ROLES),
  permissions: z.array(z.string()),
});

usersRouter.get('/', requirePermission('users.manage'), (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT id, name, email, role, active, last_login_at, created_at, updated_at
      FROM users ORDER BY name ASC
    `)
    .all() as Array<{
    id: number;
    name: string;
    email: string;
    role: UserRole;
    active: number;
    last_login_at: string | null;
    created_at: string;
    updated_at: string;
  }>;

  res.json({
    users: rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      active: u.active === 1,
      lastLoginAt: u.last_login_at,
      createdAt: u.created_at,
      updatedAt: u.updated_at,
    })),
  });
});

usersRouter.post('/', requirePermission('users.manage'), (req, res) => {
  const data = parseBody(createUserSchema, req.body);
  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(data.email);
  if (existing) {
    throw new HttpError(409, 'Já existe um usuário cadastrado com este e-mail.');
  }

  const now = new Date().toISOString();
  const newId = withTransaction((tx) => {
    const result = tx
      .prepare(`
        INSERT INTO users (name, email, password_hash, role, active, must_change_password, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?)
      `)
      .run(data.name, data.email, hashPassword(data.password), data.role, data.active ? 1 : 0, now, now);
    const id = Number(result.lastInsertRowid);

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'USER_CREATED',
      module: 'USUARIOS',
      entityType: 'user',
      entityId: id,
      details: { name: data.name, email: data.email, role: data.role },
      ipAddress: getClientIp(req),
    });
    return id;
  });

  res.status(201).json({ id: newId });
});

usersRouter.put('/permissions/matrix', requirePermission('users.manage'), (req, res) => {
  const data = parseBody(updatePermissionsSchema, req.body);
  const validKeys = new Set<string>(PERMISSION_DEFINITIONS.map((p) => p.key));
  const selected = new Set(data.permissions.filter((p) => validKeys.has(p)));

  // Safeguard: Administrador must always retain core admin permissions
  if (data.role === 'ADMIN') {
    selected.add('users.manage');
    selected.add('settings.manage');
    selected.add('audit.view');
    selected.add('dashboard.view');
  }

  withTransaction((tx) => {
    const stmt = tx.prepare(`
      INSERT INTO role_permissions (role, permission_key, allowed)
      VALUES (?, ?, ?)
      ON CONFLICT(role, permission_key) DO UPDATE SET allowed = excluded.allowed
    `);
    for (const def of PERMISSION_DEFINITIONS) {
      stmt.run(data.role, def.key, selected.has(def.key) ? 1 : 0);
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'ROLE_PERMISSIONS_UPDATED',
      module: 'USUARIOS',
      entityType: 'role',
      entityId: data.role,
      details: { allowedCount: selected.size },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

usersRouter.get('/permissions/matrix', requirePermission('users.manage'), (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT role, permission_key, allowed FROM role_permissions')
    .all() as Array<{ role: UserRole; permission_key: string; allowed: number }>;

  const matrix: Record<string, Record<string, boolean>> = {};
  for (const r of USER_ROLES) {
    matrix[r] = {};
  }
  for (const row of rows) {
    if (!matrix[row.role]) matrix[row.role] = {};
    matrix[row.role][row.permission_key] = row.allowed === 1;
  }

  res.json({
    definitions: PERMISSION_DEFINITIONS,
    matrix,
  });
});

usersRouter.put('/:id', requirePermission('users.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = parseBody(updateUserSchema, req.body);
  const db = getDb();

  const current = db.prepare('SELECT id, role, active FROM users WHERE id = ?').get(id) as
    | { id: number; role: UserRole; active: number }
    | undefined;
  if (!current) {
    throw new HttpError(404, 'Usuário não encontrado.');
  }

  const emailOwner = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(data.email, id);
  if (emailOwner) {
    throw new HttpError(409, 'Outro usuário já utiliza este e-mail.');
  }

  // Prevent disabling or demoting the last active administrator
  if (current.role === 'ADMIN' && current.active === 1 && (data.role !== 'ADMIN' || !data.active)) {
    const otherAdmins = db
      .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN' AND active = 1 AND id != ?")
      .get(id) as { c: number };
    if (otherAdmins.c === 0) {
      throw new HttpError(400, 'Não é possível desativar ou rebaixar o único administrador ativo.');
    }
  }

  const now = new Date().toISOString();
  withTransaction((tx) => {
    if (data.password && data.password.length >= 6) {
      tx.prepare(`
        UPDATE users SET name = ?, email = ?, role = ?, active = ?, password_hash = ?, updated_at = ?
        WHERE id = ?
      `).run(data.name, data.email, data.role, data.active ? 1 : 0, hashPassword(data.password), now, id);
    } else {
      tx.prepare(`
        UPDATE users SET name = ?, email = ?, role = ?, active = ?, updated_at = ?
        WHERE id = ?
      `).run(data.name, data.email, data.role, data.active ? 1 : 0, now, id);
    }

    if (!data.active) {
      tx.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'USER_UPDATED',
      module: 'USUARIOS',
      entityType: 'user',
      entityId: id,
      details: { name: data.name, role: data.role, active: data.active, passwordChanged: Boolean(data.password) },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

usersRouter.get('/audit/logs', requirePermission('audit.view'), (req, res) => {
  const db = getDb();
  const moduleFilter = typeof req.query.module === 'string' ? req.query.module.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (moduleFilter) {
    conditions.push('module = ?');
    params.push(moduleFilter);
  }
  if (search) {
    conditions.push('(user_name LIKE ? OR action LIKE ? OR details_json LIKE ? OR entity_id LIKE ?)');
    const pattern = `%${search}%`;
    params.push(pattern, pattern, pattern, pattern);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT id, user_id, user_name, action, module, entity_type, entity_id, details_json, ip_address, created_at
      FROM audit_logs ${where}
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(...params, limit) as Array<{
    id: number;
    user_id: number | null;
    user_name: string;
    action: string;
    module: string;
    entity_type: string | null;
    entity_id: string | null;
    details_json: string | null;
    ip_address: string | null;
    created_at: string;
  }>;

  res.json({
    logs: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      userName: r.user_name,
      action: r.action,
      module: r.module,
      entityType: r.entity_type,
      entityId: r.entity_id,
      details: r.details_json ? JSON.parse(r.details_json) : null,
      ipAddress: r.ip_address,
      createdAt: r.created_at,
    })),
  });
});

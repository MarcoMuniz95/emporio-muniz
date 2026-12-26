import { Hono } from 'hono';
import { z } from 'zod';
import { PERMISSION_DEFINITIONS, USER_ROLES, type UserRole } from '../../shared/constants.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { hashPassword } from '../utils/crypto.js';
import { getClientIp, HttpError, parseBody, parseIdParam, readJsonBody } from '../utils/http.js';

export const usersRouter = new Hono<AppEnv>();
usersRouter.use('*', requireAuth);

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

usersRouter.get('/', requirePermission('users.manage'), async (c) => {
  const db = c.get('db');
  const rows = await db.all<{
    id: number;
    name: string;
    email: string;
    role: UserRole;
    active: number;
    last_login_at: string | null;
    created_at: string;
    updated_at: string;
  }>(`
    SELECT id, name, email, role, active, last_login_at, created_at, updated_at
    FROM users ORDER BY name ASC
  `);

  return c.json({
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

usersRouter.post('/', requirePermission('users.manage'), async (c) => {
  const data = parseBody(createUserSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const existing = await db.get('SELECT id FROM users WHERE email = ?', data.email);
  if (existing) {
    throw new HttpError(409, 'Já existe um usuário cadastrado com este e-mail.');
  }

  const now = new Date().toISOString();
  const passwordHash = await hashPassword(data.password);
  const ip = getClientIp(c);

  const newId = await db.transaction(async (tx) => {
    const result = await tx.run(
      `INSERT INTO users (name, email, password_hash, role, active, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      data.name,
      data.email,
      passwordHash,
      data.role,
      data.active ? 1 : 0,
      now,
      now,
    );
    const id = result.lastInsertRowid;

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'USER_CREATED',
      module: 'USUARIOS',
      entityType: 'user',
      entityId: id,
      details: { name: data.name, email: data.email, role: data.role },
      ipAddress: ip,
    });
    return id;
  });

  return c.json({ id: newId }, 201);
});

usersRouter.put('/permissions/matrix', requirePermission('users.manage'), async (c) => {
  const data = parseBody(updatePermissionsSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const validKeys = new Set<string>(PERMISSION_DEFINITIONS.map((p) => p.key));
  const selected = new Set(data.permissions.filter((p) => validKeys.has(p)));

  if (data.role === 'ADMIN') {
    selected.add('users.manage');
    selected.add('settings.manage');
    selected.add('audit.view');
    selected.add('dashboard.view');
  }

  const ip = getClientIp(c);
  await db.transaction(async (tx) => {
    for (const def of PERMISSION_DEFINITIONS) {
      await tx.run(
        `INSERT INTO role_permissions (role, permission_key, allowed)
         VALUES (?, ?, ?)
         ON CONFLICT(role, permission_key) DO UPDATE SET allowed = excluded.allowed`,
        data.role,
        def.key,
        selected.has(def.key) ? 1 : 0,
      );
    }

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'ROLE_PERMISSIONS_UPDATED',
      module: 'USUARIOS',
      entityType: 'role',
      entityId: data.role,
      details: { allowedCount: selected.size },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

usersRouter.get('/permissions/matrix', requirePermission('users.manage'), async (c) => {
  const db = c.get('db');
  const rows = await db.all<{ role: UserRole; permission_key: string; allowed: number }>(
    'SELECT role, permission_key, allowed FROM role_permissions',
  );

  const matrix: Record<string, Record<string, boolean>> = {};
  for (const r of USER_ROLES) {
    matrix[r] = {};
  }
  for (const row of rows) {
    if (!matrix[row.role]) matrix[row.role] = {};
    matrix[row.role][row.permission_key] = row.allowed === 1;
  }

  return c.json({
    definitions: PERMISSION_DEFINITIONS,
    matrix,
  });
});

usersRouter.get('/audit/logs', requirePermission('audit.view'), async (c) => {
  const db = c.get('db');
  const moduleFilter = (c.req.query('module') ?? '').trim();
  const search = (c.req.query('search') ?? '').trim();
  const limit = Math.min(200, Math.max(10, Number(c.req.query('limit')) || 100));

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
  const rows = await db.all<{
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
  }>(
    `SELECT id, user_id, user_name, action, module, entity_type, entity_id, details_json, ip_address, created_at
     FROM audit_logs ${where}
     ORDER BY id DESC
     LIMIT ?`,
    ...params,
    limit,
  );

  return c.json({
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

usersRouter.put('/:id', requirePermission('users.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const data = parseBody(updateUserSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;

  const current = await db.get<{ id: number; role: UserRole; active: number }>(
    'SELECT id, role, active FROM users WHERE id = ?',
    id,
  );
  if (!current) {
    throw new HttpError(404, 'Usuário não encontrado.');
  }

  const emailOwner = await db.get('SELECT id FROM users WHERE email = ? AND id != ?', data.email, id);
  if (emailOwner) {
    throw new HttpError(409, 'Outro usuário já utiliza este e-mail.');
  }

  if (current.role === 'ADMIN' && current.active === 1 && (data.role !== 'ADMIN' || !data.active)) {
    const otherAdmins = (await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN' AND active = 1 AND id != ?",
      id,
    )) ?? { c: 0 };
    if (otherAdmins.c === 0) {
      throw new HttpError(400, 'Não é possível desativar ou rebaixar o único administrador ativo.');
    }
  }

  const now = new Date().toISOString();
  const nextPasswordHash = data.password && data.password.length >= 6 ? await hashPassword(data.password) : null;
  const ip = getClientIp(c);

  await db.transaction(async (tx) => {
    if (nextPasswordHash) {
      await tx.run(
        `UPDATE users SET name = ?, email = ?, role = ?, active = ?, password_hash = ?, updated_at = ?
         WHERE id = ?`,
        data.name,
        data.email,
        data.role,
        data.active ? 1 : 0,
        nextPasswordHash,
        now,
        id,
      );
    } else {
      await tx.run(
        `UPDATE users SET name = ?, email = ?, role = ?, active = ?, updated_at = ?
         WHERE id = ?`,
        data.name,
        data.email,
        data.role,
        data.active ? 1 : 0,
        now,
        id,
      );
    }

    // Revoke active sessions if user was deactivated, password reset, or role changed
    if (!data.active || nextPasswordHash || current.role !== data.role) {
      await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
    }

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'USER_UPDATED',
      module: 'USUARIOS',
      entityType: 'user',
      entityId: id,
      details: { name: data.name, role: data.role, active: data.active, passwordChanged: Boolean(data.password) },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

usersRouter.delete('/:id', requirePermission('users.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const currentUser = c.get('user')!;
  const ip = getClientIp(c);

  if (id === currentUser.id) {
    throw new HttpError(400, 'Você não pode excluir o seu próprio usuário enquanto estiver logado.');
  }

  const target = await db.get<{ id: number; name: string; email: string; role: UserRole; active: number }>(
    'SELECT id, name, email, role, active FROM users WHERE id = ?',
    id,
  );
  if (!target) {
    throw new HttpError(404, 'Usuário não encontrado.');
  }

  if (target.role === 'ADMIN' && target.active === 1) {
    const otherAdmins = (await db.get<{ c: number }>(
      "SELECT COUNT(*) as c FROM users WHERE role = 'ADMIN' AND active = 1 AND id != ?",
      id,
    )) ?? { c: 0 };
    if (otherAdmins.c === 0) {
      throw new HttpError(400, 'Não é possível excluir o único administrador ativo do sistema.');
    }
  }

  const hasRefs = Boolean(
    (await db.get('SELECT id FROM sales WHERE user_id = ? OR cancelled_by = ? LIMIT 1', id, id)) ||
      (await db.get('SELECT id FROM stock_movements WHERE user_id = ? LIMIT 1', id)) ||
      (await db.get('SELECT id FROM inventory_counts WHERE created_by = ? OR finalized_by = ? LIMIT 1', id, id)) ||
      (await db.get('SELECT id FROM cash_registers WHERE opened_by = ? OR closed_by = ? LIMIT 1', id, id)) ||
      (await db.get('SELECT id FROM loyalty_transactions WHERE user_id = ? LIMIT 1', id)) ||
      (await db.get('SELECT id FROM purchase_orders WHERE created_by = ? OR received_by = ? LIMIT 1', id, id)) ||
      (await db.get('SELECT id FROM financial_entries WHERE user_id = ? LIMIT 1', id)),
  );

  if (hasRefs) {
    const now = new Date().toISOString();
    await db.transaction(async (tx) => {
      await tx.run('UPDATE users SET active = 0, updated_at = ? WHERE id = ?', now, id);
      await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
      await logAudit(tx, {
        userId: currentUser.id,
        userName: currentUser.name,
        action: 'USER_DEACTIVATED',
        module: 'USUARIOS',
        entityType: 'user',
        entityId: id,
        details: {
          name: target.name,
          email: target.email,
          reason: 'Usuário possui histórico operacional; desativado com segurança.',
        },
        ipAddress: ip,
      });
    });

    return c.json({
      ok: true,
      deactivatedOnly: true,
      message:
        'Este usuário possui histórico de vendas, estoque ou financeiro e foi desativado para preservar a integridade dos registros.',
    });
  }

  await db.transaction(async (tx) => {
    await tx.run('UPDATE system_settings SET updated_by = NULL WHERE updated_by = ?', id);
    await tx.run('UPDATE audit_logs SET user_id = NULL WHERE user_id = ?', id);
    await tx.run('DELETE FROM sessions WHERE user_id = ?', id);
    await tx.run('DELETE FROM users WHERE id = ?', id);
    await logAudit(tx, {
      userId: currentUser.id,
      userName: currentUser.name,
      action: 'USER_DELETED',
      module: 'USUARIOS',
      entityType: 'user',
      entityId: id,
      details: { name: target.name, email: target.email, role: target.role },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true, deactivatedOnly: false });
});

import { Hono } from 'hono';
import { z } from 'zod';
import { isValidCpfOrCnpj } from '../../shared/formatters.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam, readJsonBody } from '../utils/http.js';

export const suppliersRouter = new Hono<AppEnv>();
suppliersRouter.use('*', requireAuth);

const supplierSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome ou razão social.'),
  document: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine((val) => !val || isValidCpfOrCnpj(val), 'CNPJ ou CPF inválido.'),
  phone: z.string().trim().optional().nullable(),
  email: z.string().trim().email('E-mail inválido.').optional().nullable().or(z.literal('')),
  address: z.string().trim().optional().nullable(),
  commercialContact: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().nullable(),
  active: z.boolean().optional().default(true),
});

suppliersRouter.get('/', requirePermission('suppliers.view'), async (c) => {
  const db = c.get('db');
  const search = (c.req.query('search') ?? '').trim();
  const where = search
    ? 'WHERE s.name LIKE ? OR s.document LIKE ? OR s.commercial_contact LIKE ?'
    : '';
  const params = search ? [`%${search}%`, `%${search}%`, `%${search}%`] : [];

  const rows = await db.all<Record<string, unknown>>(
    `SELECT
      s.id, s.name, s.document, s.phone, s.email, s.address,
      s.commercial_contact as commercialContact, s.notes, s.active, s.is_demo as isDemo,
      s.created_at as createdAt, s.updated_at as updatedAt,
      (SELECT COUNT(*) FROM products p WHERE p.supplier_id = s.id) as productCount,
      (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.id) as orderCount
    FROM suppliers s
    ${where}
    ORDER BY s.name ASC`,
    ...params,
  );

  return c.json({
    suppliers: rows.map((r) => ({
      ...r,
      active: r.active === 1,
      isDemo: r.isDemo === 1,
    })),
  });
});

suppliersRouter.post('/', requirePermission('suppliers.manage'), async (c) => {
  const data = parseBody(supplierSchema, await readJsonBody(c));
  const now = new Date().toISOString();
  const db = c.get('db');
  const user = c.get('user')!;
  const ip = getClientIp(c);

  const id = await db.transaction(async (tx) => {
    const result = await tx.run(
      `INSERT INTO suppliers (
        name, document, phone, email, address, commercial_contact, notes, active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      data.name,
      data.document || null,
      data.phone || null,
      data.email || null,
      data.address || null,
      data.commercialContact || null,
      data.notes || null,
      data.active ? 1 : 0,
      now,
      now,
    );
    const supId = result.lastInsertRowid;
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'SUPPLIER_CREATED',
      module: 'FORNECEDORES',
      entityType: 'supplier',
      entityId: supId,
      details: { name: data.name },
      ipAddress: ip,
    });
    return supId;
  });

  return c.json({ id }, 201);
});

suppliersRouter.put('/:id', requirePermission('suppliers.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const data = parseBody(supplierSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const exists = await db.get('SELECT id FROM suppliers WHERE id = ?', id);
  if (!exists) throw new HttpError(404, 'Fornecedor não encontrado.');

  const now = new Date().toISOString();
  const ip = getClientIp(c);
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE suppliers SET
        name = ?, document = ?, phone = ?, email = ?, address = ?,
        commercial_contact = ?, notes = ?, active = ?, updated_at = ?
      WHERE id = ?`,
      data.name,
      data.document || null,
      data.phone || null,
      data.email || null,
      data.address || null,
      data.commercialContact || null,
      data.notes || null,
      data.active ? 1 : 0,
      now,
      id,
    );
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'SUPPLIER_UPDATED',
      module: 'FORNECEDORES',
      entityType: 'supplier',
      entityId: id,
      details: { name: data.name, active: data.active },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

suppliersRouter.delete('/:id', requirePermission('suppliers.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const user = c.get('user')!;
  const sup = await db.get<{ id: number; name: string }>('SELECT id, name FROM suppliers WHERE id = ?', id);
  if (!sup) throw new HttpError(404, 'Fornecedor não encontrado.');

  const hasRefs =
    (await db.get('SELECT id FROM products WHERE supplier_id = ? LIMIT 1', id)) ||
    (await db.get('SELECT id FROM purchase_orders WHERE supplier_id = ? LIMIT 1', id));

  if (hasRefs) {
    await db.transaction(async (tx) => {
      await tx.run('UPDATE suppliers SET active = 0, updated_at = ? WHERE id = ?', new Date().toISOString(), id);
    });
    return c.json({
      ok: true,
      deactivatedOnly: true,
      message: 'Fornecedor vinculado a produtos ou pedidos foi desativado para preservar histórico.',
    });
  }

  const ip = getClientIp(c);
  await db.transaction(async (tx) => {
    await tx.run('DELETE FROM suppliers WHERE id = ?', id);
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'SUPPLIER_DELETED',
      module: 'FORNECEDORES',
      entityType: 'supplier',
      entityId: id,
      details: { name: sup.name },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true, deactivatedOnly: false });
});

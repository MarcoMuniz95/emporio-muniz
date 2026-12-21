import { Router } from 'express';
import { z } from 'zod';
import { isValidCpfOrCnpj } from '../../shared/formatters.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const suppliersRouter = Router();
suppliersRouter.use(requireAuth);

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

suppliersRouter.get('/', requirePermission('suppliers.view'), (req, res) => {
  const db = getDb();
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const where = search
    ? 'WHERE s.name LIKE ? OR s.document LIKE ? OR s.commercial_contact LIKE ?'
    : '';
  const params = search ? [`%${search}%`, `%${search}%`, `%${search}%`] : [];

  const rows = db
    .prepare(`
      SELECT
        s.id, s.name, s.document, s.phone, s.email, s.address,
        s.commercial_contact as commercialContact, s.notes, s.active, s.is_demo as isDemo,
        s.created_at as createdAt, s.updated_at as updatedAt,
        (SELECT COUNT(*) FROM products p WHERE p.supplier_id = s.id) as productCount,
        (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.id) as orderCount
      FROM suppliers s
      ${where}
      ORDER BY s.name ASC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  res.json({
    suppliers: rows.map((r) => ({
      ...r,
      active: r.active === 1,
      isDemo: r.isDemo === 1,
    })),
  });
});

suppliersRouter.post('/', requirePermission('suppliers.manage'), (req, res) => {
  const data = parseBody(supplierSchema, req.body);
  const now = new Date().toISOString();

  const id = withTransaction((tx) => {
    const result = tx
      .prepare(`
        INSERT INTO suppliers (
          name, document, phone, email, address, commercial_contact, notes, active, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `)
      .run(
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
    const supId = Number(result.lastInsertRowid);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'SUPPLIER_CREATED',
      module: 'FORNECEDORES',
      entityType: 'supplier',
      entityId: supId,
      details: { name: data.name },
      ipAddress: getClientIp(req),
    });
    return supId;
  });

  res.status(201).json({ id });
});

suppliersRouter.put('/:id', requirePermission('suppliers.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = parseBody(supplierSchema, req.body);
  const db = getDb();
  const exists = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(id);
  if (!exists) throw new HttpError(404, 'Fornecedor não encontrado.');

  const now = new Date().toISOString();
  withTransaction((tx) => {
    tx.prepare(`
      UPDATE suppliers SET
        name = ?, document = ?, phone = ?, email = ?, address = ?,
        commercial_contact = ?, notes = ?, active = ?, updated_at = ?
      WHERE id = ?
    `).run(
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
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'SUPPLIER_UPDATED',
      module: 'FORNECEDORES',
      entityType: 'supplier',
      entityId: id,
      details: { name: data.name, active: data.active },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

suppliersRouter.delete('/:id', requirePermission('suppliers.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const sup = db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(id) as
    | { id: number; name: string }
    | undefined;
  if (!sup) throw new HttpError(404, 'Fornecedor não encontrado.');

  const hasRefs =
    db.prepare('SELECT id FROM products WHERE supplier_id = ? LIMIT 1').get(id) ||
    db.prepare('SELECT id FROM purchase_orders WHERE supplier_id = ? LIMIT 1').get(id);

  if (hasRefs) {
    withTransaction((tx) => {
      tx.prepare('UPDATE suppliers SET active = 0, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        id,
      );
    });
    res.json({
      ok: true,
      deactivatedOnly: true,
      message: 'Fornecedor vinculado a produtos ou pedidos foi desativado para preservar histórico.',
    });
    return;
  }

  withTransaction((tx) => {
    tx.prepare('DELETE FROM suppliers WHERE id = ?').run(id);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'SUPPLIER_DELETED',
      module: 'FORNECEDORES',
      entityType: 'supplier',
      entityId: id,
      details: { name: sup.name },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true, deactivatedOnly: false });
});

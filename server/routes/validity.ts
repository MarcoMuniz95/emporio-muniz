import { Router } from 'express';
import { z } from 'zod';
import { diffDaysISODate, roundQty, todayISODateSP } from '../../shared/formatters.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { adjustProductStock } from '../services/stockService.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const validityRouter = Router();
validityRouter.use(requireAuth);

const createBatchSchema = z.object({
  productId: z.number().int().positive('Selecione um produto.'),
  supplierId: z.number().int().positive().optional().nullable(),
  batchCode: z.string().trim().min(1, 'Informe o código do lote.'),
  manufactureDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de fabricação inválida.')
    .optional()
    .nullable()
    .or(z.literal('')),
  expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de validade inválida.'),
  qty: z.number().positive('A quantidade deve ser maior que zero.'),
  addToProductStock: z.boolean().optional().default(true),
  notes: z.string().trim().optional().nullable(),
});

function classifyExpiry(days: number, thresholds: number[]): 'VENCIDO' | 'CRITICO' | 'URGENTE' | 'ATENCAO' | 'PREVENTIVO' | 'OK' {
  const sorted = [...thresholds].sort((a, b) => a - b); // e.g. [3, 7, 15, 30]
  if (days < 0) return 'VENCIDO';
  if (days <= (sorted[0] ?? 3)) return 'CRITICO';
  if (days <= (sorted[1] ?? 7)) return 'URGENTE';
  if (days <= (sorted[2] ?? 15)) return 'ATENCAO';
  if (days <= (sorted[3] ?? 30)) return 'PREVENTIVO';
  return 'OK';
}

validityRouter.get('/batches', requirePermission('validity.view'), (req, res) => {
  const db = getDb();
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'ATIVO';
  const alertFilter = typeof req.query.alert === 'string' ? req.query.alert : 'ALL';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  const alertsRow = db
    .prepare("SELECT value_json FROM system_settings WHERE key = 'alerts_config'")
    .get() as { value_json: string } | undefined;
  const validityDays = alertsRow
    ? (JSON.parse(alertsRow.value_json) as { validityDays: number[] }).validityDays
    : [30, 15, 7, 3];

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (statusFilter !== 'ALL') {
    conditions.push('b.status = ?');
    params.push(statusFilter);
  }
  if (search) {
    conditions.push('(p.name LIKE ? OR b.batch_code LIKE ? OR p.internal_code LIKE ?)');
    const pat = `%${search}%`;
    params.push(pat, pat, pat);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT
        b.id, b.product_id as productId, p.name as productName, p.internal_code as productInternalCode,
        p.unit as productUnit, p.cost_cents as costCents,
        b.supplier_id as supplierId, s.name as supplierName,
        b.batch_code as batchCode, b.manufacture_date as manufactureDate, b.expiry_date as expiryDate,
        b.initial_qty as initialQty, b.current_qty as currentQty, b.status, b.notes,
        b.is_demo as isDemo, b.created_at as createdAt, b.updated_at as updatedAt
      FROM product_batches b
      JOIN products p ON p.id = b.product_id
      LEFT JOIN suppliers s ON s.id = b.supplier_id
      ${where}
      ORDER BY b.expiry_date ASC, b.id ASC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const today = todayISODateSP();
  const mapped = rows.map((r) => {
    const daysUntilExpiry = diffDaysISODate(String(r.expiryDate), today);
    const alertLevel =
      r.status === 'ATIVO' && Number(r.currentQty) > 0
        ? classifyExpiry(daysUntilExpiry, validityDays)
        : 'OK';
    return {
      ...r,
      isDemo: r.isDemo === 1,
      daysUntilExpiry,
      alertLevel,
    };
  });

  const filtered =
    alertFilter === 'ALL'
      ? mapped
      : alertFilter === 'EXPIRING'
        ? mapped.filter((b) => b.alertLevel !== 'OK')
        : mapped.filter((b) => b.alertLevel === alertFilter);

  const summary = {
    vencidos: mapped.filter((b) => b.alertLevel === 'VENCIDO').length,
    criticos: mapped.filter((b) => b.alertLevel === 'CRITICO').length,
    urgentes: mapped.filter((b) => b.alertLevel === 'URGENTE').length,
    atencao: mapped.filter((b) => b.alertLevel === 'ATENCAO').length,
    preventivos: mapped.filter((b) => b.alertLevel === 'PREVENTIVO').length,
  };

  res.json({ batches: filtered, validityDays, summary });
});

validityRouter.post('/batches', requirePermission('validity.manage'), (req, res) => {
  const data = parseBody(createBatchSchema, req.body);
  const db = getDb();
  const prod = db.prepare('SELECT id, name, supplier_id, cost_cents FROM products WHERE id = ?').get(data.productId) as
    | { id: number; name: string; supplier_id: number | null; cost_cents: number }
    | undefined;
  if (!prod) throw new HttpError(404, 'Produto não encontrado.');

  if (data.manufactureDate && data.expiryDate < data.manufactureDate) {
    throw new HttpError(400, 'A data de validade não pode ser anterior à data de fabricação.');
  }

  const now = new Date().toISOString();
  const qty = roundQty(data.qty);

  const batchId = withTransaction((tx) => {
    const resBatch = tx
      .prepare(`
        INSERT INTO product_batches (
          product_id, supplier_id, batch_code, manufacture_date, expiry_date,
          initial_qty, current_qty, status, notes, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ATIVO', ?, 0, ?, ?)
      `)
      .run(
        data.productId,
        data.supplierId ?? prod.supplier_id ?? null,
        data.batchCode,
        data.manufactureDate || null,
        data.expiryDate,
        qty,
        data.addToProductStock ? 0 : qty,
        data.notes ?? null,
        now,
        now,
      );
    const id = Number(resBatch.lastInsertRowid);

    if (data.addToProductStock) {
      adjustProductStock(tx, {
        productId: data.productId,
        batchId: id,
        type: 'ENTRADA',
        qtyDelta: qty,
        unitCostCents: prod.cost_cents,
        reason: `Cadastro de lote ${data.batchCode} (Val. ${data.expiryDate})`,
        referenceType: 'batch',
        referenceId: id,
        userId: req.user!.id,
      });
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'BATCH_CREATED',
      module: 'VALIDADE',
      entityType: 'product_batch',
      entityId: id,
      details: { productId: data.productId, batchCode: data.batchCode, expiryDate: data.expiryDate, qty },
      ipAddress: getClientIp(req),
    });

    return id;
  });

  res.status(201).json({ id: batchId });
});

const discardSchema = z.object({
  qty: z.number().positive('Informe a quantidade descartada.').optional(),
  reason: z.string().trim().min(3, 'Informe o motivo do descarte ou perda.'),
  recordFinancialLoss: z.boolean().optional().default(true),
});

validityRouter.post('/batches/:id/discard', requirePermission('validity.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = parseBody(discardSchema, req.body);
  const db = getDb();

  const batch = db
    .prepare(`
      SELECT b.id, b.product_id, b.batch_code, b.current_qty, b.status, p.name as productName, p.cost_cents, p.stock_qty
      FROM product_batches b
      JOIN products p ON p.id = b.product_id
      WHERE b.id = ?
    `)
    .get(id) as
    | {
        id: number;
        product_id: number;
        batch_code: string;
        current_qty: number;
        status: string;
        productName: string;
        cost_cents: number;
        stock_qty: number;
      }
    | undefined;

  if (!batch) throw new HttpError(404, 'Lote não encontrado.');
  if (batch.status !== 'ATIVO' || batch.current_qty <= 0) {
    throw new HttpError(400, 'Este lote já está esgotado ou descartado.');
  }

  const discardQty = roundQty(data.qty ?? batch.current_qty);
  if (discardQty > batch.current_qty) {
    throw new HttpError(400, `Quantidade de descarte (${discardQty}) maior que o saldo do lote (${batch.current_qty}).`);
  }

  const now = new Date().toISOString();

  withTransaction((tx) => {
    const remaining = roundQty(batch.current_qty - discardQty);
    const nextStatus = remaining === 0 ? 'DESCARTADO' : 'ATIVO';

    // Deduct from product stock (capped safely if product stock is already below batch discrepancy, or require matching stock)
    if (batch.stock_qty >= discardQty) {
      adjustProductStock(tx, {
        productId: batch.product_id,
        batchId: batch.id,
        type: 'PERDA',
        qtyDelta: -discardQty,
        unitCostCents: batch.cost_cents,
        reason: `Descarte lote ${batch.batch_code}: ${data.reason}`,
        referenceType: 'batch_discard',
        referenceId: batch.id,
        userId: req.user!.id,
      });
    } else {
      tx.prepare('UPDATE product_batches SET current_qty = ?, status = ?, updated_at = ? WHERE id = ?').run(
        remaining,
        nextStatus,
        now,
        batch.id,
      );
    }

    if (remaining === 0) {
      tx.prepare("UPDATE product_batches SET status = 'DESCARTADO', updated_at = ? WHERE id = ?").run(now, batch.id);
    }

    if (data.recordFinancialLoss) {
      const lossCents = Math.round(batch.cost_cents * discardQty);
      if (lossCents > 0) {
        const lossCat = tx
          .prepare("SELECT id FROM financial_categories WHERE name = 'Perdas e Descartes' LIMIT 1")
          .get() as { id: number } | undefined;
        const fallbackCat = tx
          .prepare("SELECT id FROM financial_categories WHERE type = 'DESPESA' LIMIT 1")
          .get() as { id: number };
        tx.prepare(`
          INSERT INTO financial_entries (
            entry_type, title, description, category_id, amount_cents, due_date, paid_at,
            payment_method, status, user_id, is_demo, created_at, updated_at
          ) VALUES ('PAGAR', ?, ?, ?, ?, ?, ?, 'Perda / Descarte', 'PAGO', ?, 0, ?, ?)
        `).run(
          `Descarte de lote ${batch.batch_code} — ${batch.productName}`,
          data.reason,
          lossCat?.id ?? fallbackCat.id,
          lossCents,
          todayISODateSP(),
          now,
          req.user!.id,
          now,
          now,
        );
      }
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'BATCH_DISCARDED',
      module: 'VALIDADE',
      entityType: 'product_batch',
      entityId: batch.id,
      details: { batchCode: batch.batch_code, discardQty, reason: data.reason },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

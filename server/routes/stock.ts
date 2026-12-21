import { Router } from 'express';
import { z } from 'zod';
import { roundQty, todayISODateSP } from '../../shared/formatters.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { adjustProductStock } from '../services/stockService.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const stockRouter = Router();
stockRouter.use(requireAuth);

const movementSchema = z.object({
  productId: z.number().int().positive('Selecione o produto.'),
  batchId: z.number().int().positive().optional().nullable(),
  type: z.enum(['ENTRADA', 'SAIDA', 'AJUSTE', 'PERDA']),
  qty: z.number().positive('A quantidade deve ser maior que zero.'),
  // For AJUSTE, direction can be 'ADD' or 'SUBTRACT'
  adjustDirection: z.enum(['ADD', 'SUBTRACT']).optional().default('ADD'),
  unitCostCents: z.number().int().min(0).optional().nullable(),
  reason: z.string().trim().min(3, 'Informe o motivo da movimentação.'),
  idempotencyKey: z.string().trim().optional().nullable(),
  // Optional batch creation on ENTRADA
  newBatch: z
    .object({
      batchCode: z.string().trim().min(1),
      manufactureDate: z.string().optional().nullable(),
      expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de validade inválida.'),
      supplierId: z.number().int().positive().optional().nullable(),
    })
    .optional()
    .nullable(),
  recordFinancialLoss: z.boolean().optional().default(false),
});

stockRouter.get('/movements', requirePermission('stock.view'), (req, res) => {
  const db = getDb();
  const productId = req.query.productId ? Number(req.query.productId) : null;
  const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';
  const limit = Math.min(300, Math.max(20, Number(req.query.limit) || 120));

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (productId) {
    conditions.push('sm.product_id = ?');
    params.push(productId);
  }
  if (type) {
    conditions.push('sm.type = ?');
    params.push(type);
  }
  if (startDate) {
    conditions.push("substr(datetime(sm.created_at, '-3 hours'), 1, 10) >= ?");
    params.push(startDate);
  }
  if (endDate) {
    conditions.push("substr(datetime(sm.created_at, '-3 hours'), 1, 10) <= ?");
    params.push(endDate);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT
        sm.id, sm.product_id as productId, p.name as productName, p.unit as productUnit,
        sm.batch_id as batchId, pb.batch_code as batchCode,
        sm.type, sm.qty_delta as qtyDelta, sm.qty_before as qtyBefore, sm.qty_after as qtyAfter,
        sm.unit_cost_cents as unitCostCents, sm.reason, sm.reference_type as referenceType,
        sm.reference_id as referenceId, sm.user_id as userId, u.name as userName,
        sm.is_demo as isDemo, sm.created_at as createdAt
      FROM stock_movements sm
      JOIN products p ON p.id = sm.product_id
      LEFT JOIN product_batches pb ON pb.id = sm.batch_id
      JOIN users u ON u.id = sm.user_id
      ${where}
      ORDER BY sm.id DESC
      LIMIT ?
    `)
    .all(...params, limit) as Array<Record<string, unknown>>;

  res.json({
    movements: rows.map((r) => ({ ...r, isDemo: r.isDemo === 1 })),
  });
});

stockRouter.get('/alerts', requirePermission('stock.view'), (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        p.id, p.name, p.internal_code as internalCode, p.unit,
        p.stock_qty as stockQty, p.min_stock as minStock, p.max_stock as maxStock,
        p.cost_cents as costCents, c.name as categoryName, s.name as supplierName
      FROM products p
      JOIN categories c ON c.id = p.category_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.active = 1 AND p.stock_qty <= p.min_stock
      ORDER BY (p.stock_qty - p.min_stock) ASC
    `)
    .all() as Array<{
    id: number;
    name: string;
    internalCode: string;
    unit: string;
    stockQty: number;
    minStock: number;
    maxStock: number;
    costCents: number;
    categoryName: string;
    supplierName: string | null;
  }>;

  res.json({
    alerts: rows.map((r) => ({
      ...r,
      suggestedOrderQty: r.maxStock > r.stockQty ? roundQty(r.maxStock - r.stockQty) : roundQty(Math.max(1, r.minStock * 2 - r.stockQty)),
    })),
  });
});

stockRouter.post('/movements', requirePermission('stock.manage'), (req, res) => {
  const data = parseBody(movementSchema, req.body);

  const result = withTransaction((tx) => {
    let targetBatchId = data.batchId ?? null;
    const now = new Date().toISOString();

    if (data.type === 'ENTRADA' && data.newBatch) {
      const prod = tx.prepare('SELECT supplier_id FROM products WHERE id = ?').get(data.productId) as
        | { supplier_id: number | null }
        | undefined;
      if (!prod) throw new HttpError(404, 'Produto não encontrado.');
      const batchRes = tx
        .prepare(`
          INSERT INTO product_batches (
            product_id, supplier_id, batch_code, manufacture_date, expiry_date,
            initial_qty, current_qty, status, notes, is_demo, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 'ATIVO', ?, 0, ?, ?)
        `)
        .run(
          data.productId,
          data.newBatch.supplierId ?? prod.supplier_id ?? null,
          data.newBatch.batchCode,
          data.newBatch.manufactureDate || null,
          data.newBatch.expiryDate,
          roundQty(data.qty),
          data.reason,
          now,
          now,
        );
      targetBatchId = Number(batchRes.lastInsertRowid);
    }

    const signedDelta =
      data.type === 'ENTRADA'
        ? data.qty
        : data.type === 'AJUSTE'
          ? data.adjustDirection === 'SUBTRACT'
            ? -data.qty
            : data.qty
          : -data.qty;

    const adj = adjustProductStock(tx, {
      productId: data.productId,
      batchId: targetBatchId,
      type: data.type,
      qtyDelta: signedDelta,
      unitCostCents: data.unitCostCents ?? null,
      reason: data.reason,
      referenceType: 'manual',
      idempotencyKey: data.idempotencyKey ?? null,
      userId: req.user!.id,
    });

    if (!adj.duplicate && data.type === 'PERDA' && data.recordFinancialLoss) {
      const prod = tx
        .prepare('SELECT name, cost_cents FROM products WHERE id = ?')
        .get(data.productId) as { name: string; cost_cents: number };
      const lossCat = tx
        .prepare("SELECT id FROM financial_categories WHERE name = 'Perdas e Descartes' LIMIT 1")
        .get() as { id: number } | undefined;
      const fallbackCat = tx
        .prepare("SELECT id FROM financial_categories WHERE type = 'DESPESA' LIMIT 1")
        .get() as { id: number };
      const lossCents = Math.round((data.unitCostCents ?? prod.cost_cents) * data.qty);

      if (lossCents > 0) {
        tx.prepare(`
          INSERT INTO financial_entries (
            entry_type, title, description, category_id, amount_cents, due_date, paid_at,
            payment_method, status, user_id, is_demo, created_at, updated_at
          ) VALUES ('PAGAR', ?, ?, ?, ?, ?, ?, 'Perda de Estoque', 'PAGO', ?, 0, ?, ?)
        `).run(
          `Perda de estoque: ${prod.name}`,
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

    if (!adj.duplicate) {
      logAudit(tx, {
        userId: req.user!.id,
        userName: req.user!.name,
        action: `STOCK_${data.type}`,
        module: 'ESTOQUE',
        entityType: 'product',
        entityId: data.productId,
        details: { delta: signedDelta, before: adj.qtyBefore, after: adj.qtyAfter, reason: data.reason },
        ipAddress: getClientIp(req),
      });
    }

    return adj;
  });

  res.status(201).json(result);
});

// ---- INVENTORY COUNTS ----
stockRouter.get('/inventories', requirePermission('stock.view'), (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        ic.id, ic.title, ic.status, ic.notes, ic.created_at as createdAt, ic.finalized_at as finalizedAt,
        u1.name as createdByName, u2.name as finalizedByName,
        (SELECT COUNT(*) FROM inventory_count_items ici WHERE ici.inventory_id = ic.id) as itemsCount
      FROM inventory_counts ic
      JOIN users u1 ON u1.id = ic.created_by
      LEFT JOIN users u2 ON u2.id = ic.finalized_by
      ORDER BY ic.id DESC
      LIMIT 30
    `)
    .all();

  res.json({ inventories: rows });
});

stockRouter.get('/inventories/:id', requirePermission('stock.view'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const inv = db
    .prepare(`
      SELECT ic.*, u1.name as createdByName, u2.name as finalizedByName
      FROM inventory_counts ic
      JOIN users u1 ON u1.id = ic.created_by
      LEFT JOIN users u2 ON u2.id = ic.finalized_by
      WHERE ic.id = ?
    `)
    .get(id);
  if (!inv) throw new HttpError(404, 'Inventário não encontrado.');

  const items = db
    .prepare(`
      SELECT
        ici.id, ici.product_id as productId, p.name as productName, p.internal_code as internalCode,
        p.unit, ici.expected_qty as expectedQty, ici.counted_qty as countedQty,
        ici.difference_qty as differenceQty, ici.applied
      FROM inventory_count_items ici
      JOIN products p ON p.id = ici.product_id
      WHERE ici.inventory_id = ?
      ORDER BY p.name ASC
    `)
    .all(id) as Array<Record<string, unknown>>;

  res.json({
    inventory: inv,
    items: items.map((i) => ({ ...i, applied: i.applied === 1 })),
  });
});

stockRouter.post('/inventories', requirePermission('stock.manage'), (req, res) => {
  const schema = z.object({
    title: z.string().trim().min(3, 'Informe um título para o inventário.'),
    notes: z.string().trim().optional().nullable(),
    categoryId: z.number().int().positive().optional().nullable(),
  });
  const data = parseBody(schema, req.body);
  const now = new Date().toISOString();

  const id = withTransaction((tx) => {
    const resInv = tx
      .prepare('INSERT INTO inventory_counts (title, status, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(data.title, 'ABERTO', data.notes ?? null, req.user!.id, now);
    const invId = Number(resInv.lastInsertRowid);

    const prods = data.categoryId
      ? (tx
          .prepare('SELECT id, stock_qty FROM products WHERE active = 1 AND category_id = ? ORDER BY name')
          .all(data.categoryId) as Array<{ id: number; stock_qty: number }>)
      : (tx
          .prepare('SELECT id, stock_qty FROM products WHERE active = 1 ORDER BY name')
          .all() as Array<{ id: number; stock_qty: number }>);

    const insertItem = tx.prepare(`
      INSERT INTO inventory_count_items (inventory_id, product_id, expected_qty, counted_qty, difference_qty, applied)
      VALUES (?, ?, ?, ?, 0, 0)
    `);
    for (const p of prods) {
      insertItem.run(invId, p.id, p.stock_qty, p.stock_qty);
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'INVENTORY_CREATED',
      module: 'ESTOQUE',
      entityType: 'inventory_count',
      entityId: invId,
      details: { title: data.title, itemsCount: prods.length },
      ipAddress: getClientIp(req),
    });

    return invId;
  });

  res.status(201).json({ id });
});

stockRouter.put('/inventories/:id/items', requirePermission('stock.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const schema = z.object({
    items: z.array(
      z.object({
        productId: z.number().int().positive(),
        countedQty: z.number().min(0, 'Contagem não pode ser negativa.'),
      }),
    ),
  });
  const data = parseBody(schema, req.body);
  const db = getDb();
  const inv = db.prepare('SELECT id, status FROM inventory_counts WHERE id = ?').get(id) as
    | { id: number; status: string }
    | undefined;
  if (!inv) throw new HttpError(404, 'Inventário não encontrado.');
  if (inv.status !== 'ABERTO') throw new HttpError(400, 'Este inventário já foi finalizado ou cancelado.');

  withTransaction((tx) => {
    const stmt = tx.prepare(`
      UPDATE inventory_count_items
      SET counted_qty = ?, difference_qty = ROUND(? - expected_qty, 3)
      WHERE inventory_id = ? AND product_id = ?
    `);
    for (const item of data.items) {
      const counted = roundQty(item.countedQty);
      stmt.run(counted, counted, id, item.productId);
    }
  });

  res.json({ ok: true });
});

stockRouter.post('/inventories/:id/finalize', requirePermission('stock.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const inv = db.prepare('SELECT id, title, status FROM inventory_counts WHERE id = ?').get(id) as
    | { id: number; title: string; status: string }
    | undefined;
  if (!inv) throw new HttpError(404, 'Inventário não encontrado.');
  if (inv.status !== 'ABERTO') throw new HttpError(400, 'Este inventário já foi finalizado.');

  const now = new Date().toISOString();
  let adjustedCount = 0;

  withTransaction((tx) => {
    const items = tx
      .prepare(`
        SELECT ici.id, ici.product_id, ici.counted_qty, p.stock_qty as current_stock
        FROM inventory_count_items ici
        JOIN products p ON p.id = ici.product_id
        WHERE ici.inventory_id = ?
      `)
      .all(id) as Array<{
      id: number;
      product_id: number;
      counted_qty: number;
      current_stock: number;
    }>;

    for (const item of items) {
      const diff = roundQty(item.counted_qty - item.current_stock);
      if (diff !== 0) {
        adjustProductStock(tx, {
          productId: item.product_id,
          type: 'INVENTARIO',
          qtyDelta: diff,
          reason: `Inventário #${id}: ${inv.title}`,
          referenceType: 'inventory_count',
          referenceId: id,
          idempotencyKey: `inv-${id}-prod-${item.product_id}`,
          userId: req.user!.id,
        });
        adjustedCount++;
      }
      tx.prepare('UPDATE inventory_count_items SET applied = 1 WHERE id = ?').run(item.id);
    }

    tx.prepare(`
      UPDATE inventory_counts SET status = 'FINALIZADO', finalized_by = ?, finalized_at = ? WHERE id = ?
    `).run(req.user!.id, now, id);

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'INVENTORY_FINALIZED',
      module: 'ESTOQUE',
      entityType: 'inventory_count',
      entityId: id,
      details: { adjustedCount },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true, adjustedCount });
});

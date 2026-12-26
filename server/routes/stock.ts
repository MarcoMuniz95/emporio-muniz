import { Hono } from 'hono';
import { z } from 'zod';
import { roundQty, todayISODateSP } from '../../shared/formatters.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { adjustProductStock } from '../services/stockService.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam, readJsonBody } from '../utils/http.js';

export const stockRouter = new Hono<AppEnv>();
stockRouter.use('*', requireAuth);

const movementSchema = z.object({
  productId: z.number().int().positive('Selecione o produto.'),
  batchId: z.number().int().positive().optional().nullable(),
  type: z.enum(['ENTRADA', 'SAIDA', 'AJUSTE', 'PERDA']),
  qty: z.number().positive('A quantidade deve ser maior que zero.'),
  adjustDirection: z.enum(['ADD', 'SUBTRACT']).optional().default('ADD'),
  unitCostCents: z.number().int().min(0).optional().nullable(),
  reason: z.string().trim().min(3, 'Informe o motivo da movimentação.'),
  idempotencyKey: z.string().trim().optional().nullable(),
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

stockRouter.get('/movements', requirePermission('stock.view'), async (c) => {
  const db = c.get('db');
  const productId = c.req.query('productId') ? Number(c.req.query('productId')) : null;
  const type = (c.req.query('type') ?? '').trim();
  const startDate = (c.req.query('startDate') ?? '').trim();
  const endDate = (c.req.query('endDate') ?? '').trim();
  const limit = Math.min(300, Math.max(20, Number(c.req.query('limit')) || 120));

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
  const rows = await db.all<Record<string, unknown>>(
    `SELECT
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
    LIMIT ?`,
    ...params,
    limit,
  );

  return c.json({
    movements: rows.map((r) => ({ ...r, isDemo: r.isDemo === 1 })),
  });
});

stockRouter.get('/alerts', requirePermission('stock.view'), async (c) => {
  const db = c.get('db');
  const rows = await db.all<{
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
  }>(`
    SELECT
      p.id, p.name, p.internal_code as internalCode, p.unit,
      p.stock_qty as stockQty, p.min_stock as minStock, p.max_stock as maxStock,
      p.cost_cents as costCents, c.name as categoryName, s.name as supplierName
    FROM products p
    JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.active = 1 AND p.stock_qty <= p.min_stock
    ORDER BY (p.stock_qty - p.min_stock) ASC
  `);

  return c.json({
    alerts: rows.map((r) => ({
      ...r,
      suggestedOrderQty:
        r.maxStock > r.stockQty
          ? roundQty(r.maxStock - r.stockQty)
          : roundQty(Math.max(1, r.minStock * 2 - r.stockQty)),
    })),
  });
});

stockRouter.post('/movements', requirePermission('stock.manage'), async (c) => {
  const data = parseBody(movementSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const ip = getClientIp(c);

  const result = await db.transaction(async (tx) => {
    let targetBatchId = data.batchId ?? null;
    const now = new Date().toISOString();

    if (data.type === 'ENTRADA' && data.newBatch) {
      const prod = await tx.get<{ supplier_id: number | null }>(
        'SELECT supplier_id FROM products WHERE id = ?',
        data.productId,
      );
      if (!prod) throw new HttpError(404, 'Produto não encontrado.');
      const batchRes = await tx.run(
        `INSERT INTO product_batches (
          product_id, supplier_id, batch_code, manufacture_date, expiry_date,
          initial_qty, current_qty, status, notes, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 'ATIVO', ?, 0, ?, ?)`,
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
      targetBatchId = batchRes.lastInsertRowid;
    }

    const signedDelta =
      data.type === 'ENTRADA'
        ? data.qty
        : data.type === 'AJUSTE'
          ? data.adjustDirection === 'SUBTRACT'
            ? -data.qty
            : data.qty
          : -data.qty;

    const adj = await adjustProductStock(tx, {
      productId: data.productId,
      batchId: targetBatchId,
      type: data.type,
      qtyDelta: signedDelta,
      unitCostCents: data.unitCostCents ?? null,
      reason: data.reason,
      referenceType: 'manual',
      idempotencyKey: data.idempotencyKey ?? null,
      userId: user.id,
    });

    if (!adj.duplicate && data.type === 'PERDA' && data.recordFinancialLoss) {
      const prod = (await tx.get<{ name: string; cost_cents: number }>(
        'SELECT name, cost_cents FROM products WHERE id = ?',
        data.productId,
      ))!;
      const lossCat = await tx.get<{ id: number }>(
        "SELECT id FROM financial_categories WHERE name = 'Perdas e Descartes' LIMIT 1",
      );
      const fallbackCat = (await tx.get<{ id: number }>(
        "SELECT id FROM financial_categories WHERE type = 'DESPESA' LIMIT 1",
      ))!;
      const lossCents = Math.round((data.unitCostCents ?? prod.cost_cents) * data.qty);

      if (lossCents > 0) {
        await tx.run(
          `INSERT INTO financial_entries (
            entry_type, title, description, category_id, amount_cents, due_date, paid_at,
            payment_method, status, user_id, is_demo, created_at, updated_at
          ) VALUES ('PAGAR', ?, ?, ?, ?, ?, ?, 'Perda de Estoque', 'PAGO', ?, 0, ?, ?)`,
          `Perda de estoque: ${prod.name}`,
          data.reason,
          lossCat?.id ?? fallbackCat.id,
          lossCents,
          todayISODateSP(),
          now,
          user.id,
          now,
          now,
        );
      }
    }

    if (!adj.duplicate) {
      await logAudit(tx, {
        userId: user.id,
        userName: user.name,
        action: `STOCK_${data.type}`,
        module: 'ESTOQUE',
        entityType: 'product',
        entityId: data.productId,
        details: { delta: signedDelta, before: adj.qtyBefore, after: adj.qtyAfter, reason: data.reason },
        ipAddress: ip,
      });
    }

    return adj;
  });

  return c.json(result, 201);
});

// ---- INVENTORY COUNTS ----
stockRouter.get('/inventories', requirePermission('stock.view'), async (c) => {
  const db = c.get('db');
  const rows = await db.all(`
    SELECT
      ic.id, ic.title, ic.status, ic.notes, ic.created_at as createdAt, ic.finalized_at as finalizedAt,
      u1.name as createdByName, u2.name as finalizedByName,
      (SELECT COUNT(*) FROM inventory_count_items ici WHERE ici.inventory_id = ic.id) as itemsCount
    FROM inventory_counts ic
    JOIN users u1 ON u1.id = ic.created_by
    LEFT JOIN users u2 ON u2.id = ic.finalized_by
    ORDER BY ic.id DESC
    LIMIT 30
  `);

  return c.json({ inventories: rows });
});

stockRouter.get('/inventories/:id', requirePermission('stock.view'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const inv = await db.get(
    `SELECT ic.*, u1.name as createdByName, u2.name as finalizedByName
     FROM inventory_counts ic
     JOIN users u1 ON u1.id = ic.created_by
     LEFT JOIN users u2 ON u2.id = ic.finalized_by
     WHERE ic.id = ?`,
    id,
  );
  if (!inv) throw new HttpError(404, 'Inventário não encontrado.');

  const items = await db.all<Record<string, unknown>>(
    `SELECT
      ici.id, ici.product_id as productId, p.name as productName, p.internal_code as internalCode,
      p.unit, ici.expected_qty as expectedQty, ici.counted_qty as countedQty,
      ici.difference_qty as differenceQty, ici.applied
     FROM inventory_count_items ici
     JOIN products p ON p.id = ici.product_id
     WHERE ici.inventory_id = ?
     ORDER BY p.name ASC`,
    id,
  );

  return c.json({
    inventory: inv,
    items: items.map((i) => ({ ...i, applied: i.applied === 1 })),
  });
});

stockRouter.post('/inventories', requirePermission('stock.manage'), async (c) => {
  const schema = z.object({
    title: z.string().trim().min(3, 'Informe um título para o inventário.'),
    notes: z.string().trim().optional().nullable(),
    categoryId: z.number().int().positive().optional().nullable(),
  });
  const data = parseBody(schema, await readJsonBody(c));
  const now = new Date().toISOString();
  const db = c.get('db');
  const user = c.get('user')!;
  const ip = getClientIp(c);

  const id = await db.transaction(async (tx) => {
    const resInv = await tx.run(
      'INSERT INTO inventory_counts (title, status, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      data.title,
      'ABERTO',
      data.notes ?? null,
      user.id,
      now,
    );
    const invId = resInv.lastInsertRowid;

    const prods = data.categoryId
      ? await tx.all<{ id: number; stock_qty: number }>(
          'SELECT id, stock_qty FROM products WHERE active = 1 AND category_id = ? ORDER BY name',
          data.categoryId,
        )
      : await tx.all<{ id: number; stock_qty: number }>(
          'SELECT id, stock_qty FROM products WHERE active = 1 ORDER BY name',
        );

    for (const p of prods) {
      await tx.run(
        `INSERT INTO inventory_count_items (inventory_id, product_id, expected_qty, counted_qty, difference_qty, applied)
         VALUES (?, ?, ?, ?, 0, 0)`,
        invId,
        p.id,
        p.stock_qty,
        p.stock_qty,
      );
    }

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'INVENTORY_CREATED',
      module: 'ESTOQUE',
      entityType: 'inventory_count',
      entityId: invId,
      details: { title: data.title, itemsCount: prods.length },
      ipAddress: ip,
    });

    return invId;
  });

  return c.json({ id }, 201);
});

stockRouter.put('/inventories/:id/items', requirePermission('stock.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const schema = z.object({
    items: z.array(
      z.object({
        productId: z.number().int().positive(),
        countedQty: z.number().min(0, 'Contagem não pode ser negativa.'),
      }),
    ),
  });
  const data = parseBody(schema, await readJsonBody(c));
  const db = c.get('db');
  const inv = await db.get<{ id: number; status: string }>('SELECT id, status FROM inventory_counts WHERE id = ?', id);
  if (!inv) throw new HttpError(404, 'Inventário não encontrado.');
  if (inv.status !== 'ABERTO') throw new HttpError(400, 'Este inventário já foi finalizado ou cancelado.');

  await db.transaction(async (tx) => {
    for (const item of data.items) {
      const counted = roundQty(item.countedQty);
      await tx.run(
        `UPDATE inventory_count_items
         SET counted_qty = ?, difference_qty = ROUND(? - expected_qty, 3)
         WHERE inventory_id = ? AND product_id = ?`,
        counted,
        counted,
        id,
        item.productId,
      );
    }
  });

  return c.json({ ok: true });
});

stockRouter.post('/inventories/:id/finalize', requirePermission('stock.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const user = c.get('user')!;
  const inv = await db.get<{ id: number; title: string; status: string }>(
    'SELECT id, title, status FROM inventory_counts WHERE id = ?',
    id,
  );
  if (!inv) throw new HttpError(404, 'Inventário não encontrado.');
  if (inv.status !== 'ABERTO') throw new HttpError(400, 'Este inventário já foi finalizado.');

  const now = new Date().toISOString();
  const ip = getClientIp(c);
  let adjustedCount = 0;

  await db.transaction(async (tx) => {
    const items = await tx.all<{
      id: number;
      product_id: number;
      counted_qty: number;
      current_stock: number;
    }>(
      `SELECT ici.id, ici.product_id, ici.counted_qty, p.stock_qty as current_stock
       FROM inventory_count_items ici
       JOIN products p ON p.id = ici.product_id
       WHERE ici.inventory_id = ?`,
      id,
    );

    for (const item of items) {
      const diff = roundQty(item.counted_qty - item.current_stock);
      if (diff !== 0) {
        await adjustProductStock(tx, {
          productId: item.product_id,
          type: 'INVENTARIO',
          qtyDelta: diff,
          reason: `Inventário #${id}: ${inv.title}`,
          referenceType: 'inventory_count',
          referenceId: id,
          idempotencyKey: `inv-${id}-prod-${item.product_id}`,
          userId: user.id,
        });
        adjustedCount++;
      }
      await tx.run('UPDATE inventory_count_items SET applied = 1 WHERE id = ?', item.id);
    }

    await tx.run(
      "UPDATE inventory_counts SET status = 'FINALIZADO', finalized_by = ?, finalized_at = ? WHERE id = ?",
      user.id,
      now,
      id,
    );

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'INVENTORY_FINALIZED',
      module: 'ESTOQUE',
      entityType: 'inventory_count',
      entityId: id,
      details: { adjustedCount },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true, adjustedCount });
});

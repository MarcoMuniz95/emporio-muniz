import { Router } from 'express';
import { z } from 'zod';
import {
  addDaysISODate,
  calculateProfitMarginPct,
  roundQty,
  todayISODateSP,
} from '../../shared/formatters.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { adjustProductStock } from '../services/stockService.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const purchasesRouter = Router();
purchasesRouter.use(requireAuth);

const createPurchaseSchema = z.object({
  supplierId: z.number().int().positive('Selecione um fornecedor.'),
  orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('')),
  paymentTermsDays: z.number().int().min(0).max(365),
  paymentTermsLabel: z.string().trim().min(1),
  discountCents: z.number().int().min(0).optional().default(0),
  notes: z.string().trim().optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qtyOrdered: z.number().positive(),
        unitCostCents: z.number().int().min(0),
      }),
    )
    .min(1, 'Adicione pelo menos um produto ao pedido.'),
});

purchasesRouter.get('/', requirePermission('purchases.view'), (req, res) => {
  const db = getDb();
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const supplierId = req.query.supplierId ? Number(req.query.supplierId) : null;

  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (status !== 'ALL') {
    conditions.push('po.status = ?');
    params.push(status);
  }
  if (supplierId) {
    conditions.push('po.supplier_id = ?');
    params.push(supplierId);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const orders = db
    .prepare(`
      SELECT
        po.id, po.order_number as orderNumber, po.supplier_id as supplierId, s.name as supplierName,
        po.status, po.order_date as orderDate, po.expected_date as expectedDate,
        po.payment_terms_days as paymentTermsDays, po.payment_terms_label as paymentTermsLabel,
        po.subtotal_cents as subtotalCents, po.discount_cents as discountCents, po.total_cents as totalCents,
        po.notes, u1.name as createdByName, u2.name as receivedByName,
        po.received_at as receivedAt, po.is_demo as isDemo, po.created_at as createdAt
      FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id
      JOIN users u1 ON u1.id = po.created_by
      LEFT JOIN users u2 ON u2.id = po.received_by
      ${where}
      ORDER BY po.id DESC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  const itemStmt = db.prepare(`
    SELECT
      poi.id, poi.purchase_order_id as purchaseOrderId, poi.product_id as productId,
      p.name as productName, p.unit as productUnit,
      poi.qty_ordered as qtyOrdered, poi.qty_received as qtyReceived,
      poi.unit_cost_cents as unitCostCents, poi.total_cents as totalCents,
      poi.batch_code as batchCode, poi.manufacture_date as manufactureDate, poi.expiry_date as expiryDate
    FROM purchase_order_items poi
    JOIN products p ON p.id = poi.product_id
    WHERE poi.purchase_order_id = ?
  `);

  res.json({
    orders: orders.map((o) => ({
      ...o,
      isDemo: o.isDemo === 1,
      items: itemStmt.all(o.id as number),
    })),
  });
});

purchasesRouter.post('/', requirePermission('purchases.manage'), (req, res) => {
  const data = parseBody(createPurchaseSchema, req.body);
  const db = getDb();
  const supplier = db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(data.supplierId);
  if (!supplier) throw new HttpError(404, 'Fornecedor não encontrado.');

  const now = new Date().toISOString();
  const today = todayISODateSP();

  const orderId = withTransaction((tx) => {
    let subtotalCents = 0;
    const prepared = data.items.map((item) => {
      const prod = tx.prepare('SELECT id FROM products WHERE id = ?').get(item.productId);
      if (!prod) throw new HttpError(404, 'Produto não encontrado.');
      const qty = roundQty(item.qtyOrdered);
      const lineTotal = Math.round(item.unitCostCents * qty);
      subtotalCents += lineTotal;
      return { ...item, qty, lineTotal };
    });

    const discount = Math.min(subtotalCents, data.discountCents);
    const total = Math.max(0, subtotalCents - discount);
    const maxRow = tx.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM purchase_orders').get() as { maxId: number };
    const orderNumber = `OC-${today.slice(0, 4)}-${String(maxRow.maxId + 1).padStart(4, '0')}`;

    const resPo = tx
      .prepare(`
        INSERT INTO purchase_orders (
          order_number, supplier_id, status, order_date, expected_date,
          payment_terms_days, payment_terms_label, subtotal_cents, discount_cents, total_cents,
          notes, created_by, is_demo, created_at, updated_at
        ) VALUES (?, ?, 'PENDENTE', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `)
      .run(
        orderNumber,
        data.supplierId,
        data.orderDate,
        data.expectedDate || null,
        data.paymentTermsDays,
        data.paymentTermsLabel,
        subtotalCents,
        discount,
        total,
        data.notes ?? null,
        req.user!.id,
        now,
        now,
      );
    const id = Number(resPo.lastInsertRowid);

    const insItem = tx.prepare(`
      INSERT INTO purchase_order_items (
        purchase_order_id, product_id, qty_ordered, qty_received, unit_cost_cents, total_cents
      ) VALUES (?, ?, ?, 0, ?, ?)
    `);
    for (const p of prepared) {
      insItem.run(id, p.productId, p.qty, p.unitCostCents, p.lineTotal);
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PURCHASE_ORDER_CREATED',
      module: 'COMPRAS',
      entityType: 'purchase_order',
      entityId: id,
      details: { orderNumber, supplierId: data.supplierId, totalCents: total },
      ipAddress: getClientIp(req),
    });

    return id;
  });

  res.status(201).json({ id: orderId });
});

const receiveSchema = z.object({
  idempotencyKey: z.string().trim().min(4).optional().nullable(),
  items: z
    .array(
      z.object({
        itemId: z.number().int().positive(),
        qtyReceived: z.number().min(0),
        unitCostCents: z.number().int().min(0),
        batchCode: z.string().trim().optional().nullable(),
        manufactureDate: z.string().optional().nullable(),
        expiryDate: z.string().optional().nullable(),
      }),
    )
    .min(1),
  updateCostStrategy: z.enum(['WEIGHTED_AVG', 'LATEST']).optional().default('WEIGHTED_AVG'),
  createFinancialPayable: z.boolean().optional().default(true),
});

purchasesRouter.post('/:id/receive', requirePermission('purchases.receive'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = parseBody(receiveSchema, req.body);
  const db = getDb();

  if (data.idempotencyKey) {
    const dup = db
      .prepare('SELECT id FROM purchase_orders WHERE receive_idempotency_key = ?')
      .get(data.idempotencyKey);
    if (dup) {
      res.json({ ok: true, duplicate: true });
      return;
    }
  }

  const now = new Date().toISOString();
  const today = todayISODateSP();

  withTransaction((tx) => {
    const order = tx
      .prepare(`
        SELECT po.*, s.name as supplierName
        FROM purchase_orders po
        JOIN suppliers s ON s.id = po.supplier_id
        WHERE po.id = ?
      `)
      .get(id) as
      | {
          id: number;
          order_number: string;
          supplier_id: number;
          supplierName: string;
          status: string;
          discount_cents: number;
          payment_terms_days: number;
          payment_terms_label: string;
          receive_idempotency_key: string | null;
        }
      | undefined;

    if (!order) throw new HttpError(404, 'Pedido de compra não encontrado.');
    if (order.status === 'RECEBIDO') {
      throw new HttpError(400, 'Este pedido de compra já foi recebido anteriormente.');
    }
    if (order.status === 'CANCELADO') {
      throw new HttpError(400, 'Não é possível receber um pedido cancelado.');
    }

    let receivedSubtotal = 0;

    for (const rItem of data.items) {
      const poItem = tx
        .prepare('SELECT id, product_id FROM purchase_order_items WHERE id = ? AND purchase_order_id = ?')
        .get(rItem.itemId, order.id) as { id: number; product_id: number } | undefined;
      if (!poItem) throw new HttpError(400, 'Item do pedido não encontrado.');

      const qtyRec = roundQty(rItem.qtyReceived);
      const lineTotal = Math.round(rItem.unitCostCents * qtyRec);
      receivedSubtotal += lineTotal;

      tx.prepare(`
        UPDATE purchase_order_items
        SET qty_received = ?, unit_cost_cents = ?, total_cents = ?,
            batch_code = ?, manufacture_date = ?, expiry_date = ?
        WHERE id = ?
      `).run(
        qtyRec,
        rItem.unitCostCents,
        lineTotal,
        rItem.batchCode || null,
        rItem.manufactureDate || null,
        rItem.expiryDate || null,
        poItem.id,
      );

      if (qtyRec > 0) {
        const prod = tx
          .prepare('SELECT id, stock_qty, cost_cents, sale_price_cents FROM products WHERE id = ?')
          .get(poItem.product_id) as {
          id: number;
          stock_qty: number;
          cost_cents: number;
          sale_price_cents: number;
        };

        // Update cost (weighted avg or latest) and recalculate margin
        let newCostCents = rItem.unitCostCents;
        if (data.updateCostStrategy === 'WEIGHTED_AVG' && prod.stock_qty > 0) {
          const totalQty = prod.stock_qty + qtyRec;
          newCostCents = Math.round(
            (prod.stock_qty * prod.cost_cents + qtyRec * rItem.unitCostCents) / totalQty,
          );
        }
        const newMargin = calculateProfitMarginPct(newCostCents, prod.sale_price_cents);
        tx.prepare('UPDATE products SET cost_cents = ?, profit_margin_pct = ?, updated_at = ? WHERE id = ?').run(
          newCostCents,
          newMargin,
          now,
          prod.id,
        );

        let batchId: number | null = null;
        if (rItem.expiryDate) {
          const bCode = rItem.batchCode?.trim() || `${order.order_number}-P${prod.id}`;
          const bRes = tx
            .prepare(`
              INSERT INTO product_batches (
                product_id, supplier_id, batch_code, manufacture_date, expiry_date,
                initial_qty, current_qty, status, notes, is_demo, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 0, 'ATIVO', ?, 0, ?, ?)
            `)
            .run(
              prod.id,
              order.supplier_id,
              bCode,
              rItem.manufactureDate || null,
              rItem.expiryDate,
              qtyRec,
              `Entrada via pedido ${order.order_number}`,
              now,
              now,
            );
          batchId = Number(bRes.lastInsertRowid);
        }

        adjustProductStock(tx, {
          productId: prod.id,
          batchId,
          type: 'COMPRA',
          qtyDelta: qtyRec,
          unitCostCents: rItem.unitCostCents,
          reason: `Recebimento pedido ${order.order_number} (${order.supplierName})`,
          referenceType: 'purchase_order',
          referenceId: order.id,
          idempotencyKey: `po-${order.id}-item-${poItem.id}`,
          userId: req.user!.id,
        });
      }
    }

    const finalTotal = Math.max(0, receivedSubtotal - order.discount_cents);
    tx.prepare(`
      UPDATE purchase_orders SET
        status = 'RECEBIDO', subtotal_cents = ?, total_cents = ?,
        received_by = ?, received_at = ?, receive_idempotency_key = ?, updated_at = ?
      WHERE id = ?
    `).run(
      receivedSubtotal,
      finalTotal,
      req.user!.id,
      now,
      data.idempotencyKey ?? null,
      now,
      order.id,
    );

    if (data.createFinancialPayable && finalTotal > 0) {
      const finCat = tx
        .prepare("SELECT id FROM financial_categories WHERE name = 'Compra de Mercadorias' LIMIT 1")
        .get() as { id: number } | undefined;
      const fallbackCat = tx
        .prepare("SELECT id FROM financial_categories WHERE type = 'DESPESA' LIMIT 1")
        .get() as { id: number };
      const dueDate = addDaysISODate(today, order.payment_terms_days);

      tx.prepare(`
        INSERT INTO financial_entries (
          entry_type, title, description, category_id, supplier_id, purchase_order_id,
          amount_cents, due_date, payment_method, status, user_id, is_demo, created_at, updated_at
        ) VALUES ('PAGAR', ?, ?, ?, ?, ?, ?, ?, ?, 'PENDENTE', ?, 0, ?, ?)
      `).run(
        `Compra ${order.order_number} — ${order.supplierName}`,
        `Condição: ${order.payment_terms_label}`,
        finCat?.id ?? fallbackCat.id,
        order.supplier_id,
        order.id,
        finalTotal,
        dueDate,
        order.payment_terms_days === 0 ? 'À vista' : 'Boleto / A Prazo',
        req.user!.id,
        now,
        now,
      );
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PURCHASE_ORDER_RECEIVED',
      module: 'COMPRAS',
      entityType: 'purchase_order',
      entityId: order.id,
      details: { orderNumber: order.order_number, totalCents: finalTotal },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

purchasesRouter.post('/:id/cancel', requirePermission('purchases.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const order = db.prepare('SELECT id, order_number, status FROM purchase_orders WHERE id = ?').get(id) as
    | { id: number; order_number: string; status: string }
    | undefined;
  if (!order) throw new HttpError(404, 'Pedido não encontrado.');
  if (order.status === 'RECEBIDO') {
    throw new HttpError(400, 'Pedidos já recebidos não podem ser cancelados diretamente.');
  }

  withTransaction((tx) => {
    tx.prepare("UPDATE purchase_orders SET status = 'CANCELADO', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      id,
    );
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PURCHASE_ORDER_CANCELLED',
      module: 'COMPRAS',
      entityType: 'purchase_order',
      entityId: id,
      details: { orderNumber: order.order_number },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

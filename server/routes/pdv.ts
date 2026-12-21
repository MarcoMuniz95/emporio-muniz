import { Router } from 'express';
import { z } from 'zod';
import type { UserRole } from '../../shared/constants.js';
import { addDaysISODate, roundQty, todayISODateSP } from '../../shared/formatters.js';
import type { LoyaltyConfig, PaymentMethodConfig } from '../../shared/types.js';
import { getDb, withTransaction } from '../db/connection.js';
import { getUserPermissions, requireAuth, requirePermission } from '../middleware/auth.js';
import {
  deductStockFEFO,
  restoreStockFromAllocations,
  type BatchAllocation,
} from '../services/stockService.js';
import { logAudit } from '../utils/audit.js';
import { verifyPassword } from '../utils/crypto.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const pdvRouter = Router();
pdvRouter.use(requireAuth);

function getSettingJson<T>(key: string, fallback: T): T {
  const db = getDb();
  const row = db.prepare('SELECT value_json FROM system_settings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  return row ? (JSON.parse(row.value_json) as T) : fallback;
}

function enrichCashRegisterSummary(registerId: number, openingBalanceCents: number) {
  const db = getDb();
  const salesStats = db
    .prepare(`
      SELECT COUNT(*) as salesCount, COALESCE(SUM(total_cents), 0) as totalSalesCents
      FROM sales
      WHERE cash_register_id = ? AND status = 'CONCLUIDA'
    `)
    .get(registerId) as { salesCount: number; totalSalesCents: number };

  const byMethod = db
    .prepare(`
      SELECT sp.method_id as methodId, sp.method_name as methodName, COALESCE(SUM(sp.amount_cents), 0) as totalCents
      FROM sale_payments sp
      JOIN sales s ON s.id = sp.sale_id
      WHERE s.cash_register_id = ? AND s.status = 'CONCLUIDA'
      GROUP BY sp.method_id, sp.method_name
    `)
    .all(registerId) as Array<{ methodId: string; methodName: string; totalCents: number }>;

  const cashSalesCents = byMethod
    .filter((m) => m.methodId === 'dinheiro' || m.methodName.toLowerCase().includes('dinheiro'))
    .reduce((acc, m) => acc + m.totalCents, 0);

  return {
    expectedCashCents: openingBalanceCents + cashSalesCents,
    summary: {
      salesCount: salesStats.salesCount,
      totalSalesCents: salesStats.totalSalesCents,
      byMethod: byMethod.map((m) => ({ methodName: m.methodName, totalCents: m.totalCents })),
    },
  };
}

// ---- CASH REGISTER ----
pdvRouter.get('/register/current', requirePermission('pdv.operate'), (_req, res) => {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT cr.*, u.name as openedByName
      FROM cash_registers cr
      JOIN users u ON u.id = cr.opened_by
      WHERE cr.status = 'ABERTO'
      ORDER BY cr.id DESC
      LIMIT 1
    `)
    .get() as
    | {
        id: number;
        opened_by: number;
        openedByName: string;
        closed_by: number | null;
        opening_balance_cents: number;
        expected_cash_cents: number;
        counted_cash_cents: number | null;
        difference_cents: number | null;
        status: 'ABERTO' | 'FECHADO';
        notes: string | null;
        opened_at: string;
        closed_at: string | null;
      }
    | undefined;

  if (!row) {
    res.json({ register: null });
    return;
  }

  const enriched = enrichCashRegisterSummary(row.id, row.opening_balance_cents);
  res.json({
    register: {
      id: row.id,
      openedBy: row.opened_by,
      openedByName: row.openedByName,
      closedBy: row.closed_by,
      openingBalanceCents: row.opening_balance_cents,
      expectedCashCents: enriched.expectedCashCents,
      countedCashCents: row.counted_cash_cents,
      differenceCents: row.difference_cents,
      status: row.status,
      notes: row.notes,
      openedAt: row.opened_at,
      closedAt: row.closed_at,
      summary: enriched.summary,
    },
  });
});

pdvRouter.get('/register/history', requirePermission('cash_register.manage'), (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        cr.id, cr.opened_by as openedBy, u1.name as openedByName,
        cr.closed_by as closedBy, u2.name as closedByName,
        cr.opening_balance_cents as openingBalanceCents,
        cr.expected_cash_cents as expectedCashCents,
        cr.counted_cash_cents as countedCashCents,
        cr.difference_cents as differenceCents,
        cr.status, cr.notes, cr.opened_at as openedAt, cr.closed_at as closedAt
      FROM cash_registers cr
      JOIN users u1 ON u1.id = cr.opened_by
      LEFT JOIN users u2 ON u2.id = cr.closed_by
      ORDER BY cr.id DESC
      LIMIT 30
    `)
    .all() as Array<Record<string, unknown>>;

  res.json({ registers: rows });
});

pdvRouter.post('/register/open', requirePermission('cash_register.manage'), (req, res) => {
  const schema = z.object({
    openingBalanceCents: z.number().int().min(0, 'Saldo inicial inválido.'),
    notes: z.string().trim().optional().nullable(),
  });
  const data = parseBody(schema, req.body);
  const db = getDb();
  const open = db.prepare("SELECT id FROM cash_registers WHERE status = 'ABERTO' LIMIT 1").get();
  if (open) {
    throw new HttpError(400, 'Já existe um caixa aberto no momento.');
  }

  const now = new Date().toISOString();
  const id = withTransaction((tx) => {
    const resCr = tx
      .prepare(`
        INSERT INTO cash_registers (
          opened_by, opening_balance_cents, expected_cash_cents, status, notes, opened_at, is_demo
        ) VALUES (?, ?, ?, 'ABERTO', ?, ?, 0)
      `)
      .run(req.user!.id, data.openingBalanceCents, data.openingBalanceCents, data.notes ?? null, now);
    const crId = Number(resCr.lastInsertRowid);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'CASH_REGISTER_OPENED',
      module: 'PDV',
      entityType: 'cash_register',
      entityId: crId,
      details: { openingBalanceCents: data.openingBalanceCents },
      ipAddress: getClientIp(req),
    });
    return crId;
  });

  res.status(201).json({ id });
});

pdvRouter.post('/register/close', requirePermission('cash_register.manage'), (req, res) => {
  const schema = z.object({
    countedCashCents: z.number().int().min(0, 'Valor conferido inválido.'),
    notes: z.string().trim().optional().nullable(),
  });
  const data = parseBody(schema, req.body);
  const db = getDb();

  const open = db
    .prepare("SELECT id, opening_balance_cents FROM cash_registers WHERE status = 'ABERTO' ORDER BY id DESC LIMIT 1")
    .get() as { id: number; opening_balance_cents: number } | undefined;
  if (!open) {
    throw new HttpError(400, 'Não há nenhum caixa aberto para fechar.');
  }

  const enriched = enrichCashRegisterSummary(open.id, open.opening_balance_cents);
  const expectedCashCents = enriched.expectedCashCents;
  const differenceCents = data.countedCashCents - expectedCashCents;
  const now = new Date().toISOString();

  withTransaction((tx) => {
    tx.prepare(`
      UPDATE cash_registers
      SET closed_by = ?, expected_cash_cents = ?, counted_cash_cents = ?, difference_cents = ?,
          status = 'FECHADO', notes = COALESCE(?, notes), closed_at = ?
      WHERE id = ?
    `).run(
      req.user!.id,
      expectedCashCents,
      data.countedCashCents,
      differenceCents,
      data.notes ?? null,
      now,
      open.id,
    );

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'CASH_REGISTER_CLOSED',
      module: 'PDV',
      entityType: 'cash_register',
      entityId: open.id,
      details: { expectedCashCents, countedCashCents: data.countedCashCents, differenceCents },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true, expectedCashCents, differenceCents });
});

// ---- SALES ----
pdvRouter.get('/sales', requirePermission('pdv.operate'), (req, res) => {
  const db = getDb();
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const customerId = req.query.customerId ? Number(req.query.customerId) : null;
  const limit = Math.min(200, Math.max(20, Number(req.query.limit) || 80));

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (status !== 'ALL') {
    conditions.push('s.status = ?');
    params.push(status);
  }
  if (startDate) {
    conditions.push("substr(datetime(s.created_at, '-3 hours'), 1, 10) >= ?");
    params.push(startDate);
  }
  if (endDate) {
    conditions.push("substr(datetime(s.created_at, '-3 hours'), 1, 10) <= ?");
    params.push(endDate);
  }
  if (customerId) {
    conditions.push('s.customer_id = ?');
    params.push(customerId);
  }
  if (search) {
    conditions.push('(s.sale_number LIKE ? OR COALESCE(c.name, \'\') LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT
        s.id, s.sale_number as saleNumber, s.customer_id as customerId, c.name as customerName,
        s.user_id as userId, u.name as userName, s.cash_register_id as cashRegisterId,
        s.subtotal_cents as subtotalCents, s.item_discount_cents as itemDiscountCents,
        s.sale_discount_cents as saleDiscountCents, s.coupon_id as couponId,
        cp.code as couponCode, s.coupon_discount_cents as couponDiscountCents,
        s.loyalty_points_redeemed as loyaltyPointsRedeemed,
        s.loyalty_discount_cents as loyaltyDiscountCents,
        s.loyalty_points_earned as loyaltyPointsEarned,
        s.total_cents as totalCents, s.total_cost_cents as totalCostCents,
        s.payment_method as paymentMethod, s.status,
        s.cancelled_at as cancelledAt, u2.name as cancelledByName, s.cancel_reason as cancelReason,
        s.notes, s.is_demo as isDemo, s.created_at as createdAt
      FROM sales s
      LEFT JOIN customers c ON c.id = s.customer_id
      JOIN users u ON u.id = s.user_id
      LEFT JOIN users u2 ON u2.id = s.cancelled_by
      LEFT JOIN coupons cp ON cp.id = s.coupon_id
      ${where}
      ORDER BY s.id DESC
      LIMIT ?
    `)
    .all(...params, limit) as Array<Record<string, unknown>>;

  res.json({
    sales: rows.map((r) => ({ ...r, isDemo: r.isDemo === 1 })),
  });
});

pdvRouter.get('/sales/:id', requirePermission('pdv.operate'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const sale = db
    .prepare(`
      SELECT
        s.id, s.sale_number as saleNumber, s.customer_id as customerId, c.name as customerName,
        s.user_id as userId, u.name as userName, s.cash_register_id as cashRegisterId,
        s.subtotal_cents as subtotalCents, s.item_discount_cents as itemDiscountCents,
        s.sale_discount_cents as saleDiscountCents, s.coupon_id as couponId,
        cp.code as couponCode, s.coupon_discount_cents as couponDiscountCents,
        s.loyalty_points_redeemed as loyaltyPointsRedeemed,
        s.loyalty_discount_cents as loyaltyDiscountCents,
        s.loyalty_points_earned as loyaltyPointsEarned,
        s.total_cents as totalCents, s.total_cost_cents as totalCostCents,
        s.payment_method as paymentMethod, s.status,
        s.cancelled_at as cancelledAt, u2.name as cancelledByName, s.cancel_reason as cancelReason,
        s.notes, s.is_demo as isDemo, s.created_at as createdAt
      FROM sales s
      LEFT JOIN customers c ON c.id = s.customer_id
      JOIN users u ON u.id = s.user_id
      LEFT JOIN users u2 ON u2.id = s.cancelled_by
      LEFT JOIN coupons cp ON cp.id = s.coupon_id
      WHERE s.id = ?
    `)
    .get(id) as Record<string, unknown> | undefined;

  if (!sale) throw new HttpError(404, 'Venda não encontrada.');

  const items = db
    .prepare(`
      SELECT id, sale_id as saleId, product_id as productId, product_name as productName, unit,
        qty, unit_price_cents as unitPriceCents, unit_cost_cents as unitCostCents,
        discount_cents as discountCents, total_cents as totalCents
      FROM sale_items WHERE sale_id = ?
    `)
    .all(id);

  const payments = db
    .prepare(`
      SELECT id, sale_id as saleId, method_id as methodId, method_name as methodName,
        amount_cents as amountCents, received_cents as receivedCents, change_cents as changeCents
      FROM sale_payments WHERE sale_id = ?
    `)
    .all(id);

  res.json({
    sale: {
      ...sale,
      isDemo: sale.isDemo === 1,
      items,
      payments,
    },
  });
});

const createSaleSchema = z.object({
  idempotencyKey: z.string().trim().min(4).optional().nullable(),
  customerId: z.number().int().positive().optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        qty: z.number().positive('A quantidade deve ser maior que zero.'),
        discountCents: z.number().int().min(0).optional().default(0),
      }),
    )
    .min(1, 'Adicione pelo menos um produto à venda.'),
  saleDiscountCents: z.number().int().min(0).optional().default(0),
  couponCode: z.string().trim().optional().nullable(),
  loyaltyPointsToRedeem: z.number().int().min(0).optional().default(0),
  payments: z
    .array(
      z.object({
        methodId: z.string().trim().min(1),
        amountCents: z.number().int().min(0),
        receivedCents: z.number().int().min(0).optional(),
      }),
    )
    .min(1, 'Selecione pelo menos uma forma de pagamento.'),
  notes: z.string().trim().optional().nullable(),
});

pdvRouter.post('/sales', requirePermission('pdv.operate'), (req, res) => {
  const data = parseBody(createSaleSchema, req.body);
  const db = getDb();

  // Deduplicate idempotent retries immediately
  if (data.idempotencyKey) {
    const existing = db
      .prepare('SELECT id, sale_number as saleNumber, total_cents as totalCents FROM sales WHERE idempotency_key = ?')
      .get(data.idempotencyKey) as { id: number; saleNumber: string; totalCents: number } | undefined;
    if (existing) {
      res.json({ id: existing.id, saleNumber: existing.saleNumber, totalCents: existing.totalCents, duplicate: true });
      return;
    }
  }

  const paymentMethods = getSettingJson<PaymentMethodConfig[]>('payment_methods', []);
  const methodMap = new Map(paymentMethods.filter((m) => m.enabled).map((m) => [m.id, m]));
  const loyaltyConfig = getSettingJson<LoyaltyConfig>('loyalty_config', {
    pointsPerReal: 1,
    pointValueCents: 5,
    minRedeemPoints: 100,
    minPurchaseCents: 2000,
    expirationDays: 365,
    birthdayBonusPoints: 150,
  });

  const today = todayISODateSP();
  const now = new Date().toISOString();

  const saleResult = withTransaction((tx) => {
    // Double-check idempotency inside write lock
    if (data.idempotencyKey) {
      const existing = tx
        .prepare('SELECT id, sale_number as saleNumber, total_cents as totalCents FROM sales WHERE idempotency_key = ?')
        .get(data.idempotencyKey) as { id: number; saleNumber: string; totalCents: number } | undefined;
      if (existing) {
        return { id: existing.id, saleNumber: existing.saleNumber, totalCents: existing.totalCents, duplicate: true };
      }
    }

    // Active cash register (optional link if open)
    const openRegister = tx
      .prepare("SELECT id FROM cash_registers WHERE status = 'ABERTO' ORDER BY id DESC LIMIT 1")
      .get() as { id: number } | undefined;

    // Validate customer if provided
    let customer: { id: number; name: string; loyalty_points: number; birth_date: string | null } | undefined;
    if (data.customerId) {
      customer = tx
        .prepare('SELECT id, name, loyalty_points, birth_date FROM customers WHERE id = ? AND active = 1 AND anonymized = 0')
        .get(data.customerId) as
        | { id: number; name: string; loyalty_points: number; birth_date: string | null }
        | undefined;
      if (!customer) throw new HttpError(404, 'Cliente selecionado não encontrado ou inativo.');
    }

    // 1. Validate items & compute subtotal (before deducting stock so errors are crisp)
    let subtotalCents = 0;
    let itemDiscountCents = 0;
    const preparedItems: Array<{
      productId: number;
      qty: number;
      unitPriceCents: number;
      discountCents: number;
      lineTotalCents: number;
    }> = [];

    // Aggregate quantities per product to catch split duplicate lines exceeding stock
    const requestedByProduct = new Map<number, number>();
    for (const item of data.items) {
      const qty = roundQty(item.qty);
      requestedByProduct.set(item.productId, roundQty((requestedByProduct.get(item.productId) ?? 0) + qty));
    }

    for (const [productId, totalReqQty] of requestedByProduct.entries()) {
      const prod = tx
        .prepare('SELECT id, name, unit, sale_price_cents, stock_qty, active FROM products WHERE id = ?')
        .get(productId) as
        | { id: number; name: string; unit: string; sale_price_cents: number; stock_qty: number; active: number }
        | undefined;
      if (!prod) throw new HttpError(404, 'Um dos produtos selecionados não existe.');
      if (prod.active !== 1) throw new HttpError(400, `O produto "${prod.name}" está inativo e não pode ser vendido.`);
      if (roundQty(prod.stock_qty) < totalReqQty) {
        throw new HttpError(
          400,
          `Estoque insuficiente para "${prod.name}". Disponível: ${prod.stock_qty} ${prod.unit}.`,
        );
      }
    }

    for (const item of data.items) {
      const prod = tx
        .prepare('SELECT sale_price_cents FROM products WHERE id = ?')
        .get(item.productId) as { sale_price_cents: number };
      const qty = roundQty(item.qty);
      const grossLine = Math.round(prod.sale_price_cents * qty);
      const disc = Math.min(grossLine, item.discountCents);
      const lineTotal = Math.max(0, grossLine - disc);
      subtotalCents += grossLine;
      itemDiscountCents += disc;
      preparedItems.push({
        productId: item.productId,
        qty,
        unitPriceCents: prod.sale_price_cents,
        discountCents: disc,
        lineTotalCents: lineTotal,
      });
    }

    const netAfterItemDisc = Math.max(0, subtotalCents - itemDiscountCents);
    const saleDiscountCents = Math.min(netAfterItemDisc, data.saleDiscountCents);
    let runningTotal = Math.max(0, netAfterItemDisc - saleDiscountCents);

    // 2. Validate coupon
    let couponId: number | null = null;
    let couponDiscountCents = 0;
    if (data.couponCode) {
      const coupon = tx
        .prepare('SELECT * FROM coupons WHERE code = ? AND active = 1')
        .get(data.couponCode.trim()) as
        | {
            id: number;
            code: string;
            discount_type: 'PERCENTUAL' | 'FIXO';
            discount_value: number;
            min_purchase_cents: number;
            valid_from: string;
            valid_until: string;
            max_uses: number | null;
            used_count: number;
            target_segment: string;
          }
        | undefined;

      if (!coupon) throw new HttpError(400, 'Cupom de desconto inválido ou inativo.');
      if (today < coupon.valid_from || today > coupon.valid_until) {
        throw new HttpError(400, 'Este cupom está fora do período de validade.');
      }
      if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) {
        throw new HttpError(400, 'Este cupom atingiu o limite máximo de utilizações.');
      }
      if (netAfterItemDisc < coupon.min_purchase_cents) {
        throw new HttpError(400, 'O valor da compra não atinge o mínimo exigido para este cupom.');
      }
      if (coupon.target_segment === 'ANIVERSARIANTES') {
        if (!customer?.birth_date || customer.birth_date.slice(5, 7) !== today.slice(5, 7)) {
          throw new HttpError(400, 'Este cupom é exclusivo para clientes aniversariantes do mês.');
        }
      }

      couponId = coupon.id;
      if (coupon.discount_type === 'PERCENTUAL') {
        // discount_value stored in basis points (e.g. 1000 = 10.00%)
        couponDiscountCents = Math.min(runningTotal, Math.round((runningTotal * coupon.discount_value) / 10000));
      } else {
        couponDiscountCents = Math.min(runningTotal, coupon.discount_value);
      }
      runningTotal = Math.max(0, runningTotal - couponDiscountCents);
    }

    // 3. Validate loyalty points redemption
    let loyaltyPointsRedeemed = 0;
    let loyaltyDiscountCents = 0;
    if (data.loyaltyPointsToRedeem > 0) {
      if (!customer) {
        throw new HttpError(400, 'Identifique um cliente para resgatar pontos de fidelidade.');
      }
      if (data.loyaltyPointsToRedeem < loyaltyConfig.minRedeemPoints) {
        throw new HttpError(
          400,
          `Resgate mínimo de ${loyaltyConfig.minRedeemPoints} pontos.`,
        );
      }
      if (customer.loyalty_points < data.loyaltyPointsToRedeem) {
        throw new HttpError(
          400,
          `Saldo insuficiente de pontos (disponível: ${customer.loyalty_points} pts).`,
        );
      }
      const maxDiscount = data.loyaltyPointsToRedeem * loyaltyConfig.pointValueCents;
      loyaltyDiscountCents = Math.min(runningTotal, maxDiscount);
      loyaltyPointsRedeemed = data.loyaltyPointsToRedeem;
      runningTotal = Math.max(0, runningTotal - loyaltyDiscountCents);
    }

    const totalCents = runningTotal;

    // 4. Validate payments
    let paidSumCents = 0;
    const normalizedPayments = data.payments.map((p) => {
      const cfg = methodMap.get(p.methodId);
      if (!cfg) {
        throw new HttpError(400, `Forma de pagamento "${p.methodId}" não habilitada.`);
      }
      paidSumCents += p.amountCents;
      const received = p.receivedCents ?? p.amountCents;
      const change = cfg.type === 'DINHEIRO' ? Math.max(0, received - p.amountCents) : 0;
      return { cfg, amountCents: p.amountCents, receivedCents: received, changeCents: change };
    });

    if (paidSumCents < totalCents) {
      throw new HttpError(400, 'O valor informado nos pagamentos é inferior ao total da venda.');
    }

    // 5. Generate sale number
    const countRow = tx.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM sales').get() as { maxId: number };
    const saleNumber = `VND-${today.slice(0, 4)}-${String(countRow.maxId + 1).padStart(5, '0')}`;
    const paymentSummary =
      normalizedPayments.length === 1
        ? normalizedPayments[0].cfg.name
        : normalizedPayments.map((p) => p.cfg.name).join(' + ');

    // Calculate loyalty earned
    const loyaltyPointsEarned =
      customer && totalCents >= loyaltyConfig.minPurchaseCents
        ? Math.floor((totalCents / 100) * loyaltyConfig.pointsPerReal)
        : 0;

    // Insert Sale header first with 0 cost, then update total_cost_cents after FEFO item deductions
    const saleInsert = tx
      .prepare(`
        INSERT INTO sales (
          sale_number, customer_id, user_id, cash_register_id,
          subtotal_cents, item_discount_cents, sale_discount_cents,
          coupon_id, coupon_discount_cents, loyalty_points_redeemed,
          loyalty_discount_cents, loyalty_points_earned, total_cents, total_cost_cents,
          payment_method, status, idempotency_key, notes, is_demo, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'CONCLUIDA', ?, ?, 0, ?)
      `)
      .run(
        saleNumber,
        customer?.id ?? null,
        req.user!.id,
        openRegister?.id ?? null,
        subtotalCents,
        itemDiscountCents,
        saleDiscountCents,
        couponId,
        couponDiscountCents,
        loyaltyPointsRedeemed,
        loyaltyDiscountCents,
        loyaltyPointsEarned,
        totalCents,
        paymentSummary,
        data.idempotencyKey ?? null,
        data.notes ?? null,
        now,
      );
    const saleId = Number(saleInsert.lastInsertRowid);

    // 6. Deduct stock FEFO & insert sale_items
    let totalCostCents = 0;
    const insertItem = tx.prepare(`
      INSERT INTO sale_items (
        sale_id, product_id, product_name, unit, qty, unit_price_cents, unit_cost_cents,
        discount_cents, total_cents, batch_allocations_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const pi of preparedItems) {
      const deducted = deductStockFEFO(tx, {
        productId: pi.productId,
        qtyToDeduct: pi.qty,
        reason: `Venda PDV ${saleNumber}`,
        referenceType: 'sale',
        referenceId: saleId,
        userId: req.user!.id,
      });
      totalCostCents += Math.round(deducted.unitCostCents * pi.qty);
      insertItem.run(
        saleId,
        pi.productId,
        deducted.productName,
        deducted.unit,
        pi.qty,
        pi.unitPriceCents,
        deducted.unitCostCents,
        pi.discountCents,
        pi.lineTotalCents,
        JSON.stringify(deducted.batchAllocations),
      );
    }

    tx.prepare('UPDATE sales SET total_cost_cents = ? WHERE id = ?').run(totalCostCents, saleId);

    // 7. Insert sale_payments & financial_entries
    const vendasCat = tx
      .prepare("SELECT id FROM financial_categories WHERE name = 'Vendas PDV' LIMIT 1")
      .get() as { id: number } | undefined;
    const fallbackRevCat = tx
      .prepare("SELECT id FROM financial_categories WHERE type = 'RECEITA' LIMIT 1")
      .get() as { id: number };
    const revCatId = vendasCat?.id ?? fallbackRevCat.id;

    const insertPayment = tx.prepare(`
      INSERT INTO sale_payments (sale_id, method_id, method_name, amount_cents, received_cents, change_cents)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertFin = tx.prepare(`
      INSERT INTO financial_entries (
        entry_type, title, description, category_id, customer_id, sale_id, cash_register_id,
        amount_cents, due_date, paid_at, payment_method, status, user_id, is_demo, created_at, updated_at
      ) VALUES ('RECEBER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `);

    for (const p of normalizedPayments) {
      insertPayment.run(saleId, p.cfg.id, p.cfg.name, p.amountCents, p.receivedCents, p.changeCents);

      if (p.amountCents > 0) {
        const isDeferred = p.cfg.type === 'PRAZO';
        const dueDate = isDeferred ? addDaysISODate(today, p.cfg.settlementDays || 15) : today;
        insertFin.run(
          `Venda ${saleNumber} (${p.cfg.name})`,
          customer ? `Cliente: ${customer.name}` : 'Venda balcão PDV',
          revCatId,
          customer?.id ?? null,
          saleId,
          openRegister?.id ?? null,
          p.amountCents,
          dueDate,
          isDeferred ? null : now,
          p.cfg.name,
          isDeferred ? 'PENDENTE' : 'RECEBIDO',
          req.user!.id,
          now,
          now,
        );
      }
    }

    // 8. Update coupon usage
    if (couponId) {
      tx.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').run(couponId);
    }

    // 9. Update customer loyalty points
    if (customer) {
      let balance = customer.loyalty_points;
      if (loyaltyPointsRedeemed > 0) {
        balance = Math.max(0, balance - loyaltyPointsRedeemed);
        tx.prepare(`
          INSERT INTO loyalty_transactions (customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at)
          VALUES (?, ?, 'RESGATE', ?, ?, ?, ?, 0, ?)
        `).run(
          customer.id,
          saleId,
          -loyaltyPointsRedeemed,
          balance,
          `Resgate na venda ${saleNumber}`,
          req.user!.id,
          now,
        );
      }
      if (loyaltyPointsEarned > 0) {
        balance += loyaltyPointsEarned;
        tx.prepare(`
          INSERT INTO loyalty_transactions (customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at)
          VALUES (?, ?, 'GANHO', ?, ?, ?, ?, 0, ?)
        `).run(
          customer.id,
          saleId,
          loyaltyPointsEarned,
          balance,
          `Acúmulo na venda ${saleNumber}`,
          req.user!.id,
          now,
        );
      }
      tx.prepare('UPDATE customers SET loyalty_points = ?, updated_at = ? WHERE id = ?').run(
        balance,
        now,
        customer.id,
      );
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'SALE_COMPLETED',
      module: 'PDV',
      entityType: 'sale',
      entityId: saleId,
      details: { saleNumber, totalCents, paymentMethod: paymentSummary, itemsCount: preparedItems.length },
      ipAddress: getClientIp(req),
    });

    return { id: saleId, saleNumber, totalCents, duplicate: false };
  });

  res.status(saleResult.duplicate ? 200 : 201).json(saleResult);
});

const cancelSaleSchema = z.object({
  reason: z.string().trim().min(5, 'Informe o motivo do cancelamento (mínimo 5 caracteres).'),
  authorizerEmail: z.string().trim().email().optional(),
  authorizerPassword: z.string().optional(),
});

pdvRouter.post('/sales/:id/cancel', requirePermission('pdv.operate'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = parseBody(cancelSaleSchema, req.body);
  const db = getDb();

  let authorizerId = req.user!.id;
  let authorizerName = req.user!.name;

  // Authorization check: user either has `pdv.cancel` directly OR provides valid manager/admin credentials
  if (!req.user!.permissions.includes('pdv.cancel')) {
    if (!data.authorizerEmail || !data.authorizerPassword) {
      throw new HttpError(
        403,
        'Seu perfil exige autorização de Gerente ou Administrador para cancelar uma venda.',
      );
    }
    const authUser = db
      .prepare('SELECT id, name, password_hash, role, active FROM users WHERE email = ?')
      .get(data.authorizerEmail) as
      | { id: number; name: string; password_hash: string; role: UserRole; active: number }
      | undefined;
    if (
      !authUser ||
      authUser.active !== 1 ||
      !verifyPassword(data.authorizerPassword, authUser.password_hash)
    ) {
      throw new HttpError(403, 'Credenciais do autorizador inválidas.');
    }
    const authPerms = getUserPermissions(authUser.role);
    if (!authPerms.includes('pdv.cancel')) {
      throw new HttpError(403, 'O usuário autorizador informado não possui permissão de cancelamento.');
    }
    authorizerId = authUser.id;
    authorizerName = authUser.name;
  }

  const now = new Date().toISOString();

  withTransaction((tx) => {
    const sale = tx
      .prepare(`
        SELECT id, sale_number, customer_id, coupon_id, loyalty_points_redeemed, loyalty_points_earned, status, is_demo
        FROM sales WHERE id = ?
      `)
      .get(id) as
      | {
          id: number;
          sale_number: string;
          customer_id: number | null;
          coupon_id: number | null;
          loyalty_points_redeemed: number;
          loyalty_points_earned: number;
          status: string;
          is_demo: number;
        }
      | undefined;

    if (!sale) throw new HttpError(404, 'Venda não encontrada.');
    if (sale.status === 'CANCELADA') {
      throw new HttpError(400, 'Esta venda já foi cancelada anteriormente.');
    }

    const items = tx
      .prepare('SELECT product_id, qty, unit_cost_cents, batch_allocations_json FROM sale_items WHERE sale_id = ?')
      .all(sale.id) as Array<{
      product_id: number;
      qty: number;
      unit_cost_cents: number;
      batch_allocations_json: string | null;
    }>;

    for (const item of items) {
      const allocs: BatchAllocation[] = item.batch_allocations_json
        ? (JSON.parse(item.batch_allocations_json) as BatchAllocation[])
        : [];
      restoreStockFromAllocations(tx, {
        productId: item.product_id,
        qtyToRestore: item.qty,
        batchAllocations: allocs,
        unitCostCents: item.unit_cost_cents,
        reason: `Cancelamento venda ${sale.sale_number}: ${data.reason}`,
        referenceType: 'sale_cancel',
        referenceId: sale.id,
        userId: authorizerId,
        isDemo: sale.is_demo === 1,
      });
    }

    tx.prepare(`
      UPDATE sales
      SET status = 'CANCELADA', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?
      WHERE id = ?
    `).run(now, authorizerId, data.reason, sale.id);

    tx.prepare(`
      UPDATE financial_entries
      SET status = 'CANCELADO', updated_at = ?
      WHERE sale_id = ?
    `).run(now, sale.id);

    if (sale.coupon_id) {
      tx.prepare('UPDATE coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?').run(sale.coupon_id);
    }

    if (sale.customer_id && (sale.loyalty_points_earned > 0 || sale.loyalty_points_redeemed > 0)) {
      const cust = tx
        .prepare('SELECT loyalty_points FROM customers WHERE id = ?')
        .get(sale.customer_id) as { loyalty_points: number } | undefined;
      if (cust) {
        const netAdjust = sale.loyalty_points_redeemed - sale.loyalty_points_earned;
        const nextBalance = Math.max(0, cust.loyalty_points + netAdjust);
        tx.prepare('UPDATE customers SET loyalty_points = ?, updated_at = ? WHERE id = ?').run(
          nextBalance,
          now,
          sale.customer_id,
        );
        if (netAdjust !== 0) {
          tx.prepare(`
            INSERT INTO loyalty_transactions (customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at)
            VALUES (?, ?, 'ESTORNO', ?, ?, ?, ?, 0, ?)
          `).run(
            sale.customer_id,
            sale.id,
            netAdjust,
            nextBalance,
            `Estorno de pontos — cancelamento ${sale.sale_number}`,
            authorizerId,
            now,
          );
        }
      }
    }

    logAudit(tx, {
      userId: authorizerId,
      userName: authorizerName,
      action: 'SALE_CANCELLED',
      module: 'PDV',
      entityType: 'sale',
      entityId: sale.id,
      details: {
        saleNumber: sale.sale_number,
        reason: data.reason,
        requestedBy: req.user!.name,
      },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

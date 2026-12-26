import { Hono } from 'hono';
import { z } from 'zod';
import type { UserRole } from '../../shared/constants.js';
import { addDaysISODate, roundQty, todayISODateSP } from '../../shared/formatters.js';
import type { LoyaltyConfig, PaymentMethodConfig } from '../../shared/types.js';
import type { DbClient } from '../db/client.js';
import { getUserPermissions, requireAuth, requirePermission } from '../middleware/auth.js';
import {
  deductStockFEFO,
  restoreStockFromAllocations,
  type BatchAllocation,
} from '../services/stockService.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { verifyPassword } from '../utils/crypto.js';
import { getClientIp, HttpError, parseBody, parseIdParam, readJsonBody } from '../utils/http.js';
import { checkRateLimit, clearRateLimit, recordFailedAttempt } from '../utils/rateLimit.js';

export const pdvRouter = new Hono<AppEnv>();
pdvRouter.use('*', requireAuth);

async function getSettingJson<T>(db: DbClient, key: string, fallback: T): Promise<T> {
  const row = await db.get<{ value_json: string }>('SELECT value_json FROM system_settings WHERE key = ?', key);
  return row ? (JSON.parse(row.value_json) as T) : fallback;
}

async function enrichCashRegisterSummary(db: DbClient, registerId: number, openingBalanceCents: number) {
  const salesStats = (await db.get<{ salesCount: number; totalSalesCents: number }>(
    `SELECT COUNT(*) as salesCount, COALESCE(SUM(total_cents), 0) as totalSalesCents
     FROM sales
     WHERE cash_register_id = ? AND status = 'CONCLUIDA'`,
    registerId,
  )) ?? { salesCount: 0, totalSalesCents: 0 };

  const byMethod = await db.all<{ methodId: string; methodName: string; totalCents: number }>(
    `SELECT sp.method_id as methodId, sp.method_name as methodName, COALESCE(SUM(sp.amount_cents), 0) as totalCents
     FROM sale_payments sp
     JOIN sales s ON s.id = sp.sale_id
     WHERE s.cash_register_id = ? AND s.status = 'CONCLUIDA'
     GROUP BY sp.method_id, sp.method_name`,
    registerId,
  );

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
pdvRouter.get('/register/current', requirePermission('pdv.operate'), async (c) => {
  const db = c.get('db');
  const row = await db.get<{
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
  }>(`
    SELECT cr.*, u.name as openedByName
    FROM cash_registers cr
    JOIN users u ON u.id = cr.opened_by
    WHERE cr.status = 'ABERTO'
    ORDER BY cr.id DESC
    LIMIT 1
  `);

  if (!row) {
    return c.json({ register: null });
  }

  const enriched = await enrichCashRegisterSummary(db, row.id, row.opening_balance_cents);
  return c.json({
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

pdvRouter.get('/register/history', requirePermission('cash_register.manage'), async (c) => {
  const db = c.get('db');
  const rows = await db.all<Record<string, unknown>>(`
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
  `);

  return c.json({ registers: rows });
});

pdvRouter.post('/register/open', requirePermission('cash_register.manage'), async (c) => {
  const schema = z.object({
    openingBalanceCents: z.number().int().min(0, 'Saldo inicial inválido.'),
    notes: z.string().trim().optional().nullable(),
  });
  const data = parseBody(schema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const open = await db.get("SELECT id FROM cash_registers WHERE status = 'ABERTO' LIMIT 1");
  if (open) {
    throw new HttpError(400, 'Já existe um caixa aberto no momento.');
  }

  const now = new Date().toISOString();
  const ip = getClientIp(c);
  const id = await db.transaction(async (tx) => {
    const resCr = await tx.run(
      `INSERT INTO cash_registers (
        opened_by, opening_balance_cents, expected_cash_cents, status, notes, opened_at, is_demo
      ) VALUES (?, ?, ?, 'ABERTO', ?, ?, 0)`,
      user.id,
      data.openingBalanceCents,
      data.openingBalanceCents,
      data.notes ?? null,
      now,
    );
    const crId = resCr.lastInsertRowid;
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'CASH_REGISTER_OPENED',
      module: 'PDV',
      entityType: 'cash_register',
      entityId: crId,
      details: { openingBalanceCents: data.openingBalanceCents },
      ipAddress: ip,
    });
    return crId;
  });

  return c.json({ id }, 201);
});

pdvRouter.post('/register/close', requirePermission('cash_register.manage'), async (c) => {
  const schema = z.object({
    countedCashCents: z.number().int().min(0, 'Valor conferido inválido.'),
    notes: z.string().trim().optional().nullable(),
  });
  const data = parseBody(schema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;

  const open = await db.get<{ id: number; opening_balance_cents: number }>(
    "SELECT id, opening_balance_cents FROM cash_registers WHERE status = 'ABERTO' ORDER BY id DESC LIMIT 1",
  );
  if (!open) {
    throw new HttpError(400, 'Não há nenhum caixa aberto para fechar.');
  }

  const enriched = await enrichCashRegisterSummary(db, open.id, open.opening_balance_cents);
  const expectedCashCents = enriched.expectedCashCents;
  const differenceCents = data.countedCashCents - expectedCashCents;
  const now = new Date().toISOString();
  const ip = getClientIp(c);

  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE cash_registers
       SET closed_by = ?, expected_cash_cents = ?, counted_cash_cents = ?, difference_cents = ?,
           status = 'FECHADO', notes = COALESCE(?, notes), closed_at = ?
       WHERE id = ?`,
      user.id,
      expectedCashCents,
      data.countedCashCents,
      differenceCents,
      data.notes ?? null,
      now,
      open.id,
    );

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'CASH_REGISTER_CLOSED',
      module: 'PDV',
      entityType: 'cash_register',
      entityId: open.id,
      details: { expectedCashCents, countedCashCents: data.countedCashCents, differenceCents },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true, expectedCashCents, differenceCents });
});

// ---- SALES ----
pdvRouter.get('/sales', requirePermission('pdv.operate'), async (c) => {
  const db = c.get('db');
  const status = c.req.query('status') ?? 'ALL';
  const startDate = (c.req.query('startDate') ?? '').trim();
  const endDate = (c.req.query('endDate') ?? '').trim();
  const search = (c.req.query('search') ?? '').trim();
  const customerId = c.req.query('customerId') ? Number(c.req.query('customerId')) : null;
  const limit = Math.min(200, Math.max(20, Number(c.req.query('limit')) || 80));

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
    conditions.push("(s.sale_number LIKE ? OR COALESCE(c.name, '') LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await db.all<Record<string, unknown>>(
    `SELECT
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
    LIMIT ?`,
    ...params,
    limit,
  );

  return c.json({
    sales: rows.map((r) => ({ ...r, isDemo: r.isDemo === 1 })),
  });
});

pdvRouter.get('/sales/:id', requirePermission('pdv.operate'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const sale = await db.get<Record<string, unknown>>(
    `SELECT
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
    WHERE s.id = ?`,
    id,
  );

  if (!sale) throw new HttpError(404, 'Venda não encontrada.');

  const items = await db.all(
    `SELECT id, sale_id as saleId, product_id as productId, product_name as productName, unit,
      qty, unit_price_cents as unitPriceCents, unit_cost_cents as unitCostCents,
      discount_cents as discountCents, total_cents as totalCents
     FROM sale_items WHERE sale_id = ?`,
    id,
  );

  const payments = await db.all(
    `SELECT id, sale_id as saleId, method_id as methodId, method_name as methodName,
      amount_cents as amountCents, received_cents as receivedCents, change_cents as changeCents
     FROM sale_payments WHERE sale_id = ?`,
    id,
  );

  return c.json({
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

pdvRouter.post('/sales', requirePermission('pdv.operate'), async (c) => {
  const data = parseBody(createSaleSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const ip = getClientIp(c);

  if (data.idempotencyKey) {
    const existing = await db.get<{ id: number; saleNumber: string; totalCents: number }>(
      'SELECT id, sale_number as saleNumber, total_cents as totalCents FROM sales WHERE idempotency_key = ?',
      data.idempotencyKey,
    );
    if (existing) {
      return c.json({ id: existing.id, saleNumber: existing.saleNumber, totalCents: existing.totalCents, duplicate: true });
    }
  }

  const paymentMethods = await getSettingJson<PaymentMethodConfig[]>(db, 'payment_methods', []);
  const methodMap = new Map(paymentMethods.filter((m) => m.enabled).map((m) => [m.id, m]));
  const loyaltyConfig = await getSettingJson<LoyaltyConfig>(db, 'loyalty_config', {
    pointsPerReal: 1,
    pointValueCents: 5,
    minRedeemPoints: 100,
    minPurchaseCents: 2000,
    expirationDays: 365,
    birthdayBonusPoints: 150,
  });

  const today = todayISODateSP();
  const now = new Date().toISOString();

  const saleResult = await db.transaction(async (tx) => {
    if (data.idempotencyKey) {
      const existing = await tx.get<{ id: number; saleNumber: string; totalCents: number }>(
        'SELECT id, sale_number as saleNumber, total_cents as totalCents FROM sales WHERE idempotency_key = ?',
        data.idempotencyKey,
      );
      if (existing) {
        return { id: existing.id, saleNumber: existing.saleNumber, totalCents: existing.totalCents, duplicate: true };
      }
    }

    const openRegister = await tx.get<{ id: number }>(
      "SELECT id FROM cash_registers WHERE status = 'ABERTO' ORDER BY id DESC LIMIT 1",
    );

    let customer: { id: number; name: string; loyalty_points: number; birth_date: string | null } | undefined;
    if (data.customerId) {
      customer = await tx.get<{ id: number; name: string; loyalty_points: number; birth_date: string | null }>(
        'SELECT id, name, loyalty_points, birth_date FROM customers WHERE id = ? AND active = 1 AND anonymized = 0',
        data.customerId,
      );
      if (!customer) throw new HttpError(404, 'Cliente selecionado não encontrado ou inativo.');
    }

    let subtotalCents = 0;
    let itemDiscountCents = 0;
    const preparedItems: Array<{
      productId: number;
      qty: number;
      unitPriceCents: number;
      discountCents: number;
      lineTotalCents: number;
    }> = [];

    const requestedByProduct = new Map<number, number>();
    for (const item of data.items) {
      const qty = roundQty(item.qty);
      requestedByProduct.set(item.productId, roundQty((requestedByProduct.get(item.productId) ?? 0) + qty));
    }

    const productPriceMap = new Map<number, number>();
    for (const [productId, totalReqQty] of requestedByProduct.entries()) {
      const prod = await tx.get<{
        id: number;
        name: string;
        unit: string;
        sale_price_cents: number;
        stock_qty: number;
        active: number;
      }>('SELECT id, name, unit, sale_price_cents, stock_qty, active FROM products WHERE id = ?', productId);
      if (!prod) throw new HttpError(404, 'Um dos produtos selecionados não existe.');
      if (prod.active !== 1) throw new HttpError(400, `O produto "${prod.name}" está inativo e não pode ser vendido.`);
      if (roundQty(prod.stock_qty) < totalReqQty) {
        throw new HttpError(
          400,
          `Estoque insuficiente para "${prod.name}". Disponível: ${prod.stock_qty} ${prod.unit}.`,
        );
      }
      productPriceMap.set(productId, prod.sale_price_cents);
    }

    for (const item of data.items) {
      const salePrice = productPriceMap.get(item.productId)!;
      const qty = roundQty(item.qty);
      const grossLine = Math.round(salePrice * qty);
      const disc = Math.min(grossLine, item.discountCents);
      const lineTotal = Math.max(0, grossLine - disc);
      subtotalCents += grossLine;
      itemDiscountCents += disc;
      preparedItems.push({
        productId: item.productId,
        qty,
        unitPriceCents: salePrice,
        discountCents: disc,
        lineTotalCents: lineTotal,
      });
    }

    const netAfterItemDisc = Math.max(0, subtotalCents - itemDiscountCents);
    const saleDiscountCents = Math.min(netAfterItemDisc, data.saleDiscountCents);
    let runningTotal = Math.max(0, netAfterItemDisc - saleDiscountCents);

    let couponId: number | null = null;
    let couponDiscountCents = 0;
    if (data.couponCode) {
      const coupon = await tx.get<{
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
      }>('SELECT * FROM coupons WHERE code = ? AND active = 1', data.couponCode.trim());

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
        couponDiscountCents = Math.min(runningTotal, Math.round((runningTotal * coupon.discount_value) / 10000));
      } else {
        couponDiscountCents = Math.min(runningTotal, coupon.discount_value);
      }
      runningTotal = Math.max(0, runningTotal - couponDiscountCents);
    }

    let loyaltyPointsRedeemed = 0;
    let loyaltyDiscountCents = 0;
    if (data.loyaltyPointsToRedeem > 0) {
      if (!customer) {
        throw new HttpError(400, 'Identifique um cliente para resgatar pontos de fidelidade.');
      }
      if (data.loyaltyPointsToRedeem < loyaltyConfig.minRedeemPoints) {
        throw new HttpError(400, `Resgate mínimo de ${loyaltyConfig.minRedeemPoints} pontos.`);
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

    const countRow = (await tx.get<{ maxId: number }>('SELECT COALESCE(MAX(id), 0) as maxId FROM sales')) ?? {
      maxId: 0,
    };
    const saleNumber = `VND-${today.slice(0, 4)}-${String(countRow.maxId + 1).padStart(5, '0')}`;
    const paymentSummary =
      normalizedPayments.length === 1
        ? normalizedPayments[0].cfg.name
        : normalizedPayments.map((p) => p.cfg.name).join(' + ');

    const loyaltyPointsEarned =
      customer && totalCents >= loyaltyConfig.minPurchaseCents
        ? Math.floor((totalCents / 100) * loyaltyConfig.pointsPerReal)
        : 0;

    const saleInsert = await tx.run(
      `INSERT INTO sales (
        sale_number, customer_id, user_id, cash_register_id,
        subtotal_cents, item_discount_cents, sale_discount_cents,
        coupon_id, coupon_discount_cents, loyalty_points_redeemed,
        loyalty_discount_cents, loyalty_points_earned, total_cents, total_cost_cents,
        payment_method, status, idempotency_key, notes, is_demo, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'CONCLUIDA', ?, ?, 0, ?)`,
      saleNumber,
      customer?.id ?? null,
      user.id,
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
    const saleId = saleInsert.lastInsertRowid;

    let totalCostCents = 0;
    for (const pi of preparedItems) {
      const deducted = await deductStockFEFO(tx, {
        productId: pi.productId,
        qtyToDeduct: pi.qty,
        reason: `Venda PDV ${saleNumber}`,
        referenceType: 'sale',
        referenceId: saleId,
        userId: user.id,
      });
      totalCostCents += Math.round(deducted.unitCostCents * pi.qty);
      await tx.run(
        `INSERT INTO sale_items (
          sale_id, product_id, product_name, unit, qty, unit_price_cents, unit_cost_cents,
          discount_cents, total_cents, batch_allocations_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

    await tx.run('UPDATE sales SET total_cost_cents = ? WHERE id = ?', totalCostCents, saleId);

    const vendasCat = await tx.get<{ id: number }>(
      "SELECT id FROM financial_categories WHERE name = 'Vendas PDV' LIMIT 1",
    );
    const fallbackRevCat = (await tx.get<{ id: number }>(
      "SELECT id FROM financial_categories WHERE type = 'RECEITA' LIMIT 1",
    ))!;
    const revCatId = vendasCat?.id ?? fallbackRevCat.id;

    for (const p of normalizedPayments) {
      await tx.run(
        `INSERT INTO sale_payments (sale_id, method_id, method_name, amount_cents, received_cents, change_cents)
         VALUES (?, ?, ?, ?, ?, ?)`,
        saleId,
        p.cfg.id,
        p.cfg.name,
        p.amountCents,
        p.receivedCents,
        p.changeCents,
      );

      if (p.amountCents > 0) {
        const isDeferred = p.cfg.type === 'PRAZO';
        const dueDate = isDeferred ? addDaysISODate(today, p.cfg.settlementDays || 15) : today;
        await tx.run(
          `INSERT INTO financial_entries (
            entry_type, title, description, category_id, customer_id, sale_id, cash_register_id,
            amount_cents, due_date, paid_at, payment_method, status, user_id, is_demo, created_at, updated_at
          ) VALUES ('RECEBER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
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
          user.id,
          now,
          now,
        );
      }
    }

    if (couponId) {
      await tx.run('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?', couponId);
    }

    if (customer) {
      let balance = customer.loyalty_points;
      if (loyaltyPointsRedeemed > 0) {
        balance = Math.max(0, balance - loyaltyPointsRedeemed);
        await tx.run(
          `INSERT INTO loyalty_transactions (customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at)
           VALUES (?, ?, 'RESGATE', ?, ?, ?, ?, 0, ?)`,
          customer.id,
          saleId,
          -loyaltyPointsRedeemed,
          balance,
          `Resgate na venda ${saleNumber}`,
          user.id,
          now,
        );
      }
      if (loyaltyPointsEarned > 0) {
        balance += loyaltyPointsEarned;
        await tx.run(
          `INSERT INTO loyalty_transactions (customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at)
           VALUES (?, ?, 'GANHO', ?, ?, ?, ?, 0, ?)`,
          customer.id,
          saleId,
          loyaltyPointsEarned,
          balance,
          `Acúmulo na venda ${saleNumber}`,
          user.id,
          now,
        );
      }
      await tx.run('UPDATE customers SET loyalty_points = ?, updated_at = ? WHERE id = ?', balance, now, customer.id);
    }

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'SALE_COMPLETED',
      module: 'PDV',
      entityType: 'sale',
      entityId: saleId,
      details: { saleNumber, totalCents, paymentMethod: paymentSummary, itemsCount: preparedItems.length },
      ipAddress: ip,
    });

    return { id: saleId, saleNumber, totalCents, duplicate: false };
  });

  return c.json(saleResult, saleResult.duplicate ? 200 : 201);
});

const cancelSaleSchema = z.object({
  reason: z.string().trim().min(5, 'Informe o motivo do cancelamento (mínimo 5 caracteres).'),
  authorizerEmail: z.string().trim().email().optional(),
  authorizerPassword: z.string().optional(),
});

pdvRouter.post('/sales/:id/cancel', requirePermission('pdv.operate'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const data = parseBody(cancelSaleSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const ip = getClientIp(c);

  let authorizerId = user.id;
  let authorizerName = user.name;

  if (!user.permissions.includes('pdv.cancel')) {
    if (!data.authorizerEmail || !data.authorizerPassword) {
      throw new HttpError(
        403,
        'Seu perfil exige autorização de Gerente ou Administrador para cancelar uma venda.',
      );
    }
    const authEmail = data.authorizerEmail.trim().toLowerCase();
    const cancelRateKey = `cancel:${ip}:${authEmail}`;
    await checkRateLimit(db, cancelRateKey);

    const authUser = await db.get<{
      id: number;
      name: string;
      password_hash: string;
      role: UserRole;
      active: number;
    }>('SELECT id, name, password_hash, role, active FROM users WHERE email = ?', authEmail);
    if (
      !authUser ||
      authUser.active !== 1 ||
      !(await verifyPassword(data.authorizerPassword, authUser.password_hash))
    ) {
      await recordFailedAttempt(db, cancelRateKey);
      throw new HttpError(403, 'Credenciais do autorizador inválidas.');
    }
    await clearRateLimit(db, cancelRateKey);
    const authPerms = await getUserPermissions(db, authUser.role);
    if (!authPerms.includes('pdv.cancel')) {
      throw new HttpError(403, 'O usuário autorizador informado não possui permissão de cancelamento.');
    }
    authorizerId = authUser.id;
    authorizerName = authUser.name;
  }

  const now = new Date().toISOString();

  await db.transaction(async (tx) => {
    const sale = await tx.get<{
      id: number;
      sale_number: string;
      customer_id: number | null;
      coupon_id: number | null;
      loyalty_points_redeemed: number;
      loyalty_points_earned: number;
      status: string;
      is_demo: number;
    }>(
      `SELECT id, sale_number, customer_id, coupon_id, loyalty_points_redeemed, loyalty_points_earned, status, is_demo
       FROM sales WHERE id = ?`,
      id,
    );

    if (!sale) throw new HttpError(404, 'Venda não encontrada.');
    if (sale.status === 'CANCELADA') {
      throw new HttpError(400, 'Esta venda já foi cancelada anteriormente.');
    }

    const items = await tx.all<{
      product_id: number;
      qty: number;
      unit_cost_cents: number;
      batch_allocations_json: string | null;
    }>('SELECT product_id, qty, unit_cost_cents, batch_allocations_json FROM sale_items WHERE sale_id = ?', sale.id);

    for (const item of items) {
      const allocs: BatchAllocation[] = item.batch_allocations_json
        ? (JSON.parse(item.batch_allocations_json) as BatchAllocation[])
        : [];
      await restoreStockFromAllocations(tx, {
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

    await tx.run(
      `UPDATE sales
       SET status = 'CANCELADA', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?
       WHERE id = ?`,
      now,
      authorizerId,
      data.reason,
      sale.id,
    );

    await tx.run(
      "UPDATE financial_entries SET status = 'CANCELADO', updated_at = ? WHERE sale_id = ?",
      now,
      sale.id,
    );

    if (sale.coupon_id) {
      await tx.run('UPDATE coupons SET used_count = MAX(0, used_count - 1) WHERE id = ?', sale.coupon_id);
    }

    if (sale.customer_id && (sale.loyalty_points_earned > 0 || sale.loyalty_points_redeemed > 0)) {
      const cust = await tx.get<{ loyalty_points: number }>(
        'SELECT loyalty_points FROM customers WHERE id = ?',
        sale.customer_id,
      );
      if (cust) {
        const netAdjust = sale.loyalty_points_redeemed - sale.loyalty_points_earned;
        const nextBalance = Math.max(0, cust.loyalty_points + netAdjust);
        await tx.run('UPDATE customers SET loyalty_points = ?, updated_at = ? WHERE id = ?', nextBalance, now, sale.customer_id);
        if (netAdjust !== 0) {
          await tx.run(
            `INSERT INTO loyalty_transactions (customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at)
             VALUES (?, ?, 'ESTORNO', ?, ?, ?, ?, 0, ?)`,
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

    await logAudit(tx, {
      userId: authorizerId,
      userName: authorizerName,
      action: 'SALE_CANCELLED',
      module: 'PDV',
      entityType: 'sale',
      entityId: sale.id,
      details: {
        saleNumber: sale.sale_number,
        reason: data.reason,
        requestedBy: user.name,
      },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

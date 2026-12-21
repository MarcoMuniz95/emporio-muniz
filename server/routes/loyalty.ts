import { Router } from 'express';
import { z } from 'zod';
import { todayISODateSP } from '../../shared/formatters.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const loyaltyRouter = Router();
loyaltyRouter.use(requireAuth);

const couponSchema = z.object({
  code: z.string().trim().min(3, 'Informe o código do cupom.').max(32),
  description: z.string().trim().min(3, 'Informe a descrição do cupom.'),
  discountType: z.enum(['PERCENTUAL', 'FIXO']),
  discountValue: z.number().int().positive('Informe o valor do desconto.'),
  minPurchaseCents: z.number().int().min(0).default(0),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  maxUses: z.number().int().positive().optional().nullable(),
  targetSegment: z.enum(['TODOS', 'RECORRENTES', 'ANIVERSARIANTES', 'NOVOS']).default('TODOS'),
  active: z.boolean().optional().default(true),
});

const promotionSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da promoção.'),
  description: z.string().trim().min(2),
  discountType: z.enum(['PERCENTUAL', 'FIXO']),
  discountValue: z.number().int().positive(),
  categoryId: z.number().int().positive().optional().nullable(),
  productId: z.number().int().positive().optional().nullable(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  active: z.boolean().optional().default(true),
});

loyaltyRouter.get('/overview', requirePermission('loyalty.view'), (_req, res) => {
  const db = getDb();
  const today = todayISODateSP();
  const currentMonth = today.slice(5, 7);

  const cfgRow = db
    .prepare("SELECT value_json FROM system_settings WHERE key = 'loyalty_config'")
    .get() as { value_json: string } | undefined;
  const config = cfgRow ? JSON.parse(cfgRow.value_json) : {};

  const coupons = db
    .prepare(`
      SELECT
        id, code, description, discount_type as discountType, discount_value as discountValue,
        min_purchase_cents as minPurchaseCents, valid_from as validFrom, valid_until as validUntil,
        max_uses as maxUses, used_count as usedCount, target_segment as targetSegment,
        active, is_demo as isDemo, created_at as createdAt
      FROM coupons
      ORDER BY id DESC
    `)
    .all() as Array<Record<string, unknown>>;

  const promotions = db
    .prepare(`
      SELECT
        pr.id, pr.name, pr.description, pr.discount_type as discountType, pr.discount_value as discountValue,
        pr.category_id as categoryId, c.name as categoryName,
        pr.product_id as productId, p.name as productName,
        pr.start_date as startDate, pr.end_date as endDate, pr.active, pr.is_demo as isDemo, pr.created_at as createdAt
      FROM promotions pr
      LEFT JOIN categories c ON c.id = pr.category_id
      LEFT JOIN products p ON p.id = pr.product_id
      ORDER BY pr.id DESC
    `)
    .all() as Array<Record<string, unknown>>;

  const topMembers = db
    .prepare(`
      SELECT
        c.id, c.name, c.phone, c.email, c.birth_date as birthDate, c.loyalty_points as loyaltyPoints,
        COUNT(s.id) as purchaseCount, COALESCE(SUM(s.total_cents), 0) as totalSpentCents
      FROM customers c
      LEFT JOIN sales s ON s.customer_id = c.id AND s.status = 'CONCLUIDA'
      WHERE c.active = 1 AND c.anonymized = 0
      GROUP BY c.id
      ORDER BY c.loyalty_points DESC
      LIMIT 25
    `)
    .all();

  const birthdayCampaignTargets = db
    .prepare(`
      SELECT id, name, phone, email, birth_date as birthDate, loyalty_points as loyaltyPoints
      FROM customers
      WHERE active = 1 AND anonymized = 0 AND birth_date IS NOT NULL AND substr(birth_date, 6, 2) = ?
      ORDER BY substr(birth_date, 9, 2) ASC
    `)
    .all(currentMonth);

  const recentTransactions = db
    .prepare(`
      SELECT
        lt.id, lt.customer_id as customerId, c.name as customerName,
        lt.type, lt.points_delta as pointsDelta, lt.balance_after as balanceAfter,
        lt.description, lt.created_at as createdAt
      FROM loyalty_transactions lt
      JOIN customers c ON c.id = lt.customer_id
      ORDER BY lt.id DESC
      LIMIT 50
    `)
    .all();

  res.json({
    config,
    coupons: coupons.map((c) => ({ ...c, active: c.active === 1, isDemo: c.isDemo === 1 })),
    promotions: promotions.map((p) => ({ ...p, active: p.active === 1, isDemo: p.isDemo === 1 })),
    topMembers,
    birthdayCampaignTargets,
    recentTransactions,
  });
});

loyaltyRouter.post('/coupons', requirePermission('loyalty.manage'), (req, res) => {
  const data = parseBody(couponSchema, req.body);
  const db = getDb();
  const code = data.code.toUpperCase();
  const dup = db.prepare('SELECT id FROM coupons WHERE code = ?').get(code);
  if (dup) throw new HttpError(409, 'Já existe um cupom com este código.');

  if (data.validUntil < data.validFrom) {
    throw new HttpError(400, 'A data final não pode ser anterior à data inicial.');
  }

  const now = new Date().toISOString();
  const id = withTransaction((tx) => {
    const resIns = tx
      .prepare(`
        INSERT INTO coupons (
          code, description, discount_type, discount_value, min_purchase_cents,
          valid_from, valid_until, max_uses, used_count, target_segment, active, is_demo, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?)
      `)
      .run(
        code,
        data.description,
        data.discountType,
        data.discountValue,
        data.minPurchaseCents,
        data.validFrom,
        data.validUntil,
        data.maxUses ?? null,
        data.targetSegment,
        data.active ? 1 : 0,
        now,
      );
    const couponId = Number(resIns.lastInsertRowid);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'COUPON_CREATED',
      module: 'FIDELIDADE',
      entityType: 'coupon',
      entityId: couponId,
      details: { code },
      ipAddress: getClientIp(req),
    });
    return couponId;
  });

  res.status(201).json({ id });
});

loyaltyRouter.patch('/coupons/:id/toggle', requirePermission('loyalty.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const coupon = db.prepare('SELECT id, active FROM coupons WHERE id = ?').get(id) as
    | { id: number; active: number }
    | undefined;
  if (!coupon) throw new HttpError(404, 'Cupom não encontrado.');
  db.prepare('UPDATE coupons SET active = ? WHERE id = ?').run(coupon.active === 1 ? 0 : 1, id);
  res.json({ ok: true, active: coupon.active !== 1 });
});

loyaltyRouter.post('/coupons/validate', requirePermission('pdv.operate'), (req, res) => {
  const schema = z.object({
    code: z.string().trim().min(1),
    subtotalCents: z.number().int().min(0),
    customerId: z.number().int().positive().optional().nullable(),
  });
  const data = parseBody(schema, req.body);
  const db = getDb();
  const today = todayISODateSP();

  const coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').get(data.code.toUpperCase()) as
    | {
        id: number;
        code: string;
        description: string;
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

  if (!coupon) throw new HttpError(404, 'Cupom não encontrado ou inativo.');
  if (today < coupon.valid_from || today > coupon.valid_until) {
    throw new HttpError(400, 'Cupom fora do prazo de validade.');
  }
  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) {
    throw new HttpError(400, 'Limite de usos deste cupom esgotado.');
  }
  if (data.subtotalCents < coupon.min_purchase_cents) {
    throw new HttpError(400, 'Subtotal não atinge o valor mínimo deste cupom.');
  }
  if (coupon.target_segment === 'ANIVERSARIANTES') {
    if (!data.customerId) {
      throw new HttpError(400, 'Identifique o cliente aniversariante para validar este cupom.');
    }
    const cust = db.prepare('SELECT birth_date FROM customers WHERE id = ?').get(data.customerId) as
      | { birth_date: string | null }
      | undefined;
    if (!cust?.birth_date || cust.birth_date.slice(5, 7) !== today.slice(5, 7)) {
      throw new HttpError(400, 'Cupom restrito aos aniversariantes do mês.');
    }
  }

  const discountCents =
    coupon.discount_type === 'PERCENTUAL'
      ? Math.min(data.subtotalCents, Math.round((data.subtotalCents * coupon.discount_value) / 10000))
      : Math.min(data.subtotalCents, coupon.discount_value);

  res.json({
    valid: true,
    coupon: {
      id: coupon.id,
      code: coupon.code,
      description: coupon.description,
      discountType: coupon.discount_type,
      discountValue: coupon.discount_value,
      discountCents,
    },
  });
});

loyaltyRouter.post('/promotions', requirePermission('loyalty.manage'), (req, res) => {
  const data = parseBody(promotionSchema, req.body);
  if (data.endDate < data.startDate) {
    throw new HttpError(400, 'Data final não pode ser anterior à data inicial.');
  }

  const now = new Date().toISOString();
  const id = withTransaction((tx) => {
    const resIns = tx
      .prepare(`
        INSERT INTO promotions (
          name, description, discount_type, discount_value, category_id, product_id,
          start_date, end_date, active, is_demo, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `)
      .run(
        data.name,
        data.description,
        data.discountType,
        data.discountValue,
        data.categoryId ?? null,
        data.productId ?? null,
        data.startDate,
        data.endDate,
        data.active ? 1 : 0,
        now,
      );
    return Number(resIns.lastInsertRowid);
  });

  res.status(201).json({ id });
});

loyaltyRouter.patch('/promotions/:id/toggle', requirePermission('loyalty.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const promo = db.prepare('SELECT id, active FROM promotions WHERE id = ?').get(id) as
    | { id: number; active: number }
    | undefined;
  if (!promo) throw new HttpError(404, 'Promoção não encontrada.');
  db.prepare('UPDATE promotions SET active = ? WHERE id = ?').run(promo.active === 1 ? 0 : 1, id);
  res.json({ ok: true, active: promo.active !== 1 });
});

loyaltyRouter.post('/points/adjust', requirePermission('loyalty.manage'), (req, res) => {
  const schema = z.object({
    customerId: z.number().int().positive(),
    pointsDelta: z.number().int().refine((v) => v !== 0, 'Informe uma pontuação diferente de zero.'),
    type: z.enum(['BONUS', 'AJUSTE', 'RESGATE']).default('BONUS'),
    description: z.string().trim().min(3, 'Informe o motivo do lançamento.'),
  });
  const data = parseBody(schema, req.body);
  const now = new Date().toISOString();

  const nextBalance = withTransaction((tx) => {
    const cust = tx
      .prepare('SELECT id, name, loyalty_points FROM customers WHERE id = ? AND active = 1')
      .get(data.customerId) as { id: number; name: string; loyalty_points: number } | undefined;
    if (!cust) throw new HttpError(404, 'Cliente não encontrado ou inativo.');

    const next = cust.loyalty_points + data.pointsDelta;
    if (next < 0) {
      throw new HttpError(400, `Saldo de pontos insuficiente (atual: ${cust.loyalty_points}).`);
    }

    tx.prepare('UPDATE customers SET loyalty_points = ?, updated_at = ? WHERE id = ?').run(next, now, cust.id);
    tx.prepare(`
      INSERT INTO loyalty_transactions (
        customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, 0, ?)
    `).run(cust.id, data.type, data.pointsDelta, next, data.description, req.user!.id, now);

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'LOYALTY_POINTS_ADJUSTED',
      module: 'FIDELIDADE',
      entityType: 'customer',
      entityId: cust.id,
      details: { pointsDelta: data.pointsDelta, nextBalance: next, description: data.description },
      ipAddress: getClientIp(req),
    });

    return next;
  });

  res.json({ ok: true, balanceAfter: nextBalance });
});

loyaltyRouter.post('/campaigns/birthday-bonus', requirePermission('loyalty.manage'), (req, res) => {
  const db = getDb();
  const today = todayISODateSP();
  const currentMonth = today.slice(5, 7);

  const cfgRow = db
    .prepare("SELECT value_json FROM system_settings WHERE key = 'loyalty_config'")
    .get() as { value_json: string } | undefined;
  const bonusPoints = cfgRow
    ? (JSON.parse(cfgRow.value_json) as { birthdayBonusPoints?: number }).birthdayBonusPoints ?? 150
    : 150;

  if (bonusPoints <= 0) {
    throw new HttpError(400, 'Configure uma pontuação bônus maior que zero nas configurações de fidelidade.');
  }

  const now = new Date().toISOString();
  let rewarded = 0;

  withTransaction((tx) => {
    const targets = tx
      .prepare(`
        SELECT id, name, loyalty_points
        FROM customers
        WHERE active = 1 AND anonymized = 0 AND birth_date IS NOT NULL
          AND substr(birth_date, 6, 2) = ?
      `)
      .all(currentMonth) as Array<{ id: number; name: string; loyalty_points: number }>;

    const descPrefix = `Bônus Aniversariante ${today.slice(0, 7)}`;

    for (const c of targets) {
      const alreadyGiven = tx
        .prepare('SELECT id FROM loyalty_transactions WHERE customer_id = ? AND description = ?')
        .get(c.id, descPrefix);
      if (alreadyGiven) continue;

      const next = c.loyalty_points + bonusPoints;
      tx.prepare('UPDATE customers SET loyalty_points = ?, updated_at = ? WHERE id = ?').run(next, now, c.id);
      tx.prepare(`
        INSERT INTO loyalty_transactions (
          customer_id, sale_id, type, points_delta, balance_after, description, user_id, is_demo, created_at
        ) VALUES (?, NULL, 'BONUS', ?, ?, ?, ?, 0, ?)
      `).run(c.id, bonusPoints, next, descPrefix, req.user!.id, now);
      rewarded++;
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'BIRTHDAY_CAMPAIGN_EXECUTED',
      module: 'FIDELIDADE',
      entityType: 'campaign',
      details: { rewardedCount: rewarded, bonusPoints },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true, rewardedCount: rewarded, bonusPoints });
});

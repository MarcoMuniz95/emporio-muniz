import { Hono } from 'hono';
import { z } from 'zod';
import { diffDaysISODate, digitsOnly, isValidCPF, todayISODateSP } from '../../shared/formatters.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam, readJsonBody } from '../utils/http.js';

export const customersRouter = new Hono<AppEnv>();
customersRouter.use('*', requireAuth);

const customerSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome completo do cliente.'),
  cpf: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine((val) => !val || isValidCPF(val), 'CPF inválido.'),
  phone: z.string().trim().optional().nullable(),
  email: z.string().trim().email('E-mail inválido.').optional().nullable().or(z.literal('')),
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de nascimento inválida.')
    .optional()
    .nullable()
    .or(z.literal('')),
  address: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().nullable(),
  lgpdConsent: z.boolean().optional().default(true),
  active: z.boolean().optional().default(true),
});

function classifySegment(
  purchaseCount: number,
  totalSpentCents: number,
  lastPurchaseAt: string | null,
  inactiveDays: number,
  today: string,
): 'VIP' | 'RECORRENTE' | 'NOVO' | 'INATIVO' | 'SEM_COMPRAS' {
  if (purchaseCount === 0 || !lastPurchaseAt) return 'SEM_COMPRAS';
  const lastDate = lastPurchaseAt.slice(0, 10);
  const daysSince = diffDaysISODate(today, lastDate);
  if (daysSince > inactiveDays) return 'INATIVO';
  if (purchaseCount >= 3 && totalSpentCents >= 30000) return 'VIP';
  if (purchaseCount >= 2) return 'RECORRENTE';
  return 'NOVO';
}

customersRouter.get('/', requirePermission('customers.view'), async (c) => {
  const db = c.get('db');
  const search = (c.req.query('search') ?? '').trim();
  const segmentFilter = c.req.query('segment') ?? 'ALL';
  const birthdaysOnly = c.req.query('birthdays') === 'true';
  const today = todayISODateSP();
  const currentMonth = today.slice(5, 7);

  const alertsRow = await db.get<{ value_json: string }>(
    "SELECT value_json FROM system_settings WHERE key = 'alerts_config'",
  );
  const inactiveDays = alertsRow
    ? (JSON.parse(alertsRow.value_json) as { inactiveCustomerDays?: number }).inactiveCustomerDays ?? 60
    : 60;

  const conditions: string[] = ['c.anonymized = 0'];
  const params: Array<string | number> = [];

  if (search) {
    const cleanDigits = digitsOnly(search);
    conditions.push('(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR c.cpf LIKE ?)');
    const pat = `%${search}%`;
    params.push(pat, pat, pat, cleanDigits ? `%${cleanDigits}%` : pat);
  }
  if (birthdaysOnly) {
    conditions.push('c.birth_date IS NOT NULL AND substr(c.birth_date, 6, 2) = ?');
    params.push(currentMonth);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const rows = await db.all<{
    id: number;
    name: string;
    cpf: string | null;
    phone: string | null;
    email: string | null;
    birthDate: string | null;
    address: string | null;
    notes: string | null;
    loyaltyPoints: number;
    lgpdConsent: number;
    lgpdConsentAt: string | null;
    anonymized: number;
    active: number;
    isDemo: number;
    createdAt: string;
    updatedAt: string;
    purchaseCount: number;
    totalSpentCents: number;
    lastPurchaseAt: string | null;
  }>(
    `SELECT
      c.id, c.name, c.cpf, c.phone, c.email, c.birth_date as birthDate, c.address, c.notes,
      c.loyalty_points as loyaltyPoints, c.lgpd_consent as lgpdConsent, c.lgpd_consent_at as lgpdConsentAt,
      c.anonymized, c.active, c.is_demo as isDemo, c.created_at as createdAt, c.updated_at as updatedAt,
      COUNT(s.id) as purchaseCount,
      COALESCE(SUM(s.total_cents), 0) as totalSpentCents,
      MAX(s.created_at) as lastPurchaseAt
    FROM customers c
    LEFT JOIN sales s ON s.customer_id = c.id AND s.status = 'CONCLUIDA'
    ${where}
    GROUP BY c.id
    ORDER BY c.name ASC`,
    ...params,
  );

  const enriched = rows.map((r) => {
    const purchaseCount = Number(r.purchaseCount ?? 0);
    const totalSpentCents = Number(r.totalSpentCents ?? 0);
    const avgTicketCents = purchaseCount > 0 ? Math.round(totalSpentCents / purchaseCount) : 0;
    const lastPurchaseAt = r.lastPurchaseAt ?? null;
    const segment = classifySegment(purchaseCount, totalSpentCents, lastPurchaseAt, inactiveDays, today);
    return {
      ...r,
      lgpdConsent: r.lgpdConsent === 1,
      anonymized: r.anonymized === 1,
      active: r.active === 1,
      isDemo: r.isDemo === 1,
      purchaseCount,
      totalSpentCents,
      avgTicketCents,
      lastPurchaseAt,
      segment,
    };
  });

  const filtered =
    segmentFilter === 'ALL' ? enriched : enriched.filter((cust) => cust.segment === segmentFilter);

  const summary = {
    total: enriched.length,
    vip: enriched.filter((cust) => cust.segment === 'VIP').length,
    recorrente: enriched.filter((cust) => cust.segment === 'RECORRENTE').length,
    novo: enriched.filter((cust) => cust.segment === 'NOVO').length,
    inativo: enriched.filter((cust) => cust.segment === 'INATIVO').length,
    aniversariantesMes: enriched.filter(
      (cust) => typeof cust.birthDate === 'string' && cust.birthDate.slice(5, 7) === currentMonth,
    ).length,
  };

  return c.json({ customers: filtered, summary, inactiveDays });
});

customersRouter.get('/:id/lgpd-export', requirePermission('customers.lgpd'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const user = c.get('user')!;
  const customer = await db.get('SELECT * FROM customers WHERE id = ?', id);
  if (!customer) throw new HttpError(404, 'Cliente não encontrado.');
  const sales = await db.all(
    'SELECT id, sale_number, total_cents, payment_method, status, created_at FROM sales WHERE customer_id = ?',
    id,
  );
  const loyalty = await db.all('SELECT * FROM loyalty_transactions WHERE customer_id = ?', id);

  const ip = getClientIp(c);
  await db.transaction(async (tx) => {
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'LGPD_DATA_EXPORTED',
      module: 'CRM',
      entityType: 'customer',
      entityId: id,
      ipAddress: ip,
    });
  });

  return c.json({
    exportedAt: new Date().toISOString(),
    basisLegal: 'Art. 18 da Lei nº 13.709/2018 (LGPD) — Acesso e Portabilidade de Dados Pessoais',
    customer,
    sales,
    loyalty,
  });
});

customersRouter.post('/:id/lgpd-anonymize', requirePermission('customers.lgpd'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const user = c.get('user')!;
  const customer = await db.get<{ id: number; anonymized: number }>(
    'SELECT id, anonymized FROM customers WHERE id = ?',
    id,
  );
  if (!customer) throw new HttpError(404, 'Cliente não encontrado.');
  if (customer.anonymized === 1) throw new HttpError(400, 'Este cliente já está anonimizado.');

  const now = new Date().toISOString();
  const ip = getClientIp(c);
  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE customers SET
        name = ?, cpf = NULL, phone = NULL, email = NULL, birth_date = NULL, address = NULL,
        notes = 'Dados pessoais anonimizados mediante solicitação LGPD.',
        lgpd_consent = 0, anonymized = 1, active = 0, updated_at = ?
      WHERE id = ?`,
      `Cliente Anonimizado #${id}`,
      now,
      id,
    );

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'LGPD_CUSTOMER_ANONYMIZED',
      module: 'CRM',
      entityType: 'customer',
      entityId: id,
      details: { reason: 'Solicitação de eliminação/anonimização LGPD mantendo histórico fiscal agregado.' },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

customersRouter.get('/:id', requirePermission('customers.view'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const today = todayISODateSP();

  const cust = await db.get<Record<string, unknown>>(
    `SELECT
      id, name, cpf, phone, email, birth_date as birthDate, address, notes,
      loyalty_points as loyaltyPoints, lgpd_consent as lgpdConsent, lgpd_consent_at as lgpdConsentAt,
      anonymized, active, is_demo as isDemo, created_at as createdAt, updated_at as updatedAt
     FROM customers WHERE id = ?`,
    id,
  );

  if (!cust) throw new HttpError(404, 'Cliente não encontrado.');

  const sales = await db.all<{
    id: number;
    saleNumber: string;
    totalCents: number;
    paymentMethod: string;
    loyaltyPointsEarned: number;
    loyaltyPointsRedeemed: number;
    status: string;
    createdAt: string;
  }>(
    `SELECT
      id, sale_number as saleNumber, total_cents as totalCents, payment_method as paymentMethod,
      loyalty_points_earned as loyaltyPointsEarned, loyalty_points_redeemed as loyaltyPointsRedeemed,
      status, created_at as createdAt
     FROM sales
     WHERE customer_id = ?
     ORDER BY id DESC
     LIMIT 50`,
    id,
  );

  const completedSales = sales.filter((s) => s.status === 'CONCLUIDA');
  const totalSpentCents = completedSales.reduce((acc, s) => acc + s.totalCents, 0);
  const purchaseCount = completedSales.length;
  const avgTicketCents = purchaseCount > 0 ? Math.round(totalSpentCents / purchaseCount) : 0;
  const lastPurchaseAt = completedSales[0]?.createdAt ?? null;

  let avgFrequencyDays: number | null = null;
  if (completedSales.length >= 2) {
    const newest = completedSales[0].createdAt.slice(0, 10);
    const oldest = completedSales[completedSales.length - 1].createdAt.slice(0, 10);
    const span = Math.max(1, diffDaysISODate(newest, oldest));
    avgFrequencyDays = Math.round(span / (completedSales.length - 1));
  }

  const favoriteProducts = await db.all(
    `SELECT si.product_id as productId, si.product_name as productName, SUM(si.qty) as totalQty, SUM(si.total_cents) as totalCents
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     WHERE s.customer_id = ? AND s.status = 'CONCLUIDA'
     GROUP BY si.product_id, si.product_name
     ORDER BY totalQty DESC
     LIMIT 5`,
    id,
  );

  const loyaltyHistory = await db.all(
    `SELECT id, type, points_delta as pointsDelta, balance_after as balanceAfter, description, created_at as createdAt
     FROM loyalty_transactions
     WHERE customer_id = ?
     ORDER BY id DESC
     LIMIT 30`,
    id,
  );

  const alertsRow = await db.get<{ value_json: string }>(
    "SELECT value_json FROM system_settings WHERE key = 'alerts_config'",
  );
  const inactiveDays = alertsRow
    ? (JSON.parse(alertsRow.value_json) as { inactiveCustomerDays?: number }).inactiveCustomerDays ?? 60
    : 60;

  return c.json({
    customer: {
      ...cust,
      lgpdConsent: cust.lgpdConsent === 1,
      anonymized: cust.anonymized === 1,
      active: cust.active === 1,
      isDemo: cust.isDemo === 1,
      purchaseCount,
      totalSpentCents,
      avgTicketCents,
      lastPurchaseAt,
      avgFrequencyDays,
      segment: classifySegment(purchaseCount, totalSpentCents, lastPurchaseAt, inactiveDays, today),
      favoriteProducts,
    },
    sales,
    loyaltyHistory,
  });
});

customersRouter.post('/', requirePermission('customers.manage'), async (c) => {
  const data = parseBody(customerSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const cleanCpf = data.cpf ? digitsOnly(data.cpf) : null;
  if (cleanCpf) {
    const dup = await db.get('SELECT id FROM customers WHERE cpf = ?', cleanCpf);
    if (dup) throw new HttpError(409, 'Já existe um cliente cadastrado com este CPF.');
  }

  const now = new Date().toISOString();
  const ip = getClientIp(c);
  const id = await db.transaction(async (tx) => {
    const resIns = await tx.run(
      `INSERT INTO customers (
        name, cpf, phone, email, birth_date, address, notes, loyalty_points,
        lgpd_consent, lgpd_consent_at, anonymized, active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, 0, ?, ?)`,
      data.name,
      cleanCpf,
      data.phone || null,
      data.email || null,
      data.birthDate || null,
      data.address || null,
      data.notes || null,
      data.lgpdConsent ? 1 : 0,
      data.lgpdConsent ? now : null,
      data.active ? 1 : 0,
      now,
      now,
    );
    const custId = resIns.lastInsertRowid;
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'CUSTOMER_CREATED',
      module: 'CRM',
      entityType: 'customer',
      entityId: custId,
      details: { name: data.name, lgpdConsent: data.lgpdConsent },
      ipAddress: ip,
    });
    return custId;
  });

  return c.json({ id }, 201);
});

customersRouter.put('/:id', requirePermission('customers.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const data = parseBody(customerSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const current = await db.get<{ id: number; anonymized: number; lgpd_consent: number; lgpd_consent_at: string | null }>(
    'SELECT id, anonymized, lgpd_consent, lgpd_consent_at FROM customers WHERE id = ?',
    id,
  );
  if (!current) throw new HttpError(404, 'Cliente não encontrado.');
  if (current.anonymized === 1) {
    throw new HttpError(400, 'Este cliente foi anonimizado conforme LGPD e não pode ser alterado.');
  }

  const cleanCpf = data.cpf ? digitsOnly(data.cpf) : null;
  if (cleanCpf) {
    const dup = await db.get('SELECT id FROM customers WHERE cpf = ? AND id != ?', cleanCpf, id);
    if (dup) throw new HttpError(409, 'Outro cliente já utiliza este CPF.');
  }

  const now = new Date().toISOString();
  const consentAt = data.lgpdConsent ? current.lgpd_consent_at || now : null;
  const ip = getClientIp(c);

  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE customers SET
        name = ?, cpf = ?, phone = ?, email = ?, birth_date = ?, address = ?, notes = ?,
        lgpd_consent = ?, lgpd_consent_at = ?, active = ?, updated_at = ?
      WHERE id = ?`,
      data.name,
      cleanCpf,
      data.phone || null,
      data.email || null,
      data.birthDate || null,
      data.address || null,
      data.notes || null,
      data.lgpdConsent ? 1 : 0,
      consentAt,
      data.active ? 1 : 0,
      now,
      id,
    );
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'CUSTOMER_UPDATED',
      module: 'CRM',
      entityType: 'customer',
      entityId: id,
      details: { name: data.name },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

import { Router } from 'express';
import { z } from 'zod';
import { addDaysISODate, todayISODateSP } from '../../shared/formatters.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const financialRouter = Router();
financialRouter.use(requireAuth);

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da categoria financeira.'),
  type: z.enum(['RECEITA', 'DESPESA']),
  color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).default('#71865A'),
  active: z.boolean().optional().default(true),
});

const entrySchema = z.object({
  entryType: z.enum(['PAGAR', 'RECEBER']),
  title: z.string().trim().min(2, 'Informe a descrição/título do lançamento.'),
  description: z.string().trim().optional().nullable(),
  categoryId: z.number().int().positive('Selecione a categoria financeira.'),
  supplierId: z.number().int().positive().optional().nullable(),
  customerId: z.number().int().positive().optional().nullable(),
  amountCents: z.number().int().positive('O valor deve ser maior que zero.'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data de vencimento inválida.'),
  paymentMethod: z.string().trim().optional().nullable(),
  alreadySettled: z.boolean().optional().default(false),
});

financialRouter.get('/categories', requirePermission('financial.view'), (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, name, type, color, active FROM financial_categories ORDER BY type, name')
    .all() as Array<Record<string, unknown>>;
  res.json({
    categories: rows.map((r) => ({ ...r, active: r.active === 1 })),
  });
});

financialRouter.post('/categories', requirePermission('financial.manage'), (req, res) => {
  const data = parseBody(categorySchema, req.body);
  const db = getDb();
  const dup = db.prepare('SELECT id FROM financial_categories WHERE name = ?').get(data.name);
  if (dup) throw new HttpError(409, 'Categoria financeira já existe.');

  const id = withTransaction((tx) => {
    const resIns = tx
      .prepare('INSERT INTO financial_categories (name, type, color, active) VALUES (?, ?, ?, ?)')
      .run(data.name, data.type, data.color, data.active ? 1 : 0);
    return Number(resIns.lastInsertRowid);
  });

  res.status(201).json({ id });
});

financialRouter.get('/entries', requirePermission('financial.view'), (req, res) => {
  const db = getDb();
  const entryType = typeof req.query.entryType === 'string' ? req.query.entryType : 'ALL';
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const startDate = typeof req.query.startDate === 'string' ? req.query.startDate.trim() : '';
  const endDate = typeof req.query.endDate === 'string' ? req.query.endDate.trim() : '';
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const today = todayISODateSP();

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (entryType !== 'ALL') {
    conditions.push('fe.entry_type = ?');
    params.push(entryType);
  }
  if (status === 'VENCIDO') {
    conditions.push("fe.status = 'PENDENTE' AND fe.due_date < ?");
    params.push(today);
  } else if (status !== 'ALL') {
    conditions.push('fe.status = ?');
    params.push(status);
  }
  if (startDate) {
    conditions.push('fe.due_date >= ?');
    params.push(startDate);
  }
  if (endDate) {
    conditions.push('fe.due_date <= ?');
    params.push(endDate);
  }
  if (search) {
    conditions.push("(fe.title LIKE ? OR COALESCE(fe.description, '') LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT
        fe.id, fe.entry_type as entryType, fe.title, fe.description,
        fe.category_id as categoryId, fc.name as categoryName,
        fe.supplier_id as supplierId, s.name as supplierName,
        fe.customer_id as customerId, c.name as customerName,
        fe.sale_id as saleId, fe.purchase_order_id as purchaseOrderId,
        fe.amount_cents as amountCents, fe.due_date as dueDate, fe.paid_at as paidAt,
        fe.payment_method as paymentMethod, fe.status,
        fe.user_id as userId, u.name as userName, fe.is_demo as isDemo, fe.created_at as createdAt
      FROM financial_entries fe
      JOIN financial_categories fc ON fc.id = fe.category_id
      LEFT JOIN suppliers s ON s.id = fe.supplier_id
      LEFT JOIN customers c ON c.id = fe.customer_id
      JOIN users u ON u.id = fe.user_id
      ${where}
      ORDER BY fe.due_date DESC, fe.id DESC
      LIMIT 300
    `)
    .all(...params) as Array<Record<string, unknown>>;

  res.json({
    entries: rows.map((r) => ({
      ...r,
      isDemo: r.isDemo === 1,
      isOverdue: r.status === 'PENDENTE' && String(r.dueDate) < today,
    })),
  });
});

financialRouter.post('/entries', requirePermission('financial.manage'), (req, res) => {
  const data = parseBody(entrySchema, req.body);
  const now = new Date().toISOString();
  const status = data.alreadySettled
    ? data.entryType === 'PAGAR'
      ? 'PAGO'
      : 'RECEBIDO'
    : 'PENDENTE';

  const id = withTransaction((tx) => {
    const resIns = tx
      .prepare(`
        INSERT INTO financial_entries (
          entry_type, title, description, category_id, supplier_id, customer_id,
          amount_cents, due_date, paid_at, payment_method, status, user_id, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `)
      .run(
        data.entryType,
        data.title,
        data.description || null,
        data.categoryId,
        data.supplierId ?? null,
        data.customerId ?? null,
        data.amountCents,
        data.dueDate,
        data.alreadySettled ? now : null,
        data.paymentMethod || null,
        status,
        req.user!.id,
        now,
        now,
      );
    const entryId = Number(resIns.lastInsertRowid);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'FINANCIAL_ENTRY_CREATED',
      module: 'FINANCEIRO',
      entityType: 'financial_entry',
      entityId: entryId,
      details: { entryType: data.entryType, title: data.title, amountCents: data.amountCents, status },
      ipAddress: getClientIp(req),
    });
    return entryId;
  });

  res.status(201).json({ id });
});

financialRouter.post('/entries/:id/settle', requirePermission('financial.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const schema = z.object({
    paymentMethod: z.string().trim().optional().nullable(),
    paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  });
  const data = parseBody(schema, req.body ?? {});
  const db = getDb();

  const entry = db.prepare('SELECT id, entry_type, title, amount_cents, status FROM financial_entries WHERE id = ?').get(id) as
    | { id: number; entry_type: 'PAGAR' | 'RECEBER'; title: string; amount_cents: number; status: string }
    | undefined;
  if (!entry) throw new HttpError(404, 'Lançamento financeiro não encontrado.');
  if (entry.status !== 'PENDENTE') {
    throw new HttpError(400, 'Este lançamento já foi liquidado ou cancelado.');
  }

  const nextStatus = entry.entry_type === 'PAGAR' ? 'PAGO' : 'RECEBIDO';
  const now = new Date().toISOString();
  const paidAt = data.paidDate ? `${data.paidDate}T12:00:00.000Z` : now;

  withTransaction((tx) => {
    tx.prepare(`
      UPDATE financial_entries
      SET status = ?, paid_at = ?, payment_method = COALESCE(?, payment_method), updated_at = ?
      WHERE id = ?
    `).run(nextStatus, paidAt, data.paymentMethod || null, now, id);

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'FINANCIAL_ENTRY_SETTLED',
      module: 'FINANCEIRO',
      entityType: 'financial_entry',
      entityId: id,
      details: { title: entry.title, status: nextStatus, amountCents: entry.amount_cents },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

financialRouter.post('/entries/:id/cancel', requirePermission('financial.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const entry = db.prepare('SELECT id, sale_id, title, status FROM financial_entries WHERE id = ?').get(id) as
    | { id: number; sale_id: number | null; title: string; status: string }
    | undefined;
  if (!entry) throw new HttpError(404, 'Lançamento não encontrado.');
  if (entry.sale_id) {
    throw new HttpError(400, 'Lançamentos vinculados a vendas do PDV devem ser cancelados pelo cancelamento da venda.');
  }
  if (entry.status === 'CANCELADO') {
    throw new HttpError(400, 'Lançamento já está cancelado.');
  }

  withTransaction((tx) => {
    tx.prepare("UPDATE financial_entries SET status = 'CANCELADO', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      id,
    );
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'FINANCIAL_ENTRY_CANCELLED',
      module: 'FINANCEIRO',
      entityType: 'financial_entry',
      entityId: id,
      details: { title: entry.title },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

financialRouter.get('/summary', requirePermission('financial.view'), (req, res) => {
  const db = getDb();
  const today = todayISODateSP();
  const startDate = typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : `${today.slice(0, 7)}-01`;
  const endDate = typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : today;

  // 1. Faturamento & Lucro Bruto Estimado (Regime de Competência / Vendas Concluídas)
  const salesTotals = db
    .prepare(`
      SELECT
        COUNT(*) as salesCount,
        COALESCE(SUM(total_cents), 0) as faturamentoCents,
        COALESCE(SUM(total_cost_cents), 0) as cmvCents,
        COALESCE(SUM(total_cents - total_cost_cents), 0) as lucroBrutoEstimadoCents
      FROM sales
      WHERE status = 'CONCLUIDA'
        AND substr(datetime(created_at, '-3 hours'), 1, 10) BETWEEN ? AND ?
    `)
    .get(startDate, endDate) as {
    salesCount: number;
    faturamentoCents: number;
    cmvCents: number;
    lucroBrutoEstimadoCents: number;
  };

  // 2. Despesas Operacionais no período (excluindo ou separando compras de mercadorias vs operacionais)
  const expensesByCategory = db
    .prepare(`
      SELECT
        fc.id as categoryId, fc.name as categoryName, fc.color,
        COALESCE(SUM(fe.amount_cents), 0) as totalCents
      FROM financial_entries fe
      JOIN financial_categories fc ON fc.id = fe.category_id
      WHERE fe.entry_type = 'PAGAR' AND fe.status != 'CANCELADO'
        AND fe.due_date BETWEEN ? AND ?
      GROUP BY fc.id, fc.name, fc.color
      ORDER BY totalCents DESC
    `)
    .all(startDate, endDate) as Array<{
    categoryId: number;
    categoryName: string;
    color: string;
    totalCents: number;
  }>;

  const totalDespesasCompetenciaCents = expensesByCategory.reduce((acc, c) => acc + c.totalCents, 0);
  const despesasOperacionaisCents = expensesByCategory
    .filter((c) => c.categoryName !== 'Compra de Mercadorias')
    .reduce((acc, c) => acc + c.totalCents, 0);

  // Resultado Financeiro Estimado = Lucro Bruto Estimado (já deduziu CMV) - Despesas Operacionais
  const resultadoOperacionalCents = salesTotals.lucroBrutoEstimadoCents - despesasOperacionaisCents;

  // 3. Fluxo de Caixa Realizado (entradas e saídas efetivamente pagas/recebidas no período)
  const realizedInflows = db
    .prepare(`
      SELECT COALESCE(SUM(amount_cents), 0) as total
      FROM financial_entries
      WHERE entry_type = 'RECEBER' AND status = 'RECEBIDO'
        AND substr(datetime(paid_at, '-3 hours'), 1, 10) BETWEEN ? AND ?
    `)
    .get(startDate, endDate) as { total: number };

  const realizedOutflows = db
    .prepare(`
      SELECT COALESCE(SUM(amount_cents), 0) as total
      FROM financial_entries
      WHERE entry_type = 'PAGAR' AND status = 'PAGO'
        AND substr(datetime(paid_at, '-3 hours'), 1, 10) BETWEEN ? AND ?
    `)
    .get(startDate, endDate) as { total: number };

  // Daily Cash Flow series
  const dailyCashRaw = db
    .prepare(`
      SELECT
        substr(datetime(paid_at, '-3 hours'), 1, 10) as day,
        SUM(CASE WHEN entry_type = 'RECEBER' AND status = 'RECEBIDO' THEN amount_cents ELSE 0 END) as inflowCents,
        SUM(CASE WHEN entry_type = 'PAGAR' AND status = 'PAGO' THEN amount_cents ELSE 0 END) as outflowCents
      FROM financial_entries
      WHERE paid_at IS NOT NULL
        AND status IN ('RECEBIDO', 'PAGO')
        AND substr(datetime(paid_at, '-3 hours'), 1, 10) BETWEEN ? AND ?
      GROUP BY day
      ORDER BY day ASC
    `)
    .all(startDate, endDate) as Array<{ day: string; inflowCents: number; outflowCents: number }>;

  let runningBalance = 0;
  const cashFlowSeries = dailyCashRaw.map((row) => {
    const net = row.inflowCents - row.outflowCents;
    runningBalance += net;
    return {
      date: row.day,
      label: `${row.day.slice(8, 10)}/${row.day.slice(5, 7)}`,
      inflowCents: row.inflowCents,
      outflowCents: row.outflowCents,
      netCents: net,
      accumulatedCents: runningBalance,
    };
  });

  // Pending / Overdue totals (global)
  const pendingSummary = db
    .prepare(`
      SELECT
        SUM(CASE WHEN entry_type = 'PAGAR' AND status = 'PENDENTE' THEN amount_cents ELSE 0 END) as payablesPendingCents,
        SUM(CASE WHEN entry_type = 'PAGAR' AND status = 'PENDENTE' AND due_date < ? THEN amount_cents ELSE 0 END) as payablesOverdueCents,
        SUM(CASE WHEN entry_type = 'RECEBER' AND status = 'PENDENTE' THEN amount_cents ELSE 0 END) as receivablesPendingCents,
        SUM(CASE WHEN entry_type = 'RECEBER' AND status = 'PENDENTE' AND due_date < ? THEN amount_cents ELSE 0 END) as receivablesOverdueCents,
        SUM(CASE WHEN entry_type = 'PAGAR' AND status = 'PENDENTE' AND due_date <= ? THEN 1 ELSE 0 END) as payablesDueSoonCount
      FROM financial_entries
    `)
    .get(today, today, addDaysISODate(today, 7)) as Record<string, number>;

  // Monthly comparison (6 months)
  const monthlyRows = db
    .prepare(`
      SELECT
        substr(due_date, 1, 7) as ym,
        SUM(CASE WHEN entry_type = 'RECEBER' AND status != 'CANCELADO' THEN amount_cents ELSE 0 END) as receitasCents,
        SUM(CASE WHEN entry_type = 'PAGAR' AND status != 'CANCELADO' THEN amount_cents ELSE 0 END) as despesasCents
      FROM financial_entries
      GROUP BY ym
      ORDER BY ym DESC
      LIMIT 6
    `)
    .all() as Array<{ ym: string; receitasCents: number; despesasCents: number }>;

  res.json({
    period: { startDate, endDate },
    indicators: {
      // Clear separation requested in Section 9:
      faturamentoCents: salesTotals.faturamentoCents,
      cmvCents: salesTotals.cmvCents,
      lucroBrutoEstimadoCents: salesTotals.lucroBrutoEstimadoCents,
      despesasOperacionaisCents,
      totalDespesasLancadasCents: totalDespesasCompetenciaCents,
      resultadoOperacionalCents,
      fluxoCaixaEntradasCents: realizedInflows.total,
      fluxoCaixaSaidasCents: realizedOutflows.total,
      fluxoCaixaSaldoCents: realizedInflows.total - realizedOutflows.total,
      salesCount: salesTotals.salesCount,
    },
    pending: {
      payablesPendingCents: pendingSummary.payablesPendingCents ?? 0,
      payablesOverdueCents: pendingSummary.payablesOverdueCents ?? 0,
      receivablesPendingCents: pendingSummary.receivablesPendingCents ?? 0,
      receivablesOverdueCents: pendingSummary.receivablesOverdueCents ?? 0,
      payablesDueSoonCount: pendingSummary.payablesDueSoonCount ?? 0,
    },
    expensesByCategory,
    cashFlowSeries,
    monthlyComparison: monthlyRows.reverse(),
  });
});

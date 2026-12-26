import { Hono } from 'hono';
import { addDaysISODate, diffDaysISODate, todayISODateSP } from '../../shared/formatters.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';

export const dashboardRouter = new Hono<AppEnv>();
dashboardRouter.use('*', requireAuth);

dashboardRouter.get('/alerts', async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const perms = new Set(user.permissions);
  const today = todayISODateSP();

  const alertsRow = await db.get<{ value_json: string }>(
    "SELECT value_json FROM system_settings WHERE key = 'alerts_config'",
  );
  const alertsConfig = alertsRow
    ? (JSON.parse(alertsRow.value_json) as { validityDays: number[]; lowMarginPct: number })
    : { validityDays: [30, 15, 7, 3], lowMarginPct: 20 };
  const maxAlertDays = Math.max(...alertsConfig.validityDays, 30);
  const expiryHorizon = addDaysISODate(today, maxAlertDays);

  const lowStock =
    perms.has('stock.view') || perms.has('products.view') || perms.has('dashboard.view')
      ? await db.all(
          `SELECT id, name, internal_code as internalCode, unit, stock_qty as stockQty, min_stock as minStock
           FROM products
           WHERE active = 1 AND stock_qty <= min_stock
           ORDER BY (stock_qty - min_stock) ASC
           LIMIT 12`,
        )
      : [];

  const expiryAlertsRaw =
    perms.has('validity.view') || perms.has('dashboard.view')
      ? await db.all<{
          id: number;
          batchCode: string;
          expiryDate: string;
          currentQty: number;
          productId: number;
          productName: string;
          productUnit: string;
        }>(
          `SELECT
            b.id, b.batch_code as batchCode, b.expiry_date as expiryDate, b.current_qty as currentQty,
            p.id as productId, p.name as productName, p.unit as productUnit
           FROM product_batches b
           JOIN products p ON p.id = b.product_id
           WHERE b.status = 'ATIVO' AND b.current_qty > 0 AND b.expiry_date <= ?
           ORDER BY b.expiry_date ASC
           LIMIT 12`,
          expiryHorizon,
        )
      : [];

  const expiringBatches = expiryAlertsRaw.map((b) => {
    const days = diffDaysISODate(b.expiryDate, today);
    let level = 'PREVENTIVO';
    if (days < 0) level = 'VENCIDO';
    else if (days <= 3) level = 'CRITICO';
    else if (days <= 7) level = 'URGENTE';
    else if (days <= 15) level = 'ATENCAO';
    return { ...b, daysUntilExpiry: days, alertLevel: level };
  });

  const dueHorizon = addDaysISODate(today, 7);
  const financialAlerts =
    perms.has('financial.view') || perms.has('dashboard.view')
      ? await db.all<{
          id: number;
          entryType: 'PAGAR' | 'RECEBER';
          title: string;
          amountCents: number;
          dueDate: string;
        }>(
          `SELECT id, entry_type as entryType, title, amount_cents as amountCents, due_date as dueDate
           FROM financial_entries
           WHERE status = 'PENDENTE' AND due_date <= ?
           ORDER BY due_date ASC
           LIMIT 12`,
          dueHorizon,
        )
      : [];

  const currentMonthStr = today.slice(5, 7);
  const birthdayCustomers =
    perms.has('customers.view') || perms.has('loyalty.view') || perms.has('dashboard.view')
      ? await db.all(
          `SELECT id, name, phone, birth_date as birthDate, loyalty_points as loyaltyPoints
           FROM customers
           WHERE active = 1 AND anonymized = 0 AND birth_date IS NOT NULL
             AND substr(birth_date, 6, 2) = ?
           ORDER BY substr(birth_date, 9, 2) ASC
           LIMIT 12`,
          currentMonthStr,
        )
      : [];

  return c.json({
    alerts: {
      lowStock,
      expiringBatches,
      dueFinancials: financialAlerts.map((f) => ({
        ...f,
        isOverdue: f.dueDate < today,
      })),
      birthdayCustomers,
    },
  });
});

dashboardRouter.get('/', requirePermission('dashboard.view'), async (c) => {
  const db = c.get('db');
  const today = todayISODateSP();
  const monthPrefix = today.slice(0, 7);
  const daysRange = Math.min(90, Math.max(7, Number(c.req.query('days')) || 15));
  const startDate = addDaysISODate(today, -(daysRange - 1));

  const alertsRow = await db.get<{ value_json: string }>(
    "SELECT value_json FROM system_settings WHERE key = 'alerts_config'",
  );
  const alertsConfig = alertsRow
    ? (JSON.parse(alertsRow.value_json) as { validityDays: number[]; lowMarginPct: number })
    : { validityDays: [30, 15, 7, 3], lowMarginPct: 20 };
  const maxAlertDays = Math.max(...alertsConfig.validityDays, 30);
  const expiryHorizon = addDaysISODate(today, maxAlertDays);

  const daySales = (await db.get<{ count: number; revenue: number; gross_profit: number }>(
    `SELECT COUNT(*) as count, COALESCE(SUM(total_cents), 0) as revenue, COALESCE(SUM(total_cents - total_cost_cents), 0) as gross_profit
     FROM sales
     WHERE status = 'CONCLUIDA'
       AND substr(datetime(created_at, '-3 hours'), 1, 10) = ?`,
    today,
  )) ?? { count: 0, revenue: 0, gross_profit: 0 };

  const monthSales = (await db.get<{ count: number; revenue: number; gross_profit: number }>(
    `SELECT COUNT(*) as count, COALESCE(SUM(total_cents), 0) as revenue, COALESCE(SUM(total_cents - total_cost_cents), 0) as gross_profit
     FROM sales
     WHERE status = 'CONCLUIDA'
       AND substr(datetime(created_at, '-3 hours'), 1, 7) = ?`,
    monthPrefix,
  )) ?? { count: 0, revenue: 0, gross_profit: 0 };

  const ticketMedio = monthSales.count > 0 ? Math.round(monthSales.revenue / monthSales.count) : 0;

  const prodStats = (await db.get<{ total_products: number; active_products: number; low_stock_count: number }>(
    `SELECT
      COUNT(*) as total_products,
      SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) as active_products,
      SUM(CASE WHEN active = 1 AND stock_qty <= min_stock THEN 1 ELSE 0 END) as low_stock_count
     FROM products`,
  )) ?? { total_products: 0, active_products: 0, low_stock_count: 0 };

  const batchStats = (await db.get<{ expiring_count: number; expired_count: number }>(
    `SELECT
      COUNT(*) as expiring_count,
      SUM(CASE WHEN expiry_date < ? THEN 1 ELSE 0 END) as expired_count
     FROM product_batches
     WHERE status = 'ATIVO' AND current_qty > 0 AND expiry_date <= ?`,
    today,
    expiryHorizon,
  )) ?? { expiring_count: 0, expired_count: 0 };

  const payableStats = (await db.get<{ count: number; total_cents: number; overdue_count: number }>(
    `SELECT
      COUNT(*) as count,
      COALESCE(SUM(amount_cents), 0) as total_cents,
      SUM(CASE WHEN due_date < ? THEN 1 ELSE 0 END) as overdue_count
     FROM financial_entries
     WHERE entry_type = 'PAGAR' AND status = 'PENDENTE'`,
    today,
  )) ?? { count: 0, total_cents: 0, overdue_count: 0 };

  const receivableStats = (await db.get<{ count: number; total_cents: number; overdue_count: number }>(
    `SELECT
      COUNT(*) as count,
      COALESCE(SUM(amount_cents), 0) as total_cents,
      SUM(CASE WHEN due_date < ? THEN 1 ELSE 0 END) as overdue_count
     FROM financial_entries
     WHERE entry_type = 'RECEBER' AND status = 'PENDENTE'`,
    today,
  )) ?? { count: 0, total_cents: 0, overdue_count: 0 };

  const rawPeriodSales = await db.all<{
    day: string;
    sales_count: number;
    revenue_cents: number;
    profit_cents: number;
  }>(
    `SELECT
      substr(datetime(created_at, '-3 hours'), 1, 10) as day,
      COUNT(*) as sales_count,
      COALESCE(SUM(total_cents), 0) as revenue_cents,
      COALESCE(SUM(total_cents - total_cost_cents), 0) as profit_cents
     FROM sales
     WHERE status = 'CONCLUIDA'
       AND substr(datetime(created_at, '-3 hours'), 1, 10) >= ?
     GROUP BY day
     ORDER BY day ASC`,
    startDate,
  );

  const periodMap = new Map(rawPeriodSales.map((r) => [r.day, r]));
  const salesByPeriod = [];
  for (let i = 0; i < daysRange; i++) {
    const d = addDaysISODate(startDate, i);
    const hit = periodMap.get(d);
    salesByPeriod.push({
      date: d,
      label: `${d.slice(8, 10)}/${d.slice(5, 7)}`,
      salesCount: hit?.sales_count ?? 0,
      revenueCents: hit?.revenue_cents ?? 0,
      profitCents: hit?.profit_cents ?? 0,
    });
  }

  const thirtyDaysAgo = addDaysISODate(today, -30);
  const topProducts = await db.all<{
    productId: number;
    productName: string;
    unit: string;
    totalQty: number;
    totalRevenueCents: number;
    totalProfitCents: number;
  }>(
    `SELECT
      si.product_id as productId,
      si.product_name as productName,
      si.unit as unit,
      SUM(si.qty) as totalQty,
      SUM(si.total_cents) as totalRevenueCents,
      SUM(si.total_cents - ROUND(si.unit_cost_cents * si.qty)) as totalProfitCents
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     WHERE s.status = 'CONCLUIDA'
       AND substr(datetime(s.created_at, '-3 hours'), 1, 10) >= ?
     GROUP BY si.product_id, si.product_name, si.unit
     ORDER BY totalRevenueCents DESC
     LIMIT 6`,
    thirtyDaysAgo,
  );

  const topCategories = await db.all<{
    categoryId: number;
    categoryName: string;
    color: string;
    totalRevenueCents: number;
    totalQty: number;
  }>(
    `SELECT
      c.id as categoryId,
      c.name as categoryName,
      c.color as color,
      COALESCE(SUM(si.total_cents), 0) as totalRevenueCents,
      COALESCE(SUM(si.qty), 0) as totalQty
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     JOIN products p ON p.id = si.product_id
     JOIN categories c ON c.id = p.category_id
     WHERE s.status = 'CONCLUIDA'
       AND substr(datetime(s.created_at, '-3 hours'), 1, 10) >= ?
     GROUP BY c.id, c.name, c.color
     ORDER BY totalRevenueCents DESC
     LIMIT 7`,
    thirtyDaysAgo,
  );

  const monthlyMonths: string[] = [];
  const [yr, mo] = today.split('-').map(Number);
  for (let i = 5; i >= 0; i--) {
    const dt = new Date(Date.UTC(yr, mo - 1 - i, 1));
    monthlyMonths.push(dt.toISOString().slice(0, 7));
  }

  const rawMonthlySales = await db.all<{
    ym: string;
    revenue_cents: number;
    gross_profit_cents: number;
    sales_count: number;
  }>(
    `SELECT
      substr(datetime(created_at, '-3 hours'), 1, 7) as ym,
      COALESCE(SUM(total_cents), 0) as revenue_cents,
      COALESCE(SUM(total_cents - total_cost_cents), 0) as gross_profit_cents,
      COUNT(*) as sales_count
     FROM sales
     WHERE status = 'CONCLUIDA'
       AND substr(datetime(created_at, '-3 hours'), 1, 7) >= ?
     GROUP BY ym`,
    monthlyMonths[0],
  );

  const rawMonthlyExpenses = await db.all<{ ym: string; expense_cents: number }>(
    `SELECT
      substr(due_date, 1, 7) as ym,
      COALESCE(SUM(amount_cents), 0) as expense_cents
     FROM financial_entries
     WHERE entry_type = 'PAGAR' AND status != 'CANCELADO'
       AND substr(due_date, 1, 7) >= ?
     GROUP BY ym`,
    monthlyMonths[0],
  );

  const mSalesMap = new Map(rawMonthlySales.map((r) => [r.ym, r]));
  const mExpMap = new Map(rawMonthlyExpenses.map((r) => [r.ym, r]));
  const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  const monthlyPerformance = monthlyMonths.map((ym) => {
    const [yStr, mStr] = ym.split('-');
    const ms = mSalesMap.get(ym);
    const me = mExpMap.get(ym);
    return {
      month: ym,
      label: `${monthNames[Number(mStr) - 1]}/${yStr.slice(2)}`,
      revenueCents: ms?.revenue_cents ?? 0,
      grossProfitCents: ms?.gross_profit_cents ?? 0,
      expensesCents: me?.expense_cents ?? 0,
      salesCount: ms?.sales_count ?? 0,
    };
  });

  const lowStockAlerts = await db.all(
    `SELECT id, name, internal_code as internalCode, unit, stock_qty as stockQty, min_stock as minStock
     FROM products
     WHERE active = 1 AND stock_qty <= min_stock
     ORDER BY (stock_qty - min_stock) ASC
     LIMIT 8`,
  );

  const expiryAlertsRaw = await db.all<{
    id: number;
    batchCode: string;
    expiryDate: string;
    currentQty: number;
    productId: number;
    productName: string;
    productUnit: string;
  }>(
    `SELECT
      b.id, b.batch_code as batchCode, b.expiry_date as expiryDate, b.current_qty as currentQty,
      p.id as productId, p.name as productName, p.unit as productUnit
     FROM product_batches b
     JOIN products p ON p.id = b.product_id
     WHERE b.status = 'ATIVO' AND b.current_qty > 0 AND b.expiry_date <= ?
     ORDER BY b.expiry_date ASC
     LIMIT 10`,
    expiryHorizon,
  );

  const expiryAlerts = expiryAlertsRaw.map((b) => {
    const days = diffDaysISODate(b.expiryDate, today);
    let level = 'PREVENTIVO';
    if (days < 0) level = 'VENCIDO';
    else if (days <= 3) level = 'CRITICO';
    else if (days <= 7) level = 'URGENTE';
    else if (days <= 15) level = 'ATENCAO';
    return { ...b, daysUntilExpiry: days, alertLevel: level };
  });

  const dueHorizon = addDaysISODate(today, 7);
  const financialAlerts = await db.all<{
    id: number;
    entryType: 'PAGAR' | 'RECEBER';
    title: string;
    amountCents: number;
    dueDate: string;
  }>(
    `SELECT id, entry_type as entryType, title, amount_cents as amountCents, due_date as dueDate
     FROM financial_entries
     WHERE status = 'PENDENTE' AND due_date <= ?
     ORDER BY due_date ASC
     LIMIT 8`,
    dueHorizon,
  );

  const currentMonthStr = today.slice(5, 7);
  const birthdayCustomers = await db.all(
    `SELECT id, name, phone, birth_date as birthDate, loyalty_points as loyaltyPoints
     FROM customers
     WHERE active = 1 AND anonymized = 0 AND birth_date IS NOT NULL
       AND substr(birth_date, 6, 2) = ?
     ORDER BY substr(birth_date, 9, 2) ASC
     LIMIT 8`,
    currentMonthStr,
  );

  const demoCountRow = (await db.get<{ c: number }>('SELECT COUNT(*) as c FROM products WHERE is_demo = 1')) ?? {
    c: 0,
  };

  return c.json({
    kpis: {
      dayRevenueCents: daySales.revenue,
      daySalesCount: daySales.count,
      monthRevenueCents: monthSales.revenue,
      monthSalesCount: monthSales.count,
      avgTicketCents: ticketMedio,
      monthGrossProfitCents: monthSales.gross_profit,
      totalProducts: prodStats.total_products ?? 0,
      activeProducts: prodStats.active_products ?? 0,
      lowStockCount: prodStats.low_stock_count ?? 0,
      expiringBatchesCount: batchStats.expiring_count ?? 0,
      expiredBatchesCount: batchStats.expired_count ?? 0,
      payablesPendingCents: payableStats.total_cents ?? 0,
      payablesPendingCount: payableStats.count ?? 0,
      payablesOverdueCount: payableStats.overdue_count ?? 0,
      receivablesPendingCents: receivableStats.total_cents ?? 0,
      receivablesPendingCount: receivableStats.count ?? 0,
      receivablesOverdueCount: receivableStats.overdue_count ?? 0,
    },
    charts: {
      salesByPeriod,
      topProducts,
      topCategories,
      monthlyPerformance,
    },
    alerts: {
      lowStock: lowStockAlerts,
      expiringBatches: expiryAlerts,
      dueFinancials: financialAlerts.map((f) => ({
        ...f,
        isOverdue: f.dueDate < today,
      })),
      birthdayCustomers,
    },
    hasDemoData: demoCountRow.c > 0,
  });
});

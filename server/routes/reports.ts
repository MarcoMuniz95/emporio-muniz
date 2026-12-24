import ExcelJS from 'exceljs';
import { Router } from 'express';
import {
  addDaysISODate,
  diffDaysISODate,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  formatQty,
  todayISODateSP,
} from '../../shared/formatters.js';
import { getDb } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { getBrandingConfig } from './settings.js';
import { HttpError } from '../utils/http.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

export interface ReportColumn {
  key: string;
  label: string;
  format?: 'text' | 'currency' | 'qty' | 'pct' | 'date' | 'datetime';
}

export interface ReportResult {
  type: string;
  title: string;
  subtitle: string;
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  summary: Array<{ label: string; value: string }>;
}

function buildReportData(
  type: string,
  filters: {
    startDate: string;
    endDate: string;
    categoryId: number | null;
    productId: number | null;
    supplierId: number | null;
  },
): ReportResult {
  const db = getDb();
  const today = todayISODateSP();
  const { startDate, endDate, categoryId, productId, supplierId } = filters;

  const alertsRow = db
    .prepare("SELECT value_json FROM system_settings WHERE key = 'alerts_config'")
    .get() as { value_json: string } | undefined;
  const alertsConfig = alertsRow
    ? (JSON.parse(alertsRow.value_json) as { validityDays: number[]; lowMarginPct: number })
    : { validityDays: [30, 15, 7, 3], lowMarginPct: 20 };

  const periodSubtitle = `Período: ${formatDateBR(startDate)} a ${formatDateBR(endDate)}`;

  switch (type) {
    case 'vendas_periodo': {
      const conds = [
        "s.status = 'CONCLUIDA'",
        "substr(datetime(s.created_at, '-3 hours'), 1, 10) BETWEEN ? AND ?",
      ];
      const params: Array<string | number> = [startDate, endDate];
      if (categoryId || productId || supplierId) {
        const subConds: string[] = ['si.sale_id = s.id'];
        if (categoryId) {
          subConds.push('p.category_id = ?');
          params.push(categoryId);
        }
        if (productId) {
          subConds.push('si.product_id = ?');
          params.push(productId);
        }
        if (supplierId) {
          subConds.push('p.supplier_id = ?');
          params.push(supplierId);
        }
        conds.push(
          `EXISTS (SELECT 1 FROM sale_items si JOIN products p ON p.id = si.product_id WHERE ${subConds.join(' AND ')})`,
        );
      }

      const rows = db
        .prepare(`
          SELECT
            s.sale_number as saleNumber, s.created_at as createdAt,
            COALESCE(c.name, 'Consumidor Final') as customerName,
            u.name as operatorName, s.payment_method as paymentMethod,
            s.subtotal_cents as subtotalCents,
            (s.item_discount_cents + s.sale_discount_cents + s.coupon_discount_cents + s.loyalty_discount_cents) as discountsCents,
            s.total_cents as totalCents,
            (s.total_cents - s.total_cost_cents) as grossProfitCents
          FROM sales s
          LEFT JOIN customers c ON c.id = s.customer_id
          JOIN users u ON u.id = s.user_id
          WHERE ${conds.join(' AND ')}
          ORDER BY s.id DESC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      const totalRevenue = rows.reduce((a, r) => a + Number(r.totalCents), 0);
      const totalProfit = rows.reduce((a, r) => a + Number(r.grossProfitCents), 0);

      return {
        type,
        title: 'Vendas por Período',
        subtitle: periodSubtitle,
        columns: [
          { key: 'saleNumber', label: 'Nº Venda', format: 'text' },
          { key: 'createdAt', label: 'Data / Hora', format: 'datetime' },
          { key: 'customerName', label: 'Cliente', format: 'text' },
          { key: 'operatorName', label: 'Operador', format: 'text' },
          { key: 'paymentMethod', label: 'Pagamento', format: 'text' },
          { key: 'discountsCents', label: 'Descontos', format: 'currency' },
          { key: 'totalCents', label: 'Total', format: 'currency' },
          { key: 'grossProfitCents', label: 'Lucro Bruto Est.', format: 'currency' },
        ],
        rows,
        summary: [
          { label: 'Qtde. Vendas', value: String(rows.length) },
          { label: 'Faturamento Total', value: formatBRL(totalRevenue) },
          { label: 'Lucro Bruto Estimado', value: formatBRL(totalProfit) },
        ],
      };
    }

    case 'mais_vendidos':
    case 'menos_vendidos':
    case 'mais_lucrativos': {
      const conds = ['p.active = 1'];
      const params: Array<string | number> = [startDate, endDate];
      if (categoryId) {
        conds.push('p.category_id = ?');
        params.push(categoryId);
      }
      if (productId) {
        conds.push('p.id = ?');
        params.push(productId);
      }
      if (supplierId) {
        conds.push('p.supplier_id = ?');
        params.push(supplierId);
      }

      const orderCol =
        type === 'mais_vendidos'
          ? 'totalQty DESC, totalRevenueCents DESC'
          : type === 'menos_vendidos'
            ? 'totalQty ASC, p.name ASC'
            : 'totalProfitCents DESC';

      const rows = db
        .prepare(`
          SELECT
            p.internal_code as internalCode, p.name as productName, c.name as categoryName,
            p.unit, p.stock_qty as stockQty,
            COALESCE(SUM(si.qty), 0) as totalQty,
            COALESCE(SUM(si.total_cents), 0) as totalRevenueCents,
            COALESCE(SUM(si.total_cents - ROUND(si.unit_cost_cents * si.qty)), 0) as totalProfitCents,
            p.profit_margin_pct as marginPct
          FROM products p
          JOIN categories c ON c.id = p.category_id
          LEFT JOIN (
            sale_items si
            JOIN sales s ON s.id = si.sale_id AND s.status = 'CONCLUIDA'
              AND substr(datetime(s.created_at, '-3 hours'), 1, 10) BETWEEN ? AND ?
          ) ON si.product_id = p.id
          WHERE ${conds.join(' AND ')}
          GROUP BY p.id
          ORDER BY ${orderCol}
        `)
        .all(...params) as Array<Record<string, unknown>>;

      const titles: Record<string, string> = {
        mais_vendidos: 'Produtos Mais Vendidos',
        menos_vendidos: 'Produtos Menos Vendidos',
        mais_lucrativos: 'Produtos Mais Lucrativos',
      };

      const sumRev = rows.reduce((a, r) => a + Number(r.totalRevenueCents), 0);
      const sumProf = rows.reduce((a, r) => a + Number(r.totalProfitCents), 0);

      return {
        type,
        title: titles[type],
        subtitle: periodSubtitle,
        columns: [
          { key: 'internalCode', label: 'Código', format: 'text' },
          { key: 'productName', label: 'Produto', format: 'text' },
          { key: 'categoryName', label: 'Categoria', format: 'text' },
          { key: 'unit', label: 'Un.', format: 'text' },
          { key: 'totalQty', label: 'Qtde. Vendida', format: 'qty' },
          { key: 'totalRevenueCents', label: 'Faturamento', format: 'currency' },
          { key: 'totalProfitCents', label: 'Lucro Bruto', format: 'currency' },
          { key: 'marginPct', label: 'Margem Cadastro', format: 'pct' },
        ],
        rows,
        summary: [
          { label: 'Produtos Analisados', value: String(rows.length) },
          { label: 'Receita Total', value: formatBRL(sumRev) },
          { label: 'Lucro Bruto Total', value: formatBRL(sumProf) },
        ],
      };
    }

    case 'baixa_margem': {
      const conds = ['p.profit_margin_pct < ?'];
      const params: Array<string | number> = [alertsConfig.lowMarginPct];
      if (categoryId) {
        conds.push('p.category_id = ?');
        params.push(categoryId);
      }
      if (supplierId) {
        conds.push('p.supplier_id = ?');
        params.push(supplierId);
      }
      if (productId) {
        conds.push('p.id = ?');
        params.push(productId);
      }

      const rows = db
        .prepare(`
          SELECT
            p.internal_code as internalCode, p.name as productName, c.name as categoryName,
            COALESCE(s.name, '—') as supplierName,
            p.cost_cents as costCents, p.sale_price_cents as salePriceCents,
            (p.sale_price_cents - p.cost_cents) as unitProfitCents,
            p.profit_margin_pct as marginPct
          FROM products p
          JOIN categories c ON c.id = p.category_id
          LEFT JOIN suppliers s ON s.id = p.supplier_id
          WHERE ${conds.join(' AND ')}
          ORDER BY p.profit_margin_pct ASC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      return {
        type,
        title: 'Produtos com Baixa Margem',
        subtitle: `Margem abaixo de ${alertsConfig.lowMarginPct}%`,
        columns: [
          { key: 'internalCode', label: 'Código', format: 'text' },
          { key: 'productName', label: 'Produto', format: 'text' },
          { key: 'categoryName', label: 'Categoria', format: 'text' },
          { key: 'supplierName', label: 'Fornecedor', format: 'text' },
          { key: 'costCents', label: 'Custo', format: 'currency' },
          { key: 'salePriceCents', label: 'Venda', format: 'currency' },
          { key: 'unitProfitCents', label: 'Lucro Unit.', format: 'currency' },
          { key: 'marginPct', label: 'Margem', format: 'pct' },
        ],
        rows,
        summary: [{ label: 'Produtos em Alerta', value: String(rows.length) }],
      };
    }

    case 'estoque_atual': {
      const conds: string[] = [];
      const params: Array<string | number> = [];
      if (categoryId) {
        conds.push('p.category_id = ?');
        params.push(categoryId);
      }
      if (supplierId) {
        conds.push('p.supplier_id = ?');
        params.push(supplierId);
      }
      if (productId) {
        conds.push('p.id = ?');
        params.push(productId);
      }
      const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const rows = db
        .prepare(`
          SELECT
            p.internal_code as internalCode, p.name as productName, c.name as categoryName,
            p.unit, p.stock_qty as stockQty, p.min_stock as minStock, p.max_stock as maxStock,
            p.cost_cents as costCents,
            ROUND(p.stock_qty * p.cost_cents) as inventoryCostCents,
            ROUND(p.stock_qty * p.sale_price_cents) as inventorySaleCents,
            CASE WHEN p.stock_qty <= p.min_stock THEN 'Repor' ELSE 'Normal' END as stockStatus
          FROM products p
          JOIN categories c ON c.id = p.category_id
          ${where}
          ORDER BY p.name ASC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      const totalCost = rows.reduce((a, r) => a + Number(r.inventoryCostCents), 0);
      const totalSale = rows.reduce((a, r) => a + Number(r.inventorySaleCents), 0);

      return {
        type,
        title: 'Posição de Estoque Atual',
        subtitle: `Referência: ${formatDateBR(today)}`,
        columns: [
          { key: 'internalCode', label: 'Código', format: 'text' },
          { key: 'productName', label: 'Produto', format: 'text' },
          { key: 'categoryName', label: 'Categoria', format: 'text' },
          { key: 'unit', label: 'Un.', format: 'text' },
          { key: 'stockQty', label: 'Saldo', format: 'qty' },
          { key: 'minStock', label: 'Mín.', format: 'qty' },
          { key: 'inventoryCostCents', label: 'Valor Custo', format: 'currency' },
          { key: 'inventorySaleCents', label: 'Valor Venda', format: 'currency' },
          { key: 'stockStatus', label: 'Situação', format: 'text' },
        ],
        rows,
        summary: [
          { label: 'SKUs Listados', value: String(rows.length) },
          { label: 'Valor em Estoque (Custo)', value: formatBRL(totalCost) },
          { label: 'Potencial de Venda', value: formatBRL(totalSale) },
        ],
      };
    }

    case 'proximos_vencimento': {
      const horizon = addDaysISODate(today, Math.max(...alertsConfig.validityDays, 30));
      const conds = ["b.status = 'ATIVO'", 'b.current_qty > 0', 'b.expiry_date <= ?'];
      const params: Array<string | number> = [horizon];
      if (categoryId) {
        conds.push('p.category_id = ?');
        params.push(categoryId);
      }
      if (productId) {
        conds.push('p.id = ?');
        params.push(productId);
      }
      if (supplierId) {
        conds.push('b.supplier_id = ?');
        params.push(supplierId);
      }

      const raw = db
        .prepare(`
          SELECT
            b.batch_code as batchCode, p.name as productName, p.unit,
            b.current_qty as currentQty, b.expiry_date as expiryDate,
            ROUND(b.current_qty * p.cost_cents) as atRiskCostCents
          FROM product_batches b
          JOIN products p ON p.id = b.product_id
          WHERE ${conds.join(' AND ')}
          ORDER BY b.expiry_date ASC
        `)
        .all(...params) as Array<{
        batchCode: string;
        productName: string;
        unit: string;
        currentQty: number;
        expiryDate: string;
        atRiskCostCents: number;
      }>;

      const rows = raw.map((r) => {
        const days = diffDaysISODate(String(r.expiryDate), today);
        return {
          ...r,
          daysRemaining: days < 0 ? `Vencido há ${Math.abs(days)}d` : `${days} dias`,
        };
      });
      const totalRisk = rows.reduce((a, r) => a + Number(r.atRiskCostCents), 0);

      return {
        type,
        title: 'Produtos Próximos do Vencimento / Vencidos',
        subtitle: `Janela configurada até ${formatDateBR(horizon)}`,
        columns: [
          { key: 'batchCode', label: 'Lote', format: 'text' },
          { key: 'productName', label: 'Produto', format: 'text' },
          { key: 'unit', label: 'Un.', format: 'text' },
          { key: 'currentQty', label: 'Saldo Lote', format: 'qty' },
          { key: 'expiryDate', label: 'Validade', format: 'date' },
          { key: 'daysRemaining', label: 'Prazo', format: 'text' },
          { key: 'atRiskCostCents', label: 'Custo em Risco', format: 'currency' },
        ],
        rows,
        summary: [
          { label: 'Lotes em Alerta', value: String(rows.length) },
          { label: 'Custo Total em Risco', value: formatBRL(totalRisk) },
        ],
      };
    }

    case 'perdas_avarias': {
      const conds = [
        "sm.type = 'PERDA'",
        "substr(datetime(sm.created_at, '-3 hours'), 1, 10) BETWEEN ? AND ?",
      ];
      const params: Array<string | number> = [startDate, endDate];
      if (categoryId) {
        conds.push('p.category_id = ?');
        params.push(categoryId);
      }
      if (productId) {
        conds.push('sm.product_id = ?');
        params.push(productId);
      }
      if (supplierId) {
        conds.push('p.supplier_id = ?');
        params.push(supplierId);
      }

      const rows = db
        .prepare(`
          SELECT
            sm.created_at as createdAt, p.name as productName, p.unit,
            ABS(sm.qty_delta) as qtyLost,
            ROUND(ABS(sm.qty_delta) * COALESCE(sm.unit_cost_cents, p.cost_cents)) as lossCostCents,
            sm.reason, u.name as userName
          FROM stock_movements sm
          JOIN products p ON p.id = sm.product_id
          JOIN users u ON u.id = sm.user_id
          WHERE ${conds.join(' AND ')}
          ORDER BY sm.id DESC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      const totalLoss = rows.reduce((a, r) => a + Number(r.lossCostCents), 0);

      return {
        type,
        title: 'Relatório de Perdas e Avarias',
        subtitle: periodSubtitle,
        columns: [
          { key: 'createdAt', label: 'Data / Hora', format: 'datetime' },
          { key: 'productName', label: 'Produto', format: 'text' },
          { key: 'unit', label: 'Un.', format: 'text' },
          { key: 'qtyLost', label: 'Qtde. Perdida', format: 'qty' },
          { key: 'lossCostCents', label: 'Custo da Perda', format: 'currency' },
          { key: 'reason', label: 'Motivo', format: 'text' },
          { key: 'userName', label: 'Responsável', format: 'text' },
        ],
        rows,
        summary: [
          { label: 'Ocorrências', value: String(rows.length) },
          { label: 'Prejuízo Total (Custo)', value: formatBRL(totalLoss) },
        ],
      };
    }

    case 'compras_fornecedor': {
      const conds = ['po.order_date BETWEEN ? AND ?', "po.status != 'CANCELADO'"];
      const params: Array<string | number> = [startDate, endDate];
      if (supplierId) {
        conds.push('po.supplier_id = ?');
        params.push(supplierId);
      }

      const rows = db
        .prepare(`
          SELECT
            s.name as supplierName,
            COUNT(po.id) as ordersCount,
            SUM(CASE WHEN po.status = 'RECEBIDO' THEN 1 ELSE 0 END) as receivedCount,
            COALESCE(SUM(po.total_cents), 0) as totalPurchasedCents,
            MAX(po.order_date) as lastOrderDate
          FROM purchase_orders po
          JOIN suppliers s ON s.id = po.supplier_id
          WHERE ${conds.join(' AND ')}
          GROUP BY s.id, s.name
          ORDER BY totalPurchasedCents DESC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      const totalPurchased = rows.reduce((a, r) => a + Number(r.totalPurchasedCents), 0);

      return {
        type,
        title: 'Compras por Fornecedor',
        subtitle: periodSubtitle,
        columns: [
          { key: 'supplierName', label: 'Fornecedor', format: 'text' },
          { key: 'ordersCount', label: 'Pedidos', format: 'qty' },
          { key: 'receivedCount', label: 'Recebidos', format: 'qty' },
          { key: 'lastOrderDate', label: 'Último Pedido', format: 'date' },
          { key: 'totalPurchasedCents', label: 'Volume Comprado', format: 'currency' },
        ],
        rows,
        summary: [
          { label: 'Fornecedores Atendidos', value: String(rows.length) },
          { label: 'Total em Compras', value: formatBRL(totalPurchased) },
        ],
      };
    }

    case 'desempenho_clientes': {
      const rows = db
        .prepare(`
          SELECT
            c.name as customerName, COALESCE(c.phone, '—') as phone,
            c.loyalty_points as loyaltyPoints,
            COUNT(s.id) as purchaseCount,
            COALESCE(SUM(s.total_cents), 0) as totalSpentCents,
            CASE WHEN COUNT(s.id) > 0 THEN ROUND(SUM(s.total_cents) / COUNT(s.id)) ELSE 0 END as avgTicketCents,
            MAX(s.created_at) as lastPurchaseAt
          FROM customers c
          LEFT JOIN sales s ON s.customer_id = c.id AND s.status = 'CONCLUIDA'
            AND substr(datetime(s.created_at, '-3 hours'), 1, 10) BETWEEN ? AND ?
          WHERE c.anonymized = 0 AND c.active = 1
          GROUP BY c.id
          ORDER BY totalSpentCents DESC, purchaseCount DESC
        `)
        .all(startDate, endDate) as Array<Record<string, unknown>>;

      const totalSpent = rows.reduce((a, r) => a + Number(r.totalSpentCents), 0);

      return {
        type,
        title: 'Desempenho de Clientes (CRM)',
        subtitle: periodSubtitle,
        columns: [
          { key: 'customerName', label: 'Cliente', format: 'text' },
          { key: 'phone', label: 'Telefone', format: 'text' },
          { key: 'purchaseCount', label: 'Compras', format: 'qty' },
          { key: 'totalSpentCents', label: 'Total Comprado', format: 'currency' },
          { key: 'avgTicketCents', label: 'Ticket Médio', format: 'currency' },
          { key: 'loyaltyPoints', label: 'Pontos', format: 'qty' },
          { key: 'lastPurchaseAt', label: 'Última Compra', format: 'datetime' },
        ],
        rows,
        summary: [
          { label: 'Clientes Ativos', value: String(rows.length) },
          { label: 'Receita Identificada', value: formatBRL(totalSpent) },
        ],
      };
    }

    case 'fluxo_caixa': {
      const rows = db
        .prepare(`
          SELECT
            fe.paid_at as paidAt,
            CASE WHEN fe.entry_type = 'RECEBER' THEN 'Entrada' ELSE 'Saída' END as direction,
            fe.title, fc.name as categoryName,
            COALESCE(fe.payment_method, '—') as paymentMethod,
            CASE WHEN fe.entry_type = 'RECEBER' THEN fe.amount_cents ELSE -fe.amount_cents END as signedAmountCents
          FROM financial_entries fe
          JOIN financial_categories fc ON fc.id = fe.category_id
          WHERE fe.paid_at IS NOT NULL
            AND fe.status IN ('RECEBIDO', 'PAGO')
            AND substr(datetime(fe.paid_at, '-3 hours'), 1, 10) BETWEEN ? AND ?
          ORDER BY fe.paid_at DESC, fe.id DESC
        `)
        .all(startDate, endDate) as Array<Record<string, unknown>>;

      const inflows = rows.filter((r) => Number(r.signedAmountCents) > 0).reduce((a, r) => a + Number(r.signedAmountCents), 0);
      const outflows = rows.filter((r) => Number(r.signedAmountCents) < 0).reduce((a, r) => a + Math.abs(Number(r.signedAmountCents)), 0);

      return {
        type,
        title: 'Fluxo de Caixa Realizado',
        subtitle: periodSubtitle,
        columns: [
          { key: 'paidAt', label: 'Data Liquidação', format: 'datetime' },
          { key: 'direction', label: 'Tipo', format: 'text' },
          { key: 'title', label: 'Descrição', format: 'text' },
          { key: 'categoryName', label: 'Categoria', format: 'text' },
          { key: 'paymentMethod', label: 'Meio', format: 'text' },
          { key: 'signedAmountCents', label: 'Valor', format: 'currency' },
        ],
        rows,
        summary: [
          { label: 'Total Entradas', value: formatBRL(inflows) },
          { label: 'Total Saídas', value: formatBRL(outflows) },
          { label: 'Saldo Líquido do Período', value: formatBRL(inflows - outflows) },
        ],
      };
    }

    default:
      throw new HttpError(404, 'Tipo de relatório não suportado.');
  }
}

function formatCellValue(value: unknown, format?: ReportColumn['format']): string {
  if (value === null || value === undefined) return '—';
  switch (format) {
    case 'currency':
      return formatBRL(Number(value));
    case 'qty':
      return formatQty(Number(value));
    case 'pct':
      return `${Number(value).toFixed(2).replace('.', ',')}%`;
    case 'date':
      return formatDateBR(String(value));
    case 'datetime':
      return formatDateTimeBR(String(value));
    default:
      return String(value);
  }
}

reportsRouter.get('/:type', requirePermission('reports.view'), (req, res) => {
  const today = todayISODateSP();
  const startDate =
    typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : addDaysISODate(today, -30);
  const endDate =
    typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : today;

  const report = buildReportData(String(req.params.type), {
    startDate,
    endDate,
    categoryId: req.query.categoryId ? Number(req.query.categoryId) : null,
    productId: req.query.productId ? Number(req.query.productId) : null,
    supplierId: req.query.supplierId ? Number(req.query.supplierId) : null,
  });

  res.json(report);
});

reportsRouter.get('/:type/excel', requirePermission('reports.export'), async (req, res) => {
  const today = todayISODateSP();
  const startDate =
    typeof req.query.startDate === 'string' && req.query.startDate ? req.query.startDate : addDaysISODate(today, -30);
  const endDate =
    typeof req.query.endDate === 'string' && req.query.endDate ? req.query.endDate : today;

  const report = buildReportData(String(req.params.type), {
    startDate,
    endDate,
    categoryId: req.query.categoryId ? Number(req.query.categoryId) : null,
    productId: req.query.productId ? Number(req.query.productId) : null,
    supplierId: req.query.supplierId ? Number(req.query.supplierId) : null,
  });

  const branding = getBrandingConfig();
  const primaryArgb = `FF${branding.primaryColor.replace('#', '').toUpperCase()}`;
  const textArgb = `FF${branding.textColor.replace('#', '').toUpperCase()}`;
  const brandSlug =
    branding.appName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'sistema';

  const workbook = new ExcelJS.Workbook();
  workbook.creator = `${branding.appName} ERP/CRM`;
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(report.title.slice(0, 31));

  sheet.addRow([`${branding.appName} — ${report.title}`]);
  sheet.addRow([report.subtitle]);
  sheet.addRow([]);

  sheet.getRow(1).font = { bold: true, size: 14, color: { argb: primaryArgb } };
  sheet.getRow(2).font = { italic: true, size: 10, color: { argb: textArgb } };

  const headerRow = sheet.addRow(report.columns.map((c) => c.label));
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: primaryArgb } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });

  for (const row of report.rows) {
    sheet.addRow(report.columns.map((c) => formatCellValue(row[c.key], c.format)));
  }

  sheet.addRow([]);
  for (const s of report.summary) {
    const sr = sheet.addRow([s.label, s.value]);
    sr.font = { bold: true };
  }

  sheet.columns.forEach((col) => {
    col.width = 22;
  });

  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${brandSlug}-${report.type}-${today}.xlsx"`,
  );

  await workbook.xlsx.write(res);
  res.end();
});

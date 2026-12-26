import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarClock,
  DollarSign,
  Package,
  Receipt,
  ShoppingBag,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatBRL } from '@shared/formatters';
import { apiFetch } from '@/lib/api';
import { useBranding } from '@/contexts/BrandingContext';
import { KpiCard } from '@/components/ui/KpiCard';
import { PageHeader } from '@/components/ui/PageHeader';

interface DashboardData {
  kpis: {
    dayRevenueCents: number;
    daySalesCount: number;
    monthRevenueCents: number;
    monthSalesCount: number;
    avgTicketCents: number;
    monthGrossProfitCents: number;
    totalProducts: number;
    activeProducts: number;
    lowStockCount: number;
    expiringBatchesCount: number;
    expiredBatchesCount: number;
    payablesPendingCents: number;
    payablesPendingCount: number;
    payablesOverdueCount: number;
    receivablesPendingCents: number;
    receivablesPendingCount: number;
    receivablesOverdueCount: number;
  };
  charts: {
    salesByPeriod: Array<{
      date: string;
      label: string;
      salesCount: number;
      revenueCents: number;
      profitCents: number;
    }>;
    topProducts: Array<{
      productId: number;
      productName: string;
      unit: string;
      totalQty: number;
      totalRevenueCents: number;
      totalProfitCents: number;
    }>;
    topCategories: Array<{
      categoryId: number;
      categoryName: string;
      color: string;
      totalRevenueCents: number;
      totalQty: number;
    }>;
    monthlyPerformance: Array<{
      month: string;
      label: string;
      revenueCents: number;
      grossProfitCents: number;
      expensesCents: number;
      salesCount: number;
    }>;
  };
  alerts: {
    lowStock: Array<{
      id: number;
      name: string;
      internalCode: string;
      unit: string;
      stockQty: number;
      minStock: number;
    }>;
    expiringBatches: Array<{
      id: number;
      batchCode: string;
      expiryDate: string;
      currentQty: number;
      productId: number;
      productName: string;
      productUnit: string;
      daysUntilExpiry: number;
      alertLevel: string;
    }>;
    dueFinancials: Array<{
      id: number;
      entryType: 'PAGAR' | 'RECEBER';
      title: string;
      amountCents: number;
      dueDate: string;
      isOverdue: boolean;
    }>;
    birthdayCustomers: Array<{
      id: number;
      name: string;
      phone: string | null;
      birthDate: string;
      loyaltyPoints: number;
    }>;
  };
  hasDemoData: boolean;
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { branding } = useBranding();
  const [days, setDays] = useState(15);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<DashboardData>(`/api/dashboard?days=${days}`)
      .then(setData)
      .finally(() => setLoading(false));
  }, [days]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Dashboard Executivo" subtitle="Carregando indicadores do empório..." />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="h-28 animate-pulse rounded-2xl bg-white/70" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { kpis, charts, hasDemoData } = data;
  const periodChartData = charts.salesByPeriod.map((d) => ({
    ...d,
    faturamento: d.revenueCents / 100,
    lucro: d.profitCents / 100,
  }));
  const monthlyData = charts.monthlyPerformance.map((m) => ({
    ...m,
    faturamento: m.revenueCents / 100,
    lucroBruto: m.grossProfitCents / 100,
    despesas: m.expensesCents / 100,
  }));
  const topProdData = charts.topProducts.map((p) => ({
    ...p,
    shortName: p.productName.length > 22 ? `${p.productName.slice(0, 20)}…` : p.productName,
    faturamento: p.totalRevenueCents / 100,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Painel Administrativo"
        subtitle="Visão integrada em tempo real de vendas, estoque, validades e finanças."
        actions={
          <div className="surface-card flex items-center gap-1 rounded-xl bg-white p-1">
            {[7, 15, 30].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  days === d
                    ? 'bg-brand-primary text-white'
                    : 'text-brand-text/75 hover:bg-brand-muted'
                }`}
              >
                {d} dias
              </button>
            ))}
          </div>
        }
      />

      {hasDemoData && (
        <div className="flex flex-col justify-between gap-2 rounded-2xl border border-amber-300/70 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center">
          <div>
            <span className="font-semibold">Ambiente com Dados de Demonstração:</span> os valores abaixo
            incluem registros demonstrativos fictícios para avaliação do sistema.
          </div>
          <button
            type="button"
            onClick={() => navigate('/configuracoes')}
            className="shrink-0 font-semibold text-brand-primary underline underline-offset-2"
          >
            Gerenciar / Limpar dados demo
          </button>
        </div>
      )}

      {/* 10 KPIs Grid */}
      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
        <KpiCard
          title="Faturamento do Dia"
          value={formatBRL(kpis.dayRevenueCents)}
          subtitle={`${kpis.daySalesCount} venda(s) hoje`}
          icon={DollarSign}
          tone="forest"
          onClick={() => navigate('/pdv')}
        />
        <KpiCard
          title="Faturamento do Mês"
          value={formatBRL(kpis.monthRevenueCents)}
          subtitle="Mês corrente (competência)"
          icon={TrendingUp}
          tone="forest"
          onClick={() => navigate('/financeiro')}
        />
        <KpiCard
          title="Total de Vendas (Mês)"
          value={String(kpis.monthSalesCount)}
          subtitle={`Hoje: ${kpis.daySalesCount} concluída(s)`}
          icon={ShoppingBag}
          tone="olive"
          onClick={() => navigate('/pdv')}
        />
        <KpiCard
          title="Ticket Médio"
          value={formatBRL(kpis.avgTicketCents)}
          subtitle="Média por pedido no mês"
          icon={Receipt}
          tone="olive"
        />
        <KpiCard
          title="Lucro Bruto Estimado"
          value={formatBRL(kpis.monthGrossProfitCents)}
          subtitle="Receita líquida menos CMV"
          icon={Wallet}
          tone="forest"
          onClick={() => navigate('/financeiro')}
        />
        <KpiCard
          title="Produtos Cadastrados"
          value={String(kpis.activeProducts)}
          subtitle={`${kpis.totalProducts} no catálogo total`}
          icon={Package}
          tone="neutral"
          onClick={() => navigate('/produtos')}
        />
        <KpiCard
          title="Estoque Baixo"
          value={String(kpis.lowStockCount)}
          subtitle="Abaixo do estoque mínimo"
          icon={AlertTriangle}
          tone={kpis.lowStockCount > 0 ? 'warning' : 'olive'}
          onClick={() => navigate('/estoque')}
        />
        <KpiCard
          title="Próx. do Vencimento"
          value={String(kpis.expiringBatchesCount)}
          subtitle={
            kpis.expiredBatchesCount > 0
              ? `${kpis.expiredBatchesCount} lote(s) já vencido(s)`
              : 'Lotes em janela de alerta'
          }
          icon={CalendarClock}
          tone={kpis.expiredBatchesCount > 0 ? 'danger' : kpis.expiringBatchesCount > 0 ? 'warning' : 'olive'}
          onClick={() => navigate('/validade')}
        />
        <KpiCard
          title="Contas a Pagar"
          value={formatBRL(kpis.payablesPendingCents)}
          subtitle={`${kpis.payablesPendingCount} pendente(s) • ${kpis.payablesOverdueCount} vencida(s)`}
          icon={ArrowDownRight}
          tone={kpis.payablesOverdueCount > 0 ? 'danger' : 'neutral'}
          onClick={() => navigate('/financeiro')}
        />
        <KpiCard
          title="Contas a Receber"
          value={formatBRL(kpis.receivablesPendingCents)}
          subtitle={`${kpis.receivablesPendingCount} pendente(s) • ${kpis.receivablesOverdueCount} vencida(s)`}
          icon={ArrowUpRight}
          tone="olive"
          onClick={() => navigate('/financeiro')}
        />
      </div>

      {/* Charts Row 1 */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Vendas por Período */}
        <div className="surface-card rounded-2xl bg-white p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-brand-text">Vendas por Período</h2>
              <p className="text-xs text-brand-text/60">
                Faturamento e lucro bruto estimado nos últimos {days} dias
              </p>
            </div>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={periodChartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={branding.primaryColor} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={branding.primaryColor} stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="profGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={branding.secondaryColor} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={branding.secondaryColor} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={branding.mutedColor} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: branding.textColor }} />
                <YAxis tick={{ fontSize: 11, fill: branding.textColor }} tickFormatter={(v) => `R$${v}`} />
                <Tooltip
                  formatter={(val: unknown, name: unknown) => [
                    formatBRL(Math.round(Number(val) * 100)),
                    name === 'faturamento' ? 'Faturamento' : 'Lucro Bruto',
                  ]}
                  contentStyle={{ borderRadius: 12, borderColor: '#E5E7EB', fontSize: 12 }}
                />
                <Legend formatter={(v) => (v === 'faturamento' ? 'Faturamento' : 'Lucro Bruto Est.')} />
                <Area
                  type="monotone"
                  dataKey="faturamento"
                  stroke={branding.primaryColor}
                  strokeWidth={2.5}
                  fill="url(#revGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="lucro"
                  stroke={branding.secondaryColor}
                  strokeWidth={2}
                  fill="url(#profGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Categorias Mais Comercializadas */}
        <div className="surface-card rounded-2xl bg-white p-5">
          <h2 className="text-base font-semibold text-brand-text">Categorias Mais Comercializadas</h2>
          <p className="mb-3 text-xs text-brand-text/60">Participação na receita (últimos 30 dias)</p>
          {charts.topCategories.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-brand-text/50">
              Sem vendas registradas no período.
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={charts.topCategories}
                      dataKey="totalRevenueCents"
                      nameKey="categoryName"
                      innerRadius={45}
                      outerRadius={76}
                      paddingAngle={3}
                    >
                      {charts.topCategories.map((c) => (
                        <Cell key={c.categoryId} fill={c.color || '#244B36'} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown) => formatBRL(Number(val))}
                      contentStyle={{ borderRadius: 12, fontSize: 12 }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 w-full space-y-1.5">
                {charts.topCategories.slice(0, 5).map((c) => (
                  <div key={c.categoryId} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: c.color || '#244B36' }}
                      />
                      <span className="min-w-0 truncate text-brand-text/85">{c.categoryName}</span>
                    </div>
                    <span className="shrink-0 font-semibold text-brand-text tabular-nums">
                      {formatBRL(c.totalRevenueCents)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Charts Row 2 */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Produtos Mais Vendidos */}
        <div className="surface-card rounded-2xl bg-white p-5">
          <h2 className="text-base font-semibold text-brand-text">Produtos Mais Vendidos</h2>
          <p className="mb-4 text-xs text-brand-text/60">Top itens por faturamento (30 dias)</p>
          {topProdData.length === 0 ? (
            <div className="flex h-64 items-center justify-center text-xs text-brand-text/50">
              Sem movimentação de vendas.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topProdData} layout="vertical" margin={{ left: 4, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F2EF" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 10 }} tickFormatter={(v) => `R$${v}`} />
                  <YAxis type="category" dataKey="shortName" width={120} tick={{ fontSize: 11, fill: '#303630' }} />
                  <Tooltip
                    formatter={(val: unknown) => [formatBRL(Math.round(Number(val) * 100)), 'Receita']}
                    contentStyle={{ borderRadius: 12, fontSize: 12 }}
                  />
                  <Bar dataKey="faturamento" fill={branding.primaryColor} radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Evolução do Faturamento */}
        <div className="surface-card rounded-2xl bg-white p-5">
          <h2 className="text-base font-semibold text-brand-text">Evolução do Faturamento</h2>
          <p className="mb-4 text-xs text-brand-text/60">Tendência dos últimos 6 meses</p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F2EF" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `R$${v}`} />
                <Tooltip
                  formatter={(val: unknown) => [formatBRL(Math.round(Number(val) * 100)), 'Faturamento']}
                  contentStyle={{ borderRadius: 12, fontSize: 12 }}
                />
                <Line
                  type="monotone"
                  dataKey="faturamento"
                  stroke={branding.primaryColor}
                  strokeWidth={3}
                  dot={{ r: 4, fill: branding.primaryColor }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Desempenho Mensal */}
        <div className="surface-card rounded-2xl bg-white p-5">
          <h2 className="text-base font-semibold text-brand-text">Desempenho Mensal</h2>
          <p className="mb-4 text-xs text-brand-text/60">Faturamento, Lucro Bruto e Despesas</p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F2EF" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `R$${v}`} />
                <Tooltip
                  formatter={(val: unknown, name: unknown) => [
                    formatBRL(Math.round(Number(val) * 100)),
                    name === 'faturamento'
                      ? 'Faturamento'
                      : name === 'lucroBruto'
                        ? 'Lucro Bruto Est.'
                        : 'Despesas',
                  ]}
                  contentStyle={{ borderRadius: 12, fontSize: 12 }}
                />
                <Legend
                  formatter={(v) =>
                    v === 'faturamento' ? 'Receita' : v === 'lucroBruto' ? 'Lucro Bruto' : 'Despesas'
                  }
                />
                <Bar dataKey="faturamento" fill={branding.primaryColor} radius={[4, 4, 0, 0]} />
                <Bar dataKey="lucroBruto" fill={branding.secondaryColor} radius={[4, 4, 0, 0]} />
                <Bar dataKey="despesas" fill="#B86A38" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

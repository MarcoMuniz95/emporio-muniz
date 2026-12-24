import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle,
  DollarSign,
  Plus,
  Search,
  TrendingUp,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  addDaysISODate,
  formatBRL,
  formatDateBR,
  parseCurrencyInputToCents,
  todayISODateSP,
} from '@shared/formatters';
import type { FinancialCategory, FinancialEntry } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { KpiCard } from '@/components/ui/KpiCard';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

interface FinancialSummaryPayload {
  period: { startDate: string; endDate: string };
  indicators: {
    faturamentoCents: number;
    cmvCents: number;
    lucroBrutoEstimadoCents: number;
    despesasOperacionaisCents: number;
    totalDespesasLancadasCents: number;
    resultadoOperacionalCents: number;
    fluxoCaixaEntradasCents: number;
    fluxoCaixaSaidasCents: number;
    fluxoCaixaSaldoCents: number;
    salesCount: number;
  };
  pending: {
    payablesPendingCents: number;
    payablesOverdueCents: number;
    receivablesPendingCents: number;
    receivablesOverdueCents: number;
    payablesDueSoonCount: number;
  };
  expensesByCategory: Array<{
    categoryId: number;
    categoryName: string;
    color: string;
    totalCents: number;
  }>;
  cashFlowSeries: Array<{
    date: string;
    label: string;
    inflowCents: number;
    outflowCents: number;
    netCents: number;
    accumulatedCents: number;
  }>;
  monthlyComparison: Array<{ ym: string; receitasCents: number; despesasCents: number }>;
}

export function FinancialPage() {
  const { hasPermission } = useAuth();
  const { branding } = useBranding();
  const { toast } = useToast();
  const canManage = hasPermission('financial.manage');

  const today = todayISODateSP();
  const [tab, setTab] = useState<'visao' | 'pagar' | 'receber' | 'categorias'>('visao');
  const [startDate, setStartDate] = useState(addDaysISODate(today, -30));
  const [endDate, setEndDate] = useState(today);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [summary, setSummary] = useState<FinancialSummaryPayload | null>(null);
  const [entries, setEntries] = useState<FinancialEntry[]>([]);
  const [categories, setCategories] = useState<FinancialCategory[]>([]);
  const [loading, setLoading] = useState(true);

  // Entry modal
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [savingEntry, setSavingEntry] = useState(false);
  const [entryForm, setEntryForm] = useState({
    entryType: 'PAGAR' as 'PAGAR' | 'RECEBER',
    title: '',
    description: '',
    categoryId: '',
    amountReais: '0,00',
    dueDate: today,
    paymentMethod: 'PIX',
    alreadySettled: false,
  });

  // Category modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<'DESPESA' | 'RECEITA'>('DESPESA');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const entryTypeParam =
        tab === 'pagar' ? 'PAGAR' : tab === 'receber' ? 'RECEBER' : 'ALL';
      const eParams = new URLSearchParams({ entryType: entryTypeParam, status: statusFilter });
      if (search) eParams.set('search', search);

      const [sumRes, entRes, catRes] = await Promise.all([
        apiFetch<FinancialSummaryPayload>(
          `/api/financial/summary?startDate=${startDate}&endDate=${endDate}`,
        ),
        apiFetch<{ entries: FinancialEntry[] }>(`/api/financial/entries?${eParams.toString()}`),
        apiFetch<{ categories: FinancialCategory[] }>('/api/financial/categories'),
      ]);
      setSummary(sumRes);
      setEntries(entRes.entries);
      setCategories(catRes.categories);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar módulo financeiro',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [tab, startDate, endDate, statusFilter, search, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openNewEntry = (entryType: 'PAGAR' | 'RECEBER') => {
    const defaultCat = categories.find((c) =>
      entryType === 'PAGAR' ? c.type === 'DESPESA' : c.type === 'RECEITA',
    );
    setEntryForm({
      entryType,
      title: '',
      description: '',
      categoryId: String(defaultCat?.id ?? categories[0]?.id ?? ''),
      amountReais: '0,00',
      dueDate: today,
      paymentMethod: 'PIX',
      alreadySettled: false,
    });
    setEntryModalOpen(true);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEntry(true);
    try {
      await apiFetch('/api/financial/entries', {
        method: 'POST',
        body: JSON.stringify({
          entryType: entryForm.entryType,
          title: entryForm.title,
          description: entryForm.description || null,
          categoryId: Number(entryForm.categoryId),
          amountCents: parseCurrencyInputToCents(entryForm.amountReais),
          dueDate: entryForm.dueDate,
          paymentMethod: entryForm.paymentMethod || null,
          alreadySettled: entryForm.alreadySettled,
        }),
      });
      toast({ title: 'Lançamento financeiro registrado' });
      setEntryModalOpen(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar lançamento',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingEntry(false);
    }
  };

  const handleSettle = async (entry: FinancialEntry) => {
    try {
      await apiFetch(`/api/financial/entries/${entry.id}/settle`, {
        method: 'POST',
        body: JSON.stringify({ paymentMethod: entry.paymentMethod || 'PIX' }),
      });
      toast({
        title: entry.entryType === 'PAGAR' ? 'Conta marcada como paga' : 'Conta marcada como recebida',
      });
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao liquidar título',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCancelEntry = async (entry: FinancialEntry) => {
    try {
      await apiFetch(`/api/financial/entries/${entry.id}/cancel`, { method: 'POST' });
      toast({ title: 'Lançamento cancelado' });
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao cancelar',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/financial/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName, type: catType }),
      });
      toast({ title: 'Categoria financeira criada' });
      setCatModalOpen(false);
      setCatName('');
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao criar categoria',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const cashFlowChart = (summary?.cashFlowSeries ?? []).map((c) => ({
    ...c,
    entradas: c.inflowCents / 100,
    saidas: c.outflowCents / 100,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gestão Financeira & Fluxo de Caixa"
        subtitle="Separação clara entre faturamento, lucro bruto estimado, resultado e fluxo de caixa realizado."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="surface-card flex flex-wrap gap-1 rounded-xl bg-white p-1">
              {[
                { id: 'visao', label: 'Visão & Fluxo' },
                { id: 'pagar', label: 'Contas a Pagar' },
                { id: 'receber', label: 'Contas a Receber' },
                { id: 'categorias', label: 'Categorias' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id as typeof tab)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    tab === t.id ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => openNewEntry('PAGAR')}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 ps-3 pe-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Despesa / Pagar
                </button>
                <button
                  type="button"
                  onClick={() => openNewEntry('RECEBER')}
                  className="inline-flex items-center gap-1 rounded-xl bg-brand-primary ps-3 pe-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Receita / Receber
                </button>
              </>
            )}
          </div>
        }
      />

      {tab === 'visao' && summary && (
        <div className="space-y-6">
          {/* Period picker */}
          <div className="surface-card flex flex-wrap items-center gap-3 rounded-2xl bg-white p-4">
            <span className="text-xs font-semibold uppercase text-brand-text/70">Período de Análise:</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-xl border border-brand-text/15 px-3 py-1.5 text-sm"
            />
            <span className="text-xs text-brand-text/60">até</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-xl border border-brand-text/15 px-3 py-1.5 text-sm"
            />
          </div>

          {/* Distinct Separation of Faturamento, Lucro Bruto, Resultado, and Fluxo de Caixa */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              title="Faturamento (Vendas)"
              value={formatBRL(summary.indicators.faturamentoCents)}
              subtitle={`${summary.indicators.salesCount} venda(s) concluída(s) — Competência`}
              icon={DollarSign}
              tone="forest"
            />
            <KpiCard
              title="Lucro Bruto Estimado"
              value={formatBRL(summary.indicators.lucroBrutoEstimadoCents)}
              subtitle={`CMV: ${formatBRL(summary.indicators.cmvCents)}`}
              icon={TrendingUp}
              tone="olive"
            />
            <KpiCard
              title="Resultado Financeiro"
              value={formatBRL(summary.indicators.resultadoOperacionalCents)}
              subtitle={`Despesas operacionais: ${formatBRL(summary.indicators.despesasOperacionaisCents)}`}
              icon={Wallet}
              tone={summary.indicators.resultadoOperacionalCents >= 0 ? 'forest' : 'danger'}
            />
            <KpiCard
              title="Fluxo de Caixa Realizado"
              value={formatBRL(summary.indicators.fluxoCaixaSaldoCents)}
              subtitle={`Entradas ${formatBRL(summary.indicators.fluxoCaixaEntradasCents)} − Saídas ${formatBRL(summary.indicators.fluxoCaixaSaidasCents)}`}
              icon={ArrowUpRight}
              tone={summary.indicators.fluxoCaixaSaldoCents >= 0 ? 'olive' : 'danger'}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="surface-card flex items-center justify-between rounded-2xl bg-white p-5">
              <div>
                <p className="text-xs font-semibold uppercase text-brand-text/60">Contas a Pagar em Aberto</p>
                <p className="mt-1 text-2xl font-bold text-brand-text tabular-nums">
                  {formatBRL(summary.pending.payablesPendingCents)}
                </p>
                <p className="mt-1 text-xs text-red-700">
                  Vencidas: {formatBRL(summary.pending.payablesOverdueCents)} • Vencem em 7d: {summary.pending.payablesDueSoonCount}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('pagar')}
                className="rounded-xl bg-brand-muted px-3.5 py-2 text-xs font-semibold text-brand-text hover:bg-[#E5E7E2]"
              >
                Gerenciar
              </button>
            </div>

            <div className="surface-card flex items-center justify-between rounded-2xl bg-white p-5">
              <div>
                <p className="text-xs font-semibold uppercase text-brand-text/60">Contas a Receber em Aberto</p>
                <p className="mt-1 text-2xl font-bold text-brand-primary tabular-nums">
                  {formatBRL(summary.pending.receivablesPendingCents)}
                </p>
                <p className="mt-1 text-xs text-amber-700">
                  Vencidas: {formatBRL(summary.pending.receivablesOverdueCents)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTab('receber')}
                className="rounded-xl bg-brand-muted px-3.5 py-2 text-xs font-semibold text-brand-text hover:bg-[#E5E7E2]"
              >
                Gerenciar
              </button>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="surface-card rounded-2xl bg-white p-5 lg:col-span-2">
              <h3 className="text-base font-semibold text-brand-text">Fluxo de Caixa Diário (Realizado)</h3>
              <p className="mb-4 text-xs text-brand-text/60">Entradas efetivas vs Saídas pagas</p>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cashFlowChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F2EF" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `R$${v}`} />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        formatBRL(Math.round(Number(val) * 100)),
                        name === 'entradas' ? 'Entradas' : 'Saídas',
                      ]}
                    />
                    <Legend formatter={(v) => (v === 'entradas' ? 'Entradas' : 'Saídas')} />
                    <Bar dataKey="entradas" fill={branding.primaryColor} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="saidas" fill="#B86A38" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="surface-card rounded-2xl bg-white p-5">
              <h3 className="text-base font-semibold text-brand-text">Despesas por Categoria</h3>
              <p className="mb-4 text-xs text-brand-text/60">No período selecionado</p>
              {summary.expensesByCategory.length === 0 ? (
                <p className="text-xs text-brand-text/60">Sem despesas lançadas no período.</p>
              ) : (
                <div className="space-y-3">
                  {summary.expensesByCategory.map((c) => (
                    <div key={c.categoryId} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-brand-text">{c.categoryName}</span>
                        <span className="font-semibold tabular-nums">{formatBRL(c.totalCents)}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-brand-muted">
                        <div
                          className="h-full rounded-full"
                          style={{
                            backgroundColor: c.color || '#71865A',
                            width: `${Math.min(
                              100,
                              Math.round(
                                (c.totalCents / Math.max(1, summary.indicators.totalDespesasLancadasCents)) * 100,
                              ),
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {(tab === 'pagar' || tab === 'receber') && (
        <div className="space-y-4">
          <div className="surface-card grid items-center gap-3 rounded-2xl bg-white p-4 sm:grid-cols-3">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar título ou descrição..."
                className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2 pe-3 ps-9 text-sm outline-none focus:border-brand-primary focus:bg-white"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">Todos os status</option>
              <option value="PENDENTE">Pendentes</option>
              <option value="VENCIDO">Vencidos</option>
              <option value={tab === 'pagar' ? 'PAGO' : 'RECEBIDO'}>
                {tab === 'pagar' ? 'Pagos' : 'Recebidos'}
              </option>
              <option value="CANCELADO">Cancelados</option>
            </select>
          </div>

          <div className="surface-card overflow-hidden rounded-2xl bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                  <tr>
                    <th className="px-4 py-3.5">Título / Origem</th>
                    <th className="px-4 py-3.5">Categoria</th>
                    <th className="px-4 py-3.5">Vencimento</th>
                    <th className="px-4 py-3.5 text-end">Valor</th>
                    <th className="px-4 py-3.5">Situação</th>
                    {canManage && <th className="px-4 py-3.5 text-end">Ações</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-muted">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs">
                        Carregando lançamentos...
                      </td>
                    </tr>
                  ) : entries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-xs text-brand-text/60">
                        Nenhum lançamento encontrado.
                      </td>
                    </tr>
                  ) : (
                    entries.map((e) => (
                      <tr key={e.id} className="hover:bg-brand-bg/40">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {e.entryType === 'PAGAR' ? (
                              <ArrowDownRight className="h-4 w-4 text-red-600" />
                            ) : (
                              <ArrowUpRight className="h-4 w-4 text-brand-primary" />
                            )}
                            <div>
                              <p className="font-semibold text-brand-text">
                                {e.title}
                                {e.isDemo && <Badge tone="warning" className="ms-1.5">Demo</Badge>}
                              </p>
                              <p className="text-xs text-brand-text/60">
                                {e.description || e.supplierName || e.customerName || '—'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs">{e.categoryName}</td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {formatDateBR(e.dueDate)}
                          {e.paidAt && (
                            <p className="text-[11px] text-brand-secondary">
                              Liquidado: {formatDateBR(e.paidAt)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-end font-bold tabular-nums">
                          {formatBRL(e.amountCents)}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={
                              e.isOverdue
                                ? 'danger'
                                : e.status === 'PAGO' || e.status === 'RECEBIDO'
                                  ? 'forest'
                                  : e.status === 'CANCELADO'
                                    ? 'neutral'
                                    : 'warning'
                            }
                          >
                            {e.isOverdue ? 'VENCIDO' : e.status}
                          </Badge>
                        </td>
                        {canManage && (
                          <td className="px-4 py-3 text-end">
                            {e.status === 'PENDENTE' && (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleSettle(e)}
                                  title={e.entryType === 'PAGAR' ? 'Marcar como Pago' : 'Marcar como Recebido'}
                                  className="inline-flex items-center gap-1 rounded-lg bg-brand-primary/10 px-2.5 py-1 text-xs font-semibold text-brand-primary hover:bg-brand-primary hover:text-white"
                                >
                                  <CheckCircle className="h-3.5 w-3.5" />
                                  {e.entryType === 'PAGAR' ? 'Pagar' : 'Receber'}
                                </button>
                                {!e.saleId && (
                                  <button
                                    type="button"
                                    onClick={() => void handleCancelEntry(e)}
                                    title="Cancelar título"
                                    className="rounded-lg p-1 text-brand-text/60 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <XCircle className="h-4 w-4" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'categorias' && (
        <div className="space-y-4">
          {canManage && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setCatModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Nova Categoria Financeira
              </button>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((c) => (
              <div
                key={c.id}
                className="surface-card flex items-center justify-between rounded-2xl bg-white p-4"
              >
                <div className="flex items-center gap-2.5">
                  <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: c.color }} />
                  <span className="font-semibold text-sm">{c.name}</span>
                </div>
                <Badge tone={c.type === 'RECEITA' ? 'forest' : 'warning'}>{c.type}</Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* New Financial Entry Modal */}
      <Modal
        open={entryModalOpen}
        onClose={() => setEntryModalOpen(false)}
        title={entryForm.entryType === 'PAGAR' ? 'Nova Conta a Pagar / Despesa' : 'Nova Conta a Receber / Receita'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Descrição / Título *</label>
            <input
              required
              value={entryForm.title}
              onChange={(e) => setEntryForm({ ...entryForm, title: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Categoria *</label>
              <select
                required
                value={entryForm.categoryId}
                onChange={(e) => setEntryForm({ ...entryForm, categoryId: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                {categories
                  .filter((c) =>
                    entryForm.entryType === 'PAGAR' ? c.type === 'DESPESA' : c.type === 'RECEITA',
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Valor (R$) *</label>
              <input
                required
                value={entryForm.amountReais}
                onChange={(e) => setEntryForm({ ...entryForm, amountReais: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Data de Vencimento *</label>
              <input
                type="date"
                required
                value={entryForm.dueDate}
                onChange={(e) => setEntryForm({ ...entryForm, dueDate: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Forma de Pagamento</label>
              <input
                value={entryForm.paymentMethod}
                onChange={(e) => setEntryForm({ ...entryForm, paymentMethod: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Observações</label>
            <input
              value={entryForm.description}
              onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-brand-bg p-3 text-xs font-medium text-brand-primary">
            <input
              type="checkbox"
              checked={entryForm.alreadySettled}
              onChange={(e) => setEntryForm({ ...entryForm, alreadySettled: e.target.checked })}
              className="h-4 w-4 accent-brand-primary"
            />
            <span>
              {entryForm.entryType === 'PAGAR'
                ? 'Já foi pago (registra saída imediata no Fluxo de Caixa)'
                : 'Já foi recebido (registra entrada imediata no Fluxo de Caixa)'}
            </span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEntryModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingEntry}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              {savingEntry ? 'Salvando...' : 'Confirmar Lançamento'}
            </button>
          </div>
        </form>
      </Modal>

      {/* New Financial Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title="Nova Categoria Financeira"
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleCreateCategory} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Nome *</label>
            <input
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Tipo</label>
            <select
              value={catType}
              onChange={(e) => setCatType(e.target.value as 'DESPESA' | 'RECEITA')}
              className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
            >
              <option value="DESPESA">Despesa</option>
              <option value="RECEITA">Receita</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCatModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              Criar
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

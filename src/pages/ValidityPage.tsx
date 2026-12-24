import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Plus, Search, Trash2 } from 'lucide-react';
import { formatDateBR, formatQty } from '@shared/formatters';
import type { Product, ProductBatch } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

const ALERT_BADGE_MAP: Record<string, { label: string; tone: BadgeTone }> = {
  VENCIDO: { label: 'Vencido', tone: 'danger' },
  CRITICO: { label: 'Crítico', tone: 'danger' },
  URGENTE: { label: 'Urgente', tone: 'warning' },
  ATENCAO: { label: 'Atenção', tone: 'warning' },
  PREVENTIVO: { label: 'Preventivo', tone: 'olive' },
  OK: { label: 'Regular', tone: 'forest' },
};

export function ValidityPage() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canManage = hasPermission('validity.manage');

  const [batches, setBatches] = useState<ProductBatch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [validityDays, setValidityDays] = useState<number[]>([30, 15, 7, 3]);
  const [summary, setSummary] = useState({
    vencidos: 0,
    criticos: 0,
    urgentes: 0,
    atencao: 0,
    preventivos: 0,
  });

  const [statusFilter, setStatusFilter] = useState('ATIVO');
  const [alertFilter, setAlertFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // New batch modal
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [savingBatch, setSavingBatch] = useState(false);
  const [batchForm, setBatchForm] = useState({
    productId: '',
    batchCode: '',
    manufactureDate: '',
    expiryDate: '',
    qty: '1',
    addToProductStock: true,
    notes: '',
  });

  // Discard modal
  const [discardTarget, setDiscardTarget] = useState<ProductBatch | null>(null);
  const [discardQty, setDiscardQty] = useState('');
  const [discardReason, setDiscardReason] = useState('Produto vencido / avariado');
  const [recordLoss, setRecordLoss] = useState(true);
  const [discarding, setDiscarding] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ status: statusFilter, alert: alertFilter });
      if (search) params.set('search', search);

      const [batchRes, prodRes] = await Promise.all([
        apiFetch<{
          batches: ProductBatch[];
          validityDays: number[];
          summary: typeof summary;
        }>(`/api/validity/batches?${params.toString()}`),
        apiFetch<{ products: Product[] }>('/api/products?status=ACTIVE'),
      ]);
      setBatches(batchRes.batches);
      setValidityDays(batchRes.validityDays);
      setSummary(batchRes.summary);
      setProducts(prodRes.products);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar controle de validade',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, alertFilter, search, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBatch(true);
    try {
      await apiFetch('/api/validity/batches', {
        method: 'POST',
        body: JSON.stringify({
          productId: Number(batchForm.productId),
          batchCode: batchForm.batchCode,
          manufactureDate: batchForm.manufactureDate || null,
          expiryDate: batchForm.expiryDate,
          qty: Number(batchForm.qty.replace(',', '.')),
          addToProductStock: batchForm.addToProductStock,
          notes: batchForm.notes || null,
        }),
      });
      toast({ title: 'Lote cadastrado com sucesso' });
      setBatchModalOpen(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao cadastrar lote',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingBatch(false);
    }
  };

  const handleDiscard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!discardTarget) return;
    setDiscarding(true);
    try {
      await apiFetch(`/api/validity/batches/${discardTarget.id}/discard`, {
        method: 'POST',
        body: JSON.stringify({
          qty: Number(discardQty.replace(',', '.')),
          reason: discardReason,
          recordFinancialLoss: recordLoss,
        }),
      });
      toast({ title: 'Descarte e baixa de estoque registrados' });
      setDiscardTarget(null);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao registrar descarte',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDiscarding(false);
    }
  };

  const sortedThresholds = [...validityDays].sort((a, b) => a - b);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Controle de Validade & Lotes"
        subtitle={`Perecíveis com alocação FEFO automática no PDV e alertas em ${validityDays.join(', ')} dias.`}
        actions={
          canManage && (
            <button
              type="button"
              onClick={() => {
                setBatchForm({
                  productId: String(products.find((p) => p.isPerishable)?.id ?? products[0]?.id ?? ''),
                  batchCode: `L-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
                  manufactureDate: '',
                  expiryDate: '',
                  qty: '1',
                  addToProductStock: true,
                  notes: '',
                });
                setBatchModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
            >
              <Plus className="h-4 w-4" />
              Cadastrar Lote
            </button>
          )
        }
      />

      {/* Alert buckets */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { key: 'VENCIDO', label: 'Vencidos', count: summary.vencidos, cls: 'border-red-300 bg-red-50 text-red-900' },
          { key: 'CRITICO', label: `Até ${sortedThresholds[0] ?? 3} dias`, count: summary.criticos, cls: 'border-red-200 bg-red-50/60 text-red-800' },
          { key: 'URGENTE', label: `Até ${sortedThresholds[1] ?? 7} dias`, count: summary.urgentes, cls: 'border-amber-300 bg-amber-50 text-amber-900' },
          { key: 'ATENCAO', label: `Até ${sortedThresholds[2] ?? 15} dias`, count: summary.atencao, cls: 'border-amber-200 bg-amber-50/50 text-amber-800' },
          { key: 'PREVENTIVO', label: `Até ${sortedThresholds[3] ?? 30} dias`, count: summary.preventivos, cls: 'border-brand-secondary/30 bg-brand-bg text-brand-primary' },
        ].map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setAlertFilter((prev) => (prev === card.key ? 'ALL' : card.key))}
            className={`rounded-2xl border p-4 text-start transition hover:shadow-sm ${card.cls} ${
              alertFilter === card.key ? 'ring-2 ring-brand-primary' : ''
            }`}
          >
            <p className="text-xs font-semibold uppercase tracking-wide opacity-80">{card.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{card.count}</p>
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="surface-card grid items-center gap-3 rounded-2xl bg-white p-4 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto ou código do lote..."
            className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2 pe-3 ps-9 text-sm outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
        >
          <option value="ATIVO">Lotes ativos</option>
          <option value="ESGOTADO">Lotes esgotados</option>
          <option value="DESCARTADO">Lotes descartados</option>
          <option value="ALL">Todos os status</option>
        </select>
        <select
          value={alertFilter}
          onChange={(e) => setAlertFilter(e.target.value)}
          className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
        >
          <option value="ALL">Todos os níveis de validade</option>
          <option value="EXPIRING">Somente vencidos ou em alerta</option>
          <option value="VENCIDO">Somente vencidos</option>
          <option value="CRITICO">Crítico</option>
          <option value="URGENTE">Urgente</option>
          <option value="ATENCAO">Atenção</option>
          <option value="PREVENTIVO">Preventivo</option>
        </select>
      </div>

      {/* Table */}
      <div className="surface-card overflow-hidden rounded-2xl bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
              <tr>
                <th className="px-4 py-3.5">Lote</th>
                <th className="px-4 py-3.5">Produto</th>
                <th className="px-4 py-3.5">Fabricação</th>
                <th className="px-4 py-3.5">Validade</th>
                <th className="px-4 py-3.5 text-end">Saldo Lote</th>
                <th className="px-4 py-3.5">Situação</th>
                {canManage && <th className="px-4 py-3.5 text-end">Ação</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-muted">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs">
                    Carregando lotes...
                  </td>
                </tr>
              ) : batches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-brand-text/60">
                    Nenhum lote encontrado para os filtros aplicados.
                  </td>
                </tr>
              ) : (
                batches.map((b) => {
                  const badge = ALERT_BADGE_MAP[b.alertLevel ?? 'OK'] ?? ALERT_BADGE_MAP.OK;
                  return (
                    <tr key={b.id} className="hover:bg-brand-bg/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          <CalendarClock className="h-4 w-4 shrink-0 text-brand-secondary" />
                          <span className="font-mono text-xs font-semibold">{b.batchCode}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-brand-text">{b.productName}</p>
                        <p className="text-xs text-brand-text/60">{b.supplierName || b.productInternalCode}</p>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {formatDateBR(b.manufactureDate)}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold tabular-nums">
                        {formatDateBR(b.expiryDate)}
                        {b.status === 'ATIVO' && b.daysUntilExpiry !== undefined && (
                          <span className="ms-1.5 text-[11px] font-normal text-brand-text/65">
                            ({b.daysUntilExpiry < 0 ? `${Math.abs(b.daysUntilExpiry)}d atrás` : `em ${b.daysUntilExpiry}d`})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-end font-semibold tabular-nums">
                        {formatQty(b.currentQty)} / {formatQty(b.initialQty)} {b.productUnit}
                      </td>
                      <td className="px-4 py-3">
                        {b.status === 'ATIVO' ? (
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        ) : (
                          <Badge tone={b.status === 'DESCARTADO' ? 'danger' : 'neutral'}>{b.status}</Badge>
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-end">
                          {b.status === 'ATIVO' && b.currentQty > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setDiscardTarget(b);
                                setDiscardQty(String(b.currentQty));
                                setDiscardReason(
                                  (b.daysUntilExpiry ?? 0) < 0
                                    ? 'Descarte por vencimento'
                                    : 'Descarte por avaria / perda de qualidade',
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Descartar
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Batch Modal */}
      <Modal
        open={batchModalOpen}
        onClose={() => setBatchModalOpen(false)}
        title="Cadastrar Novo Lote"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreateBatch} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Produto *</label>
            <select
              required
              value={batchForm.productId}
              onChange={(e) => setBatchForm({ ...batchForm, productId: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.unit})
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Código do Lote *</label>
              <input
                required
                value={batchForm.batchCode}
                onChange={(e) => setBatchForm({ ...batchForm, batchCode: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Quantidade *</label>
              <input
                required
                type="number"
                step="0.001"
                min="0.001"
                value={batchForm.qty}
                onChange={(e) => setBatchForm({ ...batchForm, qty: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Data de Fabricação</label>
              <input
                type="date"
                value={batchForm.manufactureDate}
                onChange={(e) => setBatchForm({ ...batchForm, manufactureDate: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Data de Validade *</label>
              <input
                required
                type="date"
                value={batchForm.expiryDate}
                onChange={(e) => setBatchForm({ ...batchForm, expiryDate: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-brand-bg/70 p-3 text-xs font-medium">
            <input
              type="checkbox"
              checked={batchForm.addToProductStock}
              onChange={(e) => setBatchForm({ ...batchForm, addToProductStock: e.target.checked })}
              className="h-4 w-4 accent-brand-primary"
            />
            <span>Somar esta quantidade ao estoque geral do produto (gera movimentação de Entrada)</span>
          </label>
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Observações</label>
            <input
              value={batchForm.notes}
              onChange={(e) => setBatchForm({ ...batchForm, notes: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBatchModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingBatch}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              {savingBatch ? 'Salvando...' : 'Salvar Lote'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Discard Modal */}
      <Modal
        open={Boolean(discardTarget)}
        onClose={() => setDiscardTarget(null)}
        title="Registrar Descarte / Perda de Lote"
        subtitle={`${discardTarget?.productName} • Lote ${discardTarget?.batchCode}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleDiscard} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">
              Quantidade Descartada (máx: {formatQty(discardTarget?.currentQty)})
            </label>
            <input
              required
              type="number"
              step="0.001"
              min="0.001"
              max={discardTarget?.currentQty}
              value={discardQty}
              onChange={(e) => setDiscardQty(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Motivo do Descarte *</label>
            <input
              required
              minLength={3}
              value={discardReason}
              onChange={(e) => setDiscardReason(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-red-50 p-3 text-xs font-medium text-red-900">
            <input
              type="checkbox"
              checked={recordLoss}
              onChange={(e) => setRecordLoss(e.target.checked)}
              className="h-4 w-4 accent-red-700"
            />
            <span>Registrar custo perdido no módulo Financeiro (Perdas e Descartes)</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDiscardTarget(null)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={discarding}
              className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
            >
              {discarding ? 'Registrando...' : 'Confirmar Descarte'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

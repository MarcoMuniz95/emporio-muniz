import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  CheckSquare,
  ClipboardList,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { STOCK_MOVEMENT_LABELS } from '@shared/constants';
import { formatBRL, formatDateTimeBR, formatQty } from '@shared/formatters';
import type { Category, Product, StockMovement } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

interface StockAlertRow {
  id: number;
  name: string;
  internalCode: string;
  unit: string;
  stockQty: number;
  minStock: number;
  maxStock: number;
  costCents: number;
  categoryName: string;
  supplierName: string | null;
  suggestedOrderQty: number;
}

interface InventoryRow {
  id: number;
  title: string;
  status: string;
  notes: string | null;
  createdAt: string;
  finalizedAt: string | null;
  createdByName: string;
  finalizedByName: string | null;
  itemsCount: number;
}

interface InventoryDetailItem {
  id: number;
  productId: number;
  productName: string;
  internalCode: string;
  unit: string;
  expectedQty: number;
  countedQty: number;
  differenceQty: number;
  applied: boolean;
}

export function StockPage() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canManage = hasPermission('stock.manage');

  const [tab, setTab] = useState<'visao' | 'movimentos' | 'inventario'>('visao');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [alerts, setAlerts] = useState<StockAlertRow[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [inventories, setInventories] = useState<InventoryRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters for movements
  const [filterProductId, setFilterProductId] = useState('');
  const [filterType, setFilterType] = useState('');

  // Movement modal
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [savingMove, setSavingMove] = useState(false);
  const [moveForm, setMoveForm] = useState<{
    productId: string;
    type: 'ENTRADA' | 'SAIDA' | 'AJUSTE' | 'PERDA';
    adjustDirection: 'ADD' | 'SUBTRACT';
    qty: string;
    reason: string;
    createBatch: boolean;
    batchCode: string;
    expiryDate: string;
    recordFinancialLoss: boolean;
  }>({
    productId: '',
    type: 'ENTRADA',
    adjustDirection: 'ADD',
    qty: '1',
    reason: '',
    createBatch: false,
    batchCode: '',
    expiryDate: '',
    recordFinancialLoss: true,
  });

  // Inventory state
  const [newInvModalOpen, setNewInvModalOpen] = useState(false);
  const [invTitle, setInvTitle] = useState('');
  const [invCatId, setInvCatId] = useState('');
  const [activeInventory, setActiveInventory] = useState<InventoryRow | null>(null);
  const [invItems, setInvItems] = useState<InventoryDetailItem[]>([]);
  const [savingInv, setSavingInv] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const mParams = new URLSearchParams();
      if (filterProductId) mParams.set('productId', filterProductId);
      if (filterType) mParams.set('type', filterType);

      const [prodRes, catRes, alertsRes, movRes, invRes] = await Promise.all([
        apiFetch<{ products: Product[] }>('/api/products'),
        apiFetch<{ categories: Category[] }>('/api/products/categories'),
        apiFetch<{ alerts: StockAlertRow[] }>('/api/stock/alerts'),
        apiFetch<{ movements: StockMovement[] }>(`/api/stock/movements?${mParams.toString()}`),
        apiFetch<{ inventories: InventoryRow[] }>('/api/stock/inventories'),
      ]);
      setProducts(prodRes.products);
      setCategories(catRes.categories);
      setAlerts(alertsRes.alerts);
      setMovements(movRes.movements);
      setInventories(invRes.inventories);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar estoque',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [filterProductId, filterType, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openMovement = (type: 'ENTRADA' | 'SAIDA' | 'AJUSTE' | 'PERDA', preselectProductId?: number) => {
    const firstProd = preselectProductId ?? products[0]?.id ?? '';
    setMoveForm({
      productId: String(firstProd),
      type,
      adjustDirection: 'ADD',
      qty: '1',
      reason: '',
      createBatch: false,
      batchCode: '',
      expiryDate: '',
      recordFinancialLoss: type === 'PERDA',
    });
    setMoveModalOpen(true);
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMove(true);
    try {
      const payload = {
        productId: Number(moveForm.productId),
        type: moveForm.type,
        adjustDirection: moveForm.adjustDirection,
        qty: Number(moveForm.qty.replace(',', '.')),
        reason: moveForm.reason,
        idempotencyKey: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        newBatch:
          moveForm.type === 'ENTRADA' && moveForm.createBatch
            ? { batchCode: moveForm.batchCode, expiryDate: moveForm.expiryDate }
            : null,
        recordFinancialLoss: moveForm.type === 'PERDA' ? moveForm.recordFinancialLoss : false,
      };
      await apiFetch('/api/stock/movements', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast({ title: 'Movimentação registrada com sucesso' });
      setMoveModalOpen(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Falha na movimentação',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingMove(false);
    }
  };

  const handleCreateInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingInv(true);
    try {
      const res = await apiFetch<{ id: number }>('/api/stock/inventories', {
        method: 'POST',
        body: JSON.stringify({
          title: invTitle,
          categoryId: invCatId ? Number(invCatId) : null,
        }),
      });
      setNewInvModalOpen(false);
      setInvTitle('');
      await loadData();
      await openInventoryDetail(res.id);
      toast({ title: 'Inventário iniciado' });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao iniciar inventário',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingInv(false);
    }
  };

  const openInventoryDetail = async (id: number) => {
    try {
      const res = await apiFetch<{ inventory: InventoryRow; items: InventoryDetailItem[] }>(
        `/api/stock/inventories/${id}`,
      );
      setActiveInventory(res.inventory);
      setInvItems(res.items);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao abrir inventário',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSaveInventoryCounts = async (finalize: boolean) => {
    if (!activeInventory) return;
    setSavingInv(true);
    try {
      await apiFetch(`/api/stock/inventories/${activeInventory.id}/items`, {
        method: 'PUT',
        body: JSON.stringify({
          items: invItems.map((i) => ({ productId: i.productId, countedQty: i.countedQty })),
        }),
      });
      if (finalize) {
        const res = await apiFetch<{ adjustedCount: number }>(
          `/api/stock/inventories/${activeInventory.id}/finalize`,
          { method: 'POST' },
        );
        toast({
          title: 'Inventário finalizado',
          description: `${res.adjustedCount} produto(s) ajustado(s) no estoque.`,
        });
      } else {
        toast({ title: 'Contagens salvas' });
      }
      await loadData();
      await openInventoryDetail(activeInventory.id);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar inventário',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingInv(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Controle de Estoque & Inventário"
        subtitle="Entradas, saídas, ajustes manuais, alertas de reposição, perdas e inventário físico."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="surface-card flex flex-wrap gap-1 rounded-xl bg-white p-1">
              {[
                { id: 'visao', label: `Reposição (${alerts.length})` },
                { id: 'movimentos', label: 'Movimentações' },
                { id: 'inventario', label: 'Inventário' },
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
                  onClick={() => openMovement('ENTRADA')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3 pe-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
                >
                  <ArrowUpCircle className="h-4 w-4" />
                  Entrada
                </button>
                <button
                  type="button"
                  onClick={() => openMovement('SAIDA')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white ps-3 pe-3.5 py-2 text-xs font-semibold text-brand-text hover:bg-brand-muted"
                >
                  <ArrowDownCircle className="h-4 w-4" />
                  Saída
                </button>
                <button
                  type="button"
                  onClick={() => openMovement('AJUSTE')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white ps-3 pe-3.5 py-2 text-xs font-semibold text-brand-text hover:bg-brand-muted"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Ajuste
                </button>
                <button
                  type="button"
                  onClick={() => openMovement('PERDA')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 ps-3 pe-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Perda
                </button>
              </>
            )}
          </div>
        }
      />

      {tab === 'visao' && (
        <div className="space-y-6">
          {/* Alertas de Reposição */}
          <div className="surface-card overflow-hidden rounded-2xl bg-white">
            <div className="flex items-center justify-between border-b border-brand-muted px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-brand-text">Alertas de Reposição (Estoque Mínimo)</h2>
                <p className="text-xs text-brand-text/60">
                  Produtos com saldo igual ou abaixo do mínimo configurado
                </p>
              </div>
              <Badge tone={alerts.length > 0 ? 'warning' : 'olive'}>
                {alerts.length} item(ns) para repor
              </Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                  <tr>
                    <th className="px-4 py-3">Produto</th>
                    <th className="px-4 py-3">Categoria / Fornecedor</th>
                    <th className="px-4 py-3 text-end">Saldo Atual</th>
                    <th className="px-4 py-3 text-end">Mín / Máx</th>
                    <th className="px-4 py-3 text-end">Sugestão Compra</th>
                    {canManage && <th className="px-4 py-3 text-end">Ação</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-muted">
                  {alerts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-sm text-brand-text/60">
                        Nenhum produto abaixo do estoque mínimo.
                      </td>
                    </tr>
                  ) : (
                    alerts.map((a) => (
                      <tr key={a.id} className="hover:bg-brand-bg/40">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-brand-text">{a.name}</p>
                          <p className="text-xs text-brand-text/60">{a.internalCode}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-brand-text/75">
                          <p>{a.categoryName}</p>
                          <p className="text-brand-text/55">{a.supplierName || 'Sem fornecedor'}</p>
                        </td>
                        <td className="px-4 py-3 text-end">
                          <Badge tone={a.stockQty === 0 ? 'danger' : 'warning'}>
                            {formatQty(a.stockQty)} {a.unit}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-end text-xs tabular-nums text-brand-text/75">
                          {formatQty(a.minStock)} / {formatQty(a.maxStock)} {a.unit}
                        </td>
                        <td className="px-4 py-3 text-end text-xs font-semibold tabular-nums text-brand-primary">
                          +{formatQty(a.suggestedOrderQty)} {a.unit} ({formatBRL(Math.round(a.suggestedOrderQty * a.costCents))})
                        </td>
                        {canManage && (
                          <td className="px-4 py-3 text-end">
                            <button
                              type="button"
                              onClick={() => openMovement('ENTRADA', a.id)}
                              className="rounded-lg bg-brand-primary/10 px-3 py-1.5 text-xs font-semibold text-brand-primary hover:bg-brand-primary hover:text-white"
                            >
                              Registrar Entrada
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Full Stock Position */}
          <div className="surface-card overflow-hidden rounded-2xl bg-white">
            <div className="border-b border-brand-muted px-5 py-4">
              <h2 className="text-base font-semibold text-brand-text">Posição Atual de Estoque</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                  <tr>
                    <th className="px-4 py-3">Produto</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3 text-end">Saldo</th>
                    <th className="px-4 py-3 text-end">Mínimo</th>
                    <th className="px-4 py-3 text-end">Máximo</th>
                    <th className="px-4 py-3 text-end">Valor em Custo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-muted">
                  {products.map((p) => (
                    <tr key={p.id} className="hover:bg-brand-bg/40">
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-brand-text">{p.name}</p>
                        <p className="text-xs text-brand-text/55">{p.internalCode}</p>
                      </td>
                      <td className="px-4 py-2.5 text-xs">{p.categoryName}</td>
                      <td className="px-4 py-2.5 text-end font-semibold tabular-nums">
                        {formatQty(p.stockQty)} {p.unit}
                      </td>
                      <td className="px-4 py-2.5 text-end text-xs tabular-nums text-brand-text/65">
                        {formatQty(p.minStock)}
                      </td>
                      <td className="px-4 py-2.5 text-end text-xs tabular-nums text-brand-text/65">
                        {formatQty(p.maxStock)}
                      </td>
                      <td className="px-4 py-2.5 text-end text-xs font-medium tabular-nums">
                        {formatBRL(Math.round(p.stockQty * p.costCents))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'movimentos' && (
        <div className="space-y-4">
          <div className="surface-card grid gap-3 rounded-2xl bg-white p-4 sm:grid-cols-2">
            <select
              value={filterProductId}
              onChange={(e) => setFilterProductId(e.target.value)}
              className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              <option value="">Todos os produtos</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.internalCode})
                </option>
              ))}
            </select>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              <option value="">Todos os tipos de movimentação</option>
              {Object.entries(STOCK_MOVEMENT_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="surface-card overflow-hidden rounded-2xl bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                  <tr>
                    <th className="px-4 py-3">Data / Hora</th>
                    <th className="px-4 py-3">Produto</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3 text-end">Qtd.</th>
                    <th className="px-4 py-3 text-end">Saldo (Antes → Depois)</th>
                    <th className="px-4 py-3">Motivo</th>
                    <th className="px-4 py-3">Responsável</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-muted">
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-xs">
                        Carregando movimentações...
                      </td>
                    </tr>
                  ) : movements.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-xs text-brand-text/60">
                        Nenhuma movimentação encontrada.
                      </td>
                    </tr>
                  ) : (
                    movements.map((m) => (
                      <tr key={m.id} className="hover:bg-brand-bg/40">
                        <td className="px-4 py-3 text-xs tabular-nums text-brand-text/75">
                          {formatDateTimeBR(m.createdAt)}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-brand-text">{m.productName}</p>
                          {m.batchCode && (
                            <p className="text-[11px] text-brand-secondary">Lote: {m.batchCode}</p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={
                              m.qtyDelta > 0
                                ? 'forest'
                                : m.type === 'PERDA'
                                  ? 'danger'
                                  : 'neutral'
                            }
                          >
                            {STOCK_MOVEMENT_LABELS[m.type] ?? m.type}
                          </Badge>
                        </td>
                        <td
                          className={`px-4 py-3 text-end font-semibold tabular-nums ${
                            m.qtyDelta >= 0 ? 'text-brand-primary' : 'text-red-700'
                          }`}
                        >
                          {m.qtyDelta >= 0 ? '+' : ''}
                          {formatQty(m.qtyDelta)} {m.productUnit}
                        </td>
                        <td className="px-4 py-3 text-end text-xs tabular-nums text-brand-text/75">
                          {formatQty(m.qtyBefore)} → <strong>{formatQty(m.qtyAfter)}</strong>
                        </td>
                        <td className="px-4 py-3 text-xs text-brand-text/80">{m.reason}</td>
                        <td className="px-4 py-3 text-xs text-brand-text/75">{m.userName}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'inventario' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="surface-card rounded-2xl bg-white p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-brand-text">Sessões de Inventário</h2>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setNewInvModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-brand-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-primary-hover"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Novo
                </button>
              )}
            </div>
            {inventories.length === 0 ? (
              <p className="text-xs text-brand-text/60">Nenhum inventário realizado ainda.</p>
            ) : (
              <div className="space-y-2.5">
                {inventories.map((inv) => (
                  <button
                    key={inv.id}
                    type="button"
                    onClick={() => void openInventoryDetail(inv.id)}
                    className={`w-full rounded-xl border p-3 text-start transition ${
                      activeInventory?.id === inv.id
                        ? 'border-brand-primary bg-brand-bg'
                        : 'border-brand-muted hover:bg-brand-muted/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-sm text-brand-text">{inv.title}</p>
                      <Badge tone={inv.status === 'FINALIZADO' ? 'forest' : 'warning'}>
                        {inv.status}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-brand-text/65">
                      {inv.itemsCount} item(ns) • {formatDateTimeBR(inv.createdAt)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="surface-card rounded-2xl bg-white p-5 lg:col-span-2">
            {!activeInventory ? (
              <div className="flex h-64 flex-col items-center justify-center text-center text-sm text-brand-text/60">
                <ClipboardList className="mb-2 h-8 w-8 text-brand-secondary" />
                Selecione uma sessão de inventário ou clique em "Novo" para iniciar uma contagem física.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-muted pb-3">
                  <div>
                    <h3 className="text-base font-semibold text-brand-text">{activeInventory.title}</h3>
                    <p className="text-xs text-brand-text/60">
                      Criado por {activeInventory.createdByName} em {formatDateTimeBR(activeInventory.createdAt)}
                    </p>
                  </div>
                  {activeInventory.status === 'ABERTO' && canManage && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={savingInv}
                        onClick={() => void handleSaveInventoryCounts(false)}
                        className="rounded-xl border border-brand-text/15 px-3.5 py-2 text-xs font-semibold hover:bg-brand-muted"
                      >
                        Salvar Contagem
                      </button>
                      <button
                        type="button"
                        disabled={savingInv}
                        onClick={() => void handleSaveInventoryCounts(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
                      >
                        <CheckSquare className="h-3.5 w-3.5" />
                        Finalizar e Aplicar Ajustes
                      </button>
                    </div>
                  )}
                </div>

                <div className="max-h-[420px] overflow-y-auto overscroll-contain">
                  <table className="w-full text-start text-sm">
                    <thead className="sticky top-0 bg-brand-muted text-xs font-semibold uppercase text-brand-text/70">
                      <tr>
                        <th className="px-3 py-2.5">Produto</th>
                        <th className="px-3 py-2.5 text-end">Sistema</th>
                        <th className="px-3 py-2.5 text-end">Contado</th>
                        <th className="px-3 py-2.5 text-end">Diferença</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-muted">
                      {invItems.map((item, idx) => {
                        const diff = Math.round((item.countedQty - item.expectedQty) * 1000) / 1000;
                        return (
                          <tr key={item.id}>
                            <td className="px-3 py-2">
                              <p className="font-medium">{item.productName}</p>
                              <p className="text-[11px] text-brand-text/55">{item.internalCode}</p>
                            </td>
                            <td className="px-3 py-2 text-end text-xs tabular-nums">
                              {formatQty(item.expectedQty)} {item.unit}
                            </td>
                            <td className="px-3 py-2 text-end">
                              {activeInventory.status === 'ABERTO' && canManage ? (
                                <input
                                  type="number"
                                  step="0.001"
                                  min="0"
                                  value={item.countedQty}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value) || 0);
                                    setInvItems((prev) =>
                                      prev.map((row, rIdx) =>
                                        rIdx === idx ? { ...row, countedQty: val } : row,
                                      ),
                                    );
                                  }}
                                  className="w-24 rounded-lg border border-brand-text/20 px-2 py-1 text-end text-sm tabular-nums outline-none focus:border-brand-primary"
                                />
                              ) : (
                                <span className="tabular-nums font-medium">{formatQty(item.countedQty)}</span>
                              )}
                            </td>
                            <td
                              className={`px-3 py-2 text-end text-xs font-bold tabular-nums ${
                                diff > 0 ? 'text-brand-primary' : diff < 0 ? 'text-red-700' : 'text-brand-text/50'
                              }`}
                            >
                              {diff > 0 ? '+' : ''}
                              {formatQty(diff)} {item.unit}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Movement Modal */}
      <Modal
        open={moveModalOpen}
        onClose={() => setMoveModalOpen(false)}
        title={`Movimentação de Estoque — ${STOCK_MOVEMENT_LABELS[moveForm.type]}`}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveMovement} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Produto *</label>
            <select
              required
              value={moveForm.productId}
              onChange={(e) => setMoveForm({ ...moveForm, productId: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Saldo: {formatQty(p.stockQty)} {p.unit})
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Tipo</label>
              <select
                value={moveForm.type}
                onChange={(e) =>
                  setMoveForm({
                    ...moveForm,
                    type: e.target.value as typeof moveForm.type,
                    recordFinancialLoss: e.target.value === 'PERDA',
                  })
                }
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
              >
                <option value="ENTRADA">Entrada Manual</option>
                <option value="SAIDA">Saída Manual</option>
                <option value="AJUSTE">Ajuste de Estoque</option>
                <option value="PERDA">Registro de Perda / Avaria</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Quantidade *</label>
              <input
                required
                type="number"
                step="0.001"
                min="0.001"
                value={moveForm.qty}
                onChange={(e) => setMoveForm({ ...moveForm, qty: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          {moveForm.type === 'AJUSTE' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Sentido do Ajuste</label>
              <select
                value={moveForm.adjustDirection}
                onChange={(e) =>
                  setMoveForm({ ...moveForm, adjustDirection: e.target.value as 'ADD' | 'SUBTRACT' })
                }
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
              >
                <option value="ADD">Somar ao estoque (+)</option>
                <option value="SUBTRACT">Subtrair do estoque (-)</option>
              </select>
            </div>
          )}

          {moveForm.type === 'ENTRADA' && (
            <div className="space-y-3 rounded-xl bg-brand-bg/70 p-3.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-brand-primary">
                <input
                  type="checkbox"
                  checked={moveForm.createBatch}
                  onChange={(e) => setMoveForm({ ...moveForm, createBatch: e.target.checked })}
                  className="h-4 w-4 accent-brand-primary"
                />
                <span>Vincular novo lote com data de validade</span>
              </label>
              {moveForm.createBatch && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium">Código do Lote *</label>
                    <input
                      required
                      value={moveForm.batchCode}
                      onChange={(e) => setMoveForm({ ...moveForm, batchCode: e.target.value })}
                      className="w-full rounded-lg border border-brand-text/15 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Validade *</label>
                    <input
                      required
                      type="date"
                      value={moveForm.expiryDate}
                      onChange={(e) => setMoveForm({ ...moveForm, expiryDate: e.target.value })}
                      className="w-full rounded-lg border border-brand-text/15 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {moveForm.type === 'PERDA' && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-red-50 p-3 text-xs font-medium text-red-900">
              <input
                type="checkbox"
                checked={moveForm.recordFinancialLoss}
                onChange={(e) => setMoveForm({ ...moveForm, recordFinancialLoss: e.target.checked })}
                className="h-4 w-4 accent-red-700"
              />
              <span>Lançar prejuízo financeiro correspondente em Perdas e Descartes</span>
            </label>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Motivo / Justificativa *</label>
            <input
              required
              minLength={3}
              value={moveForm.reason}
              onChange={(e) => setMoveForm({ ...moveForm, reason: e.target.value })}
              placeholder="Ex.: Reposição prateleira, quebra de embalagem, degustação..."
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMoveModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingMove}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              {savingMove ? 'Registrando...' : 'Confirmar Movimentação'}
            </button>
          </div>
        </form>
      </Modal>

      {/* New Inventory Modal */}
      <Modal
        open={newInvModalOpen}
        onClose={() => setNewInvModalOpen(false)}
        title="Iniciar Novo Inventário Físico"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateInventory} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Título do Inventário *</label>
            <input
              required
              value={invTitle}
              onChange={(e) => setInvTitle(e.target.value)}
              placeholder="Ex.: Contagem Semanal Frios & Queijos"
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Filtrar por Categoria (Opcional)</label>
            <select
              value={invCatId}
              onChange={(e) => setInvCatId(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              <option value="">Todos os produtos ativos</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNewInvModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingInv}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              {savingInv ? 'Criando...' : 'Abrir Contagem'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

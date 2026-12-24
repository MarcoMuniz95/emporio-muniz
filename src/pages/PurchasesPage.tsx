import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, PackageCheck, Plus, ShoppingBag, Trash2, XCircle } from 'lucide-react';
import {
  formatBRL,
  formatDateBR,
  formatQty,
  parseCurrencyInputToCents,
  todayISODateSP,
} from '@shared/formatters';
import type { Product, PurchaseOrder, Supplier } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

const STATUS_BADGE: Record<string, BadgeTone> = {
  PENDENTE: 'warning',
  RECEBIDO: 'forest',
  CANCELADO: 'danger',
  RASCUNHO: 'neutral',
};

const PAYMENT_TERMS = [
  { days: 0, label: 'À vista' },
  { days: 15, label: '15 dias' },
  { days: 30, label: '30 dias' },
  { days: 45, label: '45 dias' },
  { days: 60, label: '60 dias' },
];

export function PurchasesPage() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canManage = hasPermission('purchases.manage');
  const canReceive = hasPermission('purchases.receive');

  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [loading, setLoading] = useState(true);

  // Create order modal
  const [createOpen, setCreateOpen] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderForm, setOrderForm] = useState({
    supplierId: '',
    orderDate: todayISODateSP(),
    expectedDate: '',
    paymentTermsDays: 30,
    discountReais: '0,00',
    notes: '',
    items: [{ productId: '', qty: '1', costReais: '0,00' }],
  });

  // Receive modal
  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrder | null>(null);
  const [receiveItems, setReceiveItems] = useState<
    Array<{
      itemId: number;
      productName: string;
      unit: string;
      qtyOrdered: number;
      qtyReceived: string;
      costReais: string;
      batchCode: string;
      expiryDate: string;
    }>
  >([]);
  const [costStrategy, setCostStrategy] = useState<'WEIGHTED_AVG' | 'LATEST'>('WEIGHTED_AVG');
  const [createPayable, setCreatePayable] = useState(true);
  const [receiving, setReceiving] = useState(false);

  // Cancel confirm
  const [cancelTarget, setCancelTarget] = useState<PurchaseOrder | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ status: statusFilter });
      if (supplierFilter) params.set('supplierId', supplierFilter);
      const [poRes, supRes, prodRes] = await Promise.all([
        apiFetch<{ orders: PurchaseOrder[] }>(`/api/purchases?${params.toString()}`),
        apiFetch<{ suppliers: Supplier[] }>('/api/suppliers'),
        apiFetch<{ products: Product[] }>('/api/products'),
      ]);
      setOrders(poRes.orders);
      setSuppliers(supRes.suppliers.filter((s) => s.active));
      setProducts(prodRes.products.filter((p) => p.active));
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar pedidos de compra',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, supplierFilter, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreateOrder = () => {
    const firstProd = products[0];
    setOrderForm({
      supplierId: String(suppliers[0]?.id ?? ''),
      orderDate: todayISODateSP(),
      expectedDate: '',
      paymentTermsDays: 30,
      discountReais: '0,00',
      notes: '',
      items: firstProd
        ? [
            {
              productId: String(firstProd.id),
              qty: '1',
              costReais: (firstProd.costCents / 100).toFixed(2).replace('.', ','),
            },
          ]
        : [],
    });
    setCreateOpen(true);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOrder(true);
    try {
      const term =
        PAYMENT_TERMS.find((t) => t.days === Number(orderForm.paymentTermsDays)) ?? PAYMENT_TERMS[2];
      await apiFetch('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: Number(orderForm.supplierId),
          orderDate: orderForm.orderDate,
          expectedDate: orderForm.expectedDate || null,
          paymentTermsDays: term.days,
          paymentTermsLabel: term.label,
          discountCents: parseCurrencyInputToCents(orderForm.discountReais),
          notes: orderForm.notes || null,
          items: orderForm.items.map((i) => ({
            productId: Number(i.productId),
            qtyOrdered: Number(i.qty.replace(',', '.')) || 1,
            unitCostCents: parseCurrencyInputToCents(i.costReais),
          })),
        }),
      });
      toast({ title: 'Pedido de compra registrado' });
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao criar pedido',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingOrder(false);
    }
  };

  const openReceiveModal = (order: PurchaseOrder) => {
    setReceiveTarget(order);
    setReceiveItems(
      (order.items ?? []).map((item) => ({
        itemId: item.id,
        productName: item.productName ?? `Produto #${item.productId}`,
        unit: item.productUnit ?? 'un',
        qtyOrdered: item.qtyOrdered,
        qtyReceived: String(item.qtyOrdered),
        costReais: (item.unitCostCents / 100).toFixed(2).replace('.', ','),
        batchCode: '',
        expiryDate: '',
      })),
    );
    setCostStrategy('WEIGHTED_AVG');
    setCreatePayable(true);
  };

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveTarget) return;
    setReceiving(true);
    try {
      await apiFetch(`/api/purchases/${receiveTarget.id}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: `po-rec-${receiveTarget.id}-${Date.now()}`,
          updateCostStrategy: costStrategy,
          createFinancialPayable: createPayable,
          items: receiveItems.map((i) => ({
            itemId: i.itemId,
            qtyReceived: Number(i.qtyReceived.replace(',', '.')) || 0,
            unitCostCents: parseCurrencyInputToCents(i.costReais),
            batchCode: i.batchCode || null,
            expiryDate: i.expiryDate || null,
          })),
        }),
      });
      toast({
        title: `Pedido ${receiveTarget.orderNumber} recebido!`,
        description: 'Estoque, custos e conta a pagar atualizados automaticamente.',
      });
      setReceiveTarget(null);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao receber mercadorias',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setReceiving(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelTarget) return;
    try {
      await apiFetch(`/api/purchases/${cancelTarget.id}/cancel`, { method: 'POST' });
      toast({ title: 'Pedido cancelado' });
      setCancelTarget(null);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao cancelar pedido',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const orderSubtotalPreview = orderForm.items.reduce((acc, i) => {
    const qty = Number(i.qty.replace(',', '.')) || 0;
    const cost = parseCurrencyInputToCents(i.costReais);
    return acc + Math.round(qty * cost);
  }, 0);
  const orderTotalPreview = Math.max(
    0,
    orderSubtotalPreview - parseCurrencyInputToCents(orderForm.discountReais),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Compras & Recebimento de Mercadorias"
        subtitle="Pedidos a fornecedores com atualização automática de estoque, custo médio e contas a pagar."
        actions={
          canManage && (
            <button
              type="button"
              onClick={openCreateOrder}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
            >
              <Plus className="h-4 w-4" />
              Novo Pedido de Compra
            </button>
          )
        }
      />

      {/* Filters */}
      <div className="surface-card grid gap-3 rounded-2xl bg-white p-4 sm:grid-cols-2">
        <select
          value={supplierFilter}
          onChange={(e) => setSupplierFilter(e.target.value)}
          className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
        >
          <option value="">Todos os fornecedores</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
        >
          <option value="ALL">Todos os status</option>
          <option value="PENDENTE">Pendentes de recebimento</option>
          <option value="RECEBIDO">Recebidos</option>
          <option value="CANCELADO">Cancelados</option>
        </select>
      </div>

      {/* Orders List */}
      <div className="space-y-4">
        {loading ? (
          <div className="rounded-2xl bg-white p-8 text-center text-sm text-brand-text/60">
            Carregando pedidos...
          </div>
        ) : orders.length === 0 ? (
          <div className="rounded-2xl border border-brand-text/8 bg-white p-12 text-center text-sm text-brand-text/60">
            <ShoppingBag className="mx-auto mb-2 h-8 w-8 text-brand-secondary" />
            Nenhum pedido de compra encontrado.
          </div>
        ) : (
          orders.map((po) => (
            <div
              key={po.id}
              className="surface-card rounded-2xl bg-white p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-brand-muted pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-brand-primary">{po.orderNumber}</span>
                    <Badge tone={STATUS_BADGE[po.status] ?? 'neutral'}>{po.status}</Badge>
                    {po.isDemo && <Badge tone="warning">Demo</Badge>}
                  </div>
                  <p className="mt-1 text-sm font-semibold text-brand-text">{po.supplierName}</p>
                  <p className="text-xs text-brand-text/65">
                    Pedido em {formatDateBR(po.orderDate)} • Prazo: {po.paymentTermsLabel}
                    {po.expectedDate ? ` • Previsão: ${formatDateBR(po.expectedDate)}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-end">
                    <p className="text-xs text-brand-text/60">Total do Pedido</p>
                    <p className="text-lg font-bold text-brand-primary tabular-nums">
                      {formatBRL(po.totalCents)}
                    </p>
                  </div>
                  {po.status === 'PENDENTE' && canReceive && (
                    <button
                      type="button"
                      onClick={() => openReceiveModal(po)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
                    >
                      <PackageCheck className="h-4 w-4" />
                      Receber Mercadorias
                    </button>
                  )}
                  {po.status === 'PENDENTE' && canManage && (
                    <button
                      type="button"
                      onClick={() => setCancelTarget(po)}
                      className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Cancelar
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="text-brand-text/60">
                    <tr>
                      <th className="py-1.5">Produto</th>
                      <th className="py-1.5 text-end">Qtd. Pedida</th>
                      <th className="py-1.5 text-end">Qtd. Recebida</th>
                      <th className="py-1.5 text-end">Custo Unit.</th>
                      <th className="py-1.5 text-end">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-brand-muted">
                    {po.items?.map((item) => (
                      <tr key={item.id}>
                        <td className="py-2 font-medium text-brand-text">
                          {item.productName}
                          {item.batchCode && (
                            <span className="ms-2 text-[11px] text-brand-secondary">
                              (Lote {item.batchCode} • Val. {formatDateBR(item.expiryDate)})
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-end tabular-nums">
                          {formatQty(item.qtyOrdered)} {item.productUnit}
                        </td>
                        <td className="py-2 text-end tabular-nums">
                          {formatQty(item.qtyReceived)} {item.productUnit}
                        </td>
                        <td className="py-2 text-end tabular-nums">{formatBRL(item.unitCostCents)}</td>
                        <td className="py-2 text-end font-semibold tabular-nums">
                          {formatBRL(item.totalCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Create Order Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Novo Pedido de Compra"
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleCreateOrder} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium">Fornecedor *</label>
              <select
                required
                value={orderForm.supplierId}
                onChange={(e) => setOrderForm({ ...orderForm, supplierId: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Data do Pedido</label>
              <input
                type="date"
                required
                value={orderForm.orderDate}
                onChange={(e) => setOrderForm({ ...orderForm, orderDate: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Prazo Pagamento</label>
              <select
                value={orderForm.paymentTermsDays}
                onChange={(e) =>
                  setOrderForm({ ...orderForm, paymentTermsDays: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                {PAYMENT_TERMS.map((t) => (
                  <option key={t.days} value={t.days}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-brand-muted bg-brand-muted/40 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-brand-text/75">Itens do Pedido</span>
              <button
                type="button"
                onClick={() => {
                  const p = products[0];
                  if (!p) return;
                  setOrderForm((prev) => ({
                    ...prev,
                    items: [
                      ...prev.items,
                      {
                        productId: String(p.id),
                        qty: '1',
                        costReais: (p.costCents / 100).toFixed(2).replace('.', ','),
                      },
                    ],
                  }));
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-brand-primary hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                Adicionar item
              </button>
            </div>

            {orderForm.items.map((row, idx) => (
              <div key={idx} className="grid items-center gap-2 sm:grid-cols-12">
                <select
                  value={row.productId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    const p = products.find((x) => String(x.id) === pid);
                    setOrderForm((prev) => ({
                      ...prev,
                      items: prev.items.map((it, i) =>
                        i === idx
                          ? {
                              ...it,
                              productId: pid,
                              costReais: p ? (p.costCents / 100).toFixed(2).replace('.', ',') : it.costReais,
                            }
                          : it,
                      ),
                    }));
                  }}
                  className="rounded-lg border border-brand-text/15 bg-white px-2.5 py-2 text-xs sm:col-span-6"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.unit})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  value={row.qty}
                  onChange={(e) =>
                    setOrderForm((prev) => ({
                      ...prev,
                      items: prev.items.map((it, i) => (i === idx ? { ...it, qty: e.target.value } : it)),
                    }))
                  }
                  placeholder="Qtde"
                  className="rounded-lg border border-brand-text/15 bg-white px-2.5 py-2 text-end text-xs tabular-nums sm:col-span-2"
                />
                <input
                  value={row.costReais}
                  onChange={(e) =>
                    setOrderForm((prev) => ({
                      ...prev,
                      items: prev.items.map((it, i) =>
                        i === idx ? { ...it, costReais: e.target.value } : it,
                      ),
                    }))
                  }
                  placeholder="Custo R$"
                  className="rounded-lg border border-brand-text/15 bg-white px-2.5 py-2 text-end text-xs tabular-nums sm:col-span-3"
                />
                <button
                  type="button"
                  disabled={orderForm.items.length === 1}
                  onClick={() =>
                    setOrderForm((prev) => ({
                      ...prev,
                      items: prev.items.filter((_, i) => i !== idx),
                    }))
                  }
                  className="flex justify-center rounded-lg p-1.5 text-brand-text/50 hover:bg-red-50 hover:text-red-700 disabled:opacity-30 sm:col-span-1"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Desconto (R$)</label>
              <input
                value={orderForm.discountReais}
                onChange={(e) => setOrderForm({ ...orderForm, discountReais: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Previsão Entrega</label>
              <input
                type="date"
                value={orderForm.expectedDate}
                onChange={(e) => setOrderForm({ ...orderForm, expectedDate: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex flex-col justify-end rounded-xl bg-brand-bg px-4 py-2 text-end">
              <span className="text-[11px] text-brand-text/70">Total Previsto</span>
              <span className="text-lg font-bold text-brand-primary tabular-nums">
                {formatBRL(orderTotalPreview)}
              </span>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Observações</label>
            <input
              value={orderForm.notes}
              onChange={(e) => setOrderForm({ ...orderForm, notes: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingOrder}
              className="rounded-xl bg-brand-primary px-5 py-2 text-sm font-semibold text-white"
            >
              {savingOrder ? 'Salvando...' : 'Registrar Pedido'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Receive Goods Modal */}
      <Modal
        open={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title={`Recebimento — ${receiveTarget?.orderNumber ?? ''}`}
        subtitle="Confirme quantidades, custos e lotes/validades para entrada automática no estoque."
        maxWidth="max-w-4xl"
      >
        <form onSubmit={handleConfirmReceive} className="space-y-4">
          <div className="overflow-x-auto rounded-xl border border-brand-muted">
            <table className="w-full text-start text-xs">
              <thead className="bg-brand-muted font-semibold">
                <tr>
                  <th className="px-3 py-2.5">Produto</th>
                  <th className="px-3 py-2.5 text-end">Pedido</th>
                  <th className="px-3 py-2.5 text-end">Recebido</th>
                  <th className="px-3 py-2.5 text-end">Custo Unit. (R$)</th>
                  <th className="px-3 py-2.5">Lote (Opcional)</th>
                  <th className="px-3 py-2.5">Validade (Opcional)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-muted">
                {receiveItems.map((item, idx) => (
                  <tr key={item.itemId}>
                    <td className="px-3 py-2 font-semibold">{item.productName}</td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      {formatQty(item.qtyOrdered)} {item.unit}
                    </td>
                    <td className="px-3 py-2 text-end">
                      <input
                        type="number"
                        step="0.001"
                        min="0"
                        value={item.qtyReceived}
                        onChange={(e) =>
                          setReceiveItems((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, qtyReceived: e.target.value } : r)),
                          )
                        }
                        className="w-20 rounded-lg border border-brand-text/20 px-2 py-1 text-end tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2 text-end">
                      <input
                        value={item.costReais}
                        onChange={(e) =>
                          setReceiveItems((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, costReais: e.target.value } : r)),
                          )
                        }
                        className="w-24 rounded-lg border border-brand-text/20 px-2 py-1 text-end tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        value={item.batchCode}
                        onChange={(e) =>
                          setReceiveItems((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, batchCode: e.target.value } : r)),
                          )
                        }
                        placeholder="Lote..."
                        className="w-28 rounded-lg border border-brand-text/20 px-2 py-1"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="date"
                        value={item.expiryDate}
                        onChange={(e) =>
                          setReceiveItems((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, expiryDate: e.target.value } : r)),
                          )
                        }
                        className="rounded-lg border border-brand-text/20 px-2 py-1"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-4 rounded-xl bg-brand-bg p-3.5 text-xs sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold text-brand-primary">
                Atualização de Custo do Produto
              </label>
              <select
                value={costStrategy}
                onChange={(e) => setCostStrategy(e.target.value as typeof costStrategy)}
                className="w-full rounded-lg border border-brand-text/15 bg-white px-3 py-1.5"
              >
                <option value="WEIGHTED_AVG">Custo Médio Ponderado (Recomendado)</option>
                <option value="LATEST">Substituir pelo último custo da compra</option>
              </select>
            </div>
            <label className="flex cursor-pointer items-center gap-2 font-medium text-brand-primary">
              <input
                type="checkbox"
                checked={createPayable}
                onChange={(e) => setCreatePayable(e.target.checked)}
                className="h-4 w-4 accent-brand-primary"
              />
              <span>Gerar automaticamente Conta a Pagar ({receiveTarget?.paymentTermsLabel})</span>
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReceiveTarget(null)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={receiving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-5 py-2 text-sm font-semibold text-white"
            >
              <CheckCircle2 className="h-4 w-4" />
              {receiving ? 'Processando...' : 'Confirmar Recebimento'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelOrder}
        title="Cancelar Pedido de Compra"
        description={`Deseja cancelar o pedido ${cancelTarget?.orderNumber}?`}
        confirmLabel="Cancelar Pedido"
      />
    </div>
  );
}

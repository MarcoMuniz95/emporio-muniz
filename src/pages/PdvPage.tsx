import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Barcode,
  CheckCircle2,
  CreditCard,
  History,
  Lock,
  Minus,
  Plus,
  Printer,
  Receipt,
  Search,
  ShoppingCart,
  Tag,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  formatBRL,
  formatDateTimeBR,
  formatQty,
  parseCurrencyInputToCents,
  roundQty,
} from '@shared/formatters';
import type {
  CashRegisterSession,
  Customer,
  LoyaltyConfig,
  PaymentMethodConfig,
  Product,
  Sale,
} from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

interface CartItem {
  product: Product;
  qty: number;
  discountCents: number;
}

export function PdvPage() {
  const { hasPermission } = useAuth();
  const { branding } = useBranding();
  const { toast } = useToast();
  const canCancelDirect = hasPermission('pdv.cancel');
  const canManageRegister = hasPermission('cash_register.manage');

  const [tab, setTab] = useState<'caixa' | 'historico' | 'sessoes'>('caixa');
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodConfig[]>([]);
  const [loyaltyConfig, setLoyaltyConfig] = useState<LoyaltyConfig>({
    pointsPerReal: 1,
    pointValueCents: 5,
    minRedeemPoints: 100,
    minPurchaseCents: 2000,
    expirationDays: 365,
    birthdayBonusPoints: 150,
  });
  const [currentRegister, setCurrentRegister] = useState<CashRegisterSession | null>(null);
  const [registerHistory, setRegisterHistory] = useState<CashRegisterSession[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);

  // POS Cart State
  const searchRef = useRef<HTMLInputElement>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | ''>('');
  const [saleDiscountStr, setSaleDiscountStr] = useState('0,00');
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    description: string;
    discountCents: number;
  } | null>(null);
  const [redeemPointsInput, setRedeemPointsInput] = useState('0');
  const [selectedMethodId, setSelectedMethodId] = useState('pix');
  const [cashReceivedStr, setCashReceivedStr] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  const [submittingSale, setSubmittingSale] = useState(false);

  // Split payment option
  const [splitMode, setSplitMode] = useState(false);
  const [splitPeopleCount, setSplitPeopleCount] = useState(2);
  const [splitPayments, setSplitPayments] = useState<
    Array<{ methodId: string; amountStr: string; locked: boolean }>
  >([
    { methodId: 'pix', amountStr: '0,00', locked: false },
    { methodId: 'dinheiro', amountStr: '0,00', locked: false },
  ]);

  const buildEqualSplitPayments = useCallback(
    (
      total: number,
      peopleCount: number,
      prevRows: Array<{ methodId: string; amountStr: string; locked?: boolean }>,
    ) => {
      const count = Math.max(2, Math.min(20, Math.floor(peopleCount) || 2));
      const baseCents = Math.floor(total / count);
      const remainderCents = total - baseCents * count;
      const defaultMethodId = paymentMethods[0]?.id ?? 'pix';

      return Array.from({ length: count }, (_, idx) => {
        const cents = idx < remainderCents ? baseCents + 1 : baseCents;
        const methodId = prevRows[idx]?.methodId ?? defaultMethodId;
        return {
          methodId,
          amountStr: (cents / 100).toFixed(2).replace('.', ','),
          locked: false,
        };
      });
    },
    [paymentMethods],
  );

  const handleSplitAmountChange = (editedIdx: number, rawValue: string) => {
    setSplitPayments((prev) => {
      const next = prev.map((row, idx) =>
        idx === editedIdx ? { ...row, amountStr: rawValue, locked: true } : { ...row },
      );

      let unlockedIndices = next
        .map((row, idx) => (!row.locked && idx !== editedIdx ? idx : -1))
        .filter((idx) => idx >= 0);

      // If all other rows were already locked, unlock them so the remainder still rebalances dynamically
      if (unlockedIndices.length === 0) {
        unlockedIndices = next
          .map((_, idx) => (idx !== editedIdx ? idx : -1))
          .filter((idx) => idx >= 0);
        for (const uIdx of unlockedIndices) {
          next[uIdx].locked = false;
        }
      }

      const lockedSumCents = next.reduce((acc, row, idx) => {
        if (idx === editedIdx || row.locked) {
          return acc + Math.max(0, parseCurrencyInputToCents(row.amountStr));
        }
        return acc;
      }, 0);

      const remainingCents = Math.max(0, totalCents - lockedSumCents);
      const targetCount = unlockedIndices.length;

      if (targetCount > 0) {
        const baseCents = Math.floor(remainingCents / targetCount);
        const remainderCents = remainingCents - baseCents * targetCount;
        unlockedIndices.forEach((uIdx, pos) => {
          const cents = pos < remainderCents ? baseCents + 1 : baseCents;
          next[uIdx].amountStr = (cents / 100).toFixed(2).replace('.', ',');
        });
      }

      return next;
    });
  };

  // Quick customer modal
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcPhone, setQcPhone] = useState('');
  const [qcCpf, setQcCpf] = useState('');

  // Receipt modal
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  // Cancel modal
  const [cancelTarget, setCancelTarget] = useState<Sale | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // Cash register modals
  const [openRegModal, setOpenRegModal] = useState(false);
  const [openingBalanceStr, setOpeningBalanceStr] = useState('200,00');
  const [closeRegModal, setCloseRegModal] = useState(false);
  const [countedCashStr, setCountedCashStr] = useState('0,00');
  const [closeRegNotes, setCloseRegNotes] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [prodRes, custRes, setRes, regRes, salesRes] = await Promise.all([
        apiFetch<{ products: Product[] }>('/api/products?status=ACTIVE'),
        hasPermission('customers.view')
          ? apiFetch<{ customers: Customer[] }>('/api/customers')
          : Promise.resolve({ customers: [] }),
        apiFetch<{ paymentMethods: PaymentMethodConfig[]; loyaltyConfig: LoyaltyConfig }>('/api/settings'),
        apiFetch<{ register: CashRegisterSession | null }>('/api/pdv/register/current'),
        apiFetch<{ sales: Sale[] }>('/api/pdv/sales?limit=60'),
      ]);
      setProducts(prodRes.products);
      setCustomers(custRes.customers);
      const enabledMethods = (setRes.paymentMethods || []).filter((m) => m.enabled);
      setPaymentMethods(enabledMethods);
      if (enabledMethods.length > 0 && !enabledMethods.some((m) => m.id === selectedMethodId)) {
        setSelectedMethodId(enabledMethods[0].id);
      }
      if (setRes.loyaltyConfig) setLoyaltyConfig(setRes.loyaltyConfig);
      setCurrentRegister(regRes.register);
      setSales(salesRes.sales);

      if (canManageRegister) {
        const histRes = await apiFetch<{ registers: CashRegisterSession[] }>('/api/pdv/register/history');
        setRegisterHistory(histRes.registers);
      }
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar PDV',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }, [hasPermission, canManageRegister, selectedMethodId, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return products.slice(0, 24);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.internalCode.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)),
      )
      .slice(0, 24);
  }, [products, searchTerm]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === Number(selectedCustomerId)) ?? null,
    [customers, selectedCustomerId],
  );

  const addProductToCart = (product: Product) => {
    if (product.stockQty <= 0) {
      toast({ tone: 'error', title: 'Produto sem estoque disponível' });
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id);
      if (idx >= 0) {
        const nextQty = roundQty(prev[idx].qty + 1);
        if (nextQty > product.stockQty) {
          toast({
            tone: 'error',
            title: 'Estoque insuficiente',
            description: `Disponível: ${formatQty(product.stockQty)} ${product.unit}`,
          });
          return prev;
        }
        return prev.map((item, i) => (i === idx ? { ...item, qty: nextQty } : item));
      }
      return [...prev, { product, qty: Math.min(1, product.stockQty), discountCents: 0 }];
    });
  };

  const handleBarcodeEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = searchTerm.trim().toLowerCase();
    if (!q) return;
    const exact = products.find(
      (p) =>
        p.barcode?.toLowerCase() === q || p.internalCode.toLowerCase() === q,
    );
    const target = exact ?? (filteredProducts.length === 1 ? filteredProducts[0] : null);
    if (target) {
      addProductToCart(target);
      setSearchTerm('');
    } else {
      toast({ tone: 'info', title: 'Nenhum produto único encontrado para o código digitado' });
    }
  };

  const updateItemQty = (productId: number, rawQty: number) => {
    const qty = roundQty(rawQty);
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) =>
      prev.map((item) => {
        if (item.product.id !== productId) return item;
        if (qty > item.product.stockQty) {
          toast({
            tone: 'error',
            title: 'Limite de estoque atingido',
            description: `Máximo disponível: ${formatQty(item.product.stockQty)} ${item.product.unit}`,
          });
          return item;
        }
        return { ...item, qty };
      }),
    );
  };

  const updateItemDiscount = (productId: number, strVal: string) => {
    const disc = Math.max(0, parseCurrencyInputToCents(strVal));
    setCart((prev) =>
      prev.map((item) => (item.product.id === productId ? { ...item, discountCents: disc } : item)),
    );
  };

  // Calculations
  const subtotalCents = useMemo(
    () => cart.reduce((acc, i) => acc + Math.round(i.product.salePriceCents * i.qty), 0),
    [cart],
  );
  const itemDiscountTotalCents = useMemo(
    () =>
      cart.reduce((acc, i) => {
        const lineGross = Math.round(i.product.salePriceCents * i.qty);
        return acc + Math.min(lineGross, i.discountCents);
      }, 0),
    [cart],
  );
  const netAfterItemDisc = Math.max(0, subtotalCents - itemDiscountTotalCents);
  const saleDiscountCents = Math.min(netAfterItemDisc, Math.max(0, parseCurrencyInputToCents(saleDiscountStr)));
  const couponDiscountCents = appliedCoupon
    ? Math.min(Math.max(0, netAfterItemDisc - saleDiscountCents), appliedCoupon.discountCents)
    : 0;

  const redeemPoints = selectedCustomer
    ? Math.min(selectedCustomer.loyaltyPoints, Math.max(0, Math.floor(Number(redeemPointsInput) || 0)))
    : 0;
  const loyaltyDiscountCents =
    redeemPoints >= loyaltyConfig.minRedeemPoints
      ? Math.min(
          Math.max(0, netAfterItemDisc - saleDiscountCents - couponDiscountCents),
          redeemPoints * loyaltyConfig.pointValueCents,
        )
      : 0;

  const totalCents = Math.max(
    0,
    netAfterItemDisc - saleDiscountCents - couponDiscountCents - loyaltyDiscountCents,
  );

  // Recalculate equal split automatically when splitMode, people count, or total changes
  useEffect(() => {
    if (!splitMode) return;
    setSplitPayments((prev) => buildEqualSplitPayments(totalCents, splitPeopleCount, prev));
  }, [splitMode, splitPeopleCount, totalCents, buildEqualSplitPayments]);

  const splitSumCents = useMemo(
    () => splitPayments.reduce((acc, sp) => acc + parseCurrencyInputToCents(sp.amountStr), 0),
    [splitPayments],
  );

  const selectedMethod = paymentMethods.find((m) => m.id === selectedMethodId);
  const cashReceivedCents = parseCurrencyInputToCents(cashReceivedStr || '0');
  const changeCents =
    !splitMode && selectedMethod?.type === 'DINHEIRO' && cashReceivedCents > totalCents
      ? cashReceivedCents - totalCents
      : 0;

  const handleApplyCoupon = async () => {
    if (!couponCode.trim()) return;
    try {
      const res = await apiFetch<{
        coupon: { code: string; description: string; discountCents: number };
      }>('/api/loyalty/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({
          code: couponCode.trim(),
          subtotalCents: netAfterItemDisc,
          customerId: selectedCustomer?.id ?? null,
        }),
      });
      setAppliedCoupon(res.coupon);
      toast({ title: `Cupom ${res.coupon.code} aplicado!` });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Cupom inválido',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleFinalizeSale = async () => {
    if (cart.length === 0) {
      toast({ tone: 'error', title: 'Adicione produtos ao carrinho' });
      return;
    }

    const paymentsPayload = splitMode
      ? splitPayments
          .map((sp) => ({
            methodId: sp.methodId,
            amountCents: parseCurrencyInputToCents(sp.amountStr),
            receivedCents: parseCurrencyInputToCents(sp.amountStr),
          }))
          .filter((p) => p.amountCents > 0)
      : [
          {
            methodId: selectedMethodId,
            amountCents: totalCents,
            receivedCents:
              selectedMethod?.type === 'DINHEIRO' && cashReceivedCents >= totalCents
                ? cashReceivedCents
                : totalCents,
          },
        ];

    const sumPaid = paymentsPayload.reduce((acc, p) => acc + p.amountCents, 0);
    if (sumPaid < totalCents) {
      toast({
        tone: 'error',
        title: 'Valor pago insuficiente',
        description: `Faltam ${formatBRL(totalCents - sumPaid)} para completar o pagamento.`,
      });
      return;
    }

    setSubmittingSale(true);
    try {
      const idemKey = `pdv-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const res = await apiFetch<{ id: number; saleNumber: string; totalCents: number }>('/api/pdv/sales', {
        method: 'POST',
        body: JSON.stringify({
          idempotencyKey: idemKey,
          customerId: selectedCustomer?.id ?? null,
          items: cart.map((i) => ({
            productId: i.product.id,
            qty: i.qty,
            discountCents: i.discountCents,
          })),
          saleDiscountCents,
          couponCode: appliedCoupon?.code ?? null,
          loyaltyPointsToRedeem: loyaltyDiscountCents > 0 ? redeemPoints : 0,
          payments: paymentsPayload,
          notes: saleNotes || null,
        }),
      });

      toast({
        title: `Venda ${res.saleNumber} concluída!`,
        description: `Total: ${formatBRL(res.totalCents)}`,
      });

      const detailRes = await apiFetch<{ sale: Sale }>(`/api/pdv/sales/${res.id}`);
      setReceiptSale(detailRes.sale);

      // Reset cart
      setCart([]);
      setSelectedCustomerId('');
      setSaleDiscountStr('0,00');
      setCouponCode('');
      setAppliedCoupon(null);
      setRedeemPointsInput('0');
      setCashReceivedStr('');
      setSaleNotes('');
      setSplitMode(false);
      setSplitPeopleCount(2);
      await loadAll();
      searchRef.current?.focus();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao finalizar venda',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSubmittingSale(false);
    }
  };

  const handleQuickCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ id: number }>('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: qcName,
          phone: qcPhone || null,
          cpf: qcCpf || null,
          lgpdConsent: true,
        }),
      });
      setQuickCustOpen(false);
      setQcName('');
      setQcPhone('');
      setQcCpf('');
      await loadAll();
      setSelectedCustomerId(res.id);
      toast({ title: 'Cliente cadastrado e selecionado' });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao cadastrar cliente',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleOpenSaleReceipt = async (saleId: number) => {
    const res = await apiFetch<{ sale: Sale }>(`/api/pdv/sales/${saleId}`);
    setReceiptSale(res.sale);
  };

  const handleCancelSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await apiFetch(`/api/pdv/sales/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({
          reason: cancelReason,
          authorizerEmail: canCancelDirect ? undefined : authEmail,
          authorizerPassword: canCancelDirect ? undefined : authPassword,
        }),
      });
      toast({ title: `Venda ${cancelTarget.saleNumber} cancelada e estornada` });
      setCancelTarget(null);
      setCancelReason('');
      setAuthEmail('');
      setAuthPassword('');
      await loadAll();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Não foi possível cancelar',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCancelling(false);
    }
  };

  const handleOpenRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/pdv/register/open', {
        method: 'POST',
        body: JSON.stringify({ openingBalanceCents: parseCurrencyInputToCents(openingBalanceStr) }),
      });
      toast({ title: 'Caixa aberto com sucesso' });
      setOpenRegModal(false);
      await loadAll();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao abrir caixa',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCloseRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ expectedCashCents: number; differenceCents: number }>(
        '/api/pdv/register/close',
        {
          method: 'POST',
          body: JSON.stringify({
            countedCashCents: parseCurrencyInputToCents(countedCashStr),
            notes: closeRegNotes || null,
          }),
        },
      );
      toast({
        title: 'Caixa fechado com sucesso',
        description: `Diferença apurada: ${formatBRL(res.differenceCents)}`,
      });
      setCloseRegModal(false);
      setCloseRegNotes('');
      await loadAll();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao fechar caixa',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="PDV — Frente de Caixa"
        subtitle="Atendimento ágil com leitor de código de barras, controle FEFO, fidelidade e fechamento de caixa."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="surface-card flex flex-wrap gap-1 rounded-xl bg-white p-1">
              <button
                type="button"
                onClick={() => setTab('caixa')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === 'caixa' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
                }`}
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                Caixa Rápido
              </button>
              <button
                type="button"
                onClick={() => setTab('historico')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === 'historico' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                Histórico de Vendas
              </button>
              {canManageRegister && (
                <button
                  type="button"
                  onClick={() => setTab('sessoes')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    tab === 'sessoes' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
                  }`}
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  Fechamentos
                </button>
              )}
            </div>

            {canManageRegister &&
              (currentRegister ? (
                <button
                  type="button"
                  onClick={() => {
                    setCountedCashStr((currentRegister.expectedCashCents / 100).toFixed(2).replace('.', ','));
                    setCloseRegModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-primary/30 bg-white px-3.5 py-2 text-xs font-semibold text-brand-primary hover:bg-brand-bg"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Fechar Caixa ({formatBRL(currentRegister.expectedCashCents)})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpenRegModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-secondary px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-secondary-hover"
                >
                  <Unlock className="h-3.5 w-3.5" />
                  Abrir Caixa
                </button>
              ))}
          </div>
        }
      />

      {tab === 'caixa' && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: Product Picker & Barcode */}
          <div className="space-y-4 lg:col-span-7">
            <div className="surface-card rounded-2xl bg-white p-4">
              <div className="relative">
                <Barcode className="pointer-events-none absolute top-1/2 start-3.5 h-5 w-5 -translate-y-1/2 text-brand-primary" />
                <input
                  ref={searchRef}
                  autoFocus
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={handleBarcodeEnter}
                  placeholder="Leia o código de barras (Enter) ou pesquise por nome / código interno..."
                  className="w-full rounded-xl border border-brand-primary/25 bg-brand-bg/40 py-3 pe-10 ps-11 text-sm font-medium outline-none transition focus:border-brand-primary focus:bg-white"
                />
                <Search className="pointer-events-none absolute top-1/2 end-3.5 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {filteredProducts.map((p) => {
                const noStock = p.stockQty <= 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={noStock}
                    onClick={() => addProductToCart(p)}
                    className={`group flex flex-col justify-between rounded-2xl bg-white p-4 text-start ${
                      noStock
                        ? 'cursor-not-allowed border border-red-200/70 opacity-60'
                        : 'surface-card-interactive hover:border-brand-primary/40'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="rounded-md bg-brand-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-brand-text/75">
                          {p.internalCode}
                        </span>
                        <Badge tone={noStock ? 'danger' : p.stockQty <= p.minStock ? 'warning' : 'olive'}>
                          {formatQty(p.stockQty)} {p.unit}
                        </Badge>
                      </div>
                      <h3 className="mt-2.5 line-clamp-2 text-sm font-semibold text-brand-text group-hover:text-brand-primary">
                        {p.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-brand-text/60">{p.categoryName}</p>
                    </div>
                    <div className="mt-3 flex items-baseline justify-between border-t border-brand-muted pt-2.5">
                      <span className="text-base font-bold text-brand-primary tabular-nums">
                        {formatBRL(p.salePriceCents)}
                      </span>
                      <span className="text-[11px] text-brand-text/55">/{p.unit}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Cart & Payment */}
          <div className="surface-card flex flex-col rounded-2xl bg-white lg:col-span-5">
            {/* Customer selector */}
            <div className="border-b border-brand-muted p-4">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold uppercase tracking-wide text-brand-text/70">
                  Cliente (Opcional / Fidelidade)
                </label>
                {hasPermission('customers.manage') && (
                  <button
                    type="button"
                    onClick={() => setQuickCustOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-primary hover:underline"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Cadastro rápido
                  </button>
                )}
              </div>
              <select
                value={selectedCustomerId}
                onChange={(e) => {
                  setSelectedCustomerId(e.target.value ? Number(e.target.value) : '');
                  setRedeemPointsInput('0');
                }}
                className="mt-1.5 w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 px-3 py-2 text-sm outline-none focus:border-brand-primary focus:bg-white"
              >
                <option value="">Consumidor Final (não identificado)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `• ${c.phone}` : ''} ({c.loyaltyPoints} pts)
                  </option>
                ))}
              </select>
              {selectedCustomer && (
                <div className="mt-2 flex items-center justify-between rounded-xl bg-brand-bg px-3 py-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-brand-primary">
                    <Award className="h-4 w-4 text-brand-secondary" />
                    Saldo: <strong>{selectedCustomer.loyaltyPoints} pts</strong>
                  </span>
                  {selectedCustomer.loyaltyPoints >= loyaltyConfig.minRedeemPoints && (
                    <div className="flex items-center gap-1.5">
                      <span>Resgatar:</span>
                      <input
                        type="number"
                        min={0}
                        max={selectedCustomer.loyaltyPoints}
                        value={redeemPointsInput}
                        onChange={(e) => setRedeemPointsInput(e.target.value)}
                        className="w-16 rounded-lg border border-brand-text/20 bg-white px-2 py-0.5 text-end text-xs tabular-nums"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Cart Items */}
            <div className="max-h-72 flex-1 divide-y divide-brand-muted overflow-y-auto overscroll-contain px-4">
              {cart.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center text-center text-xs text-brand-text/55">
                  <ShoppingCart className="mb-2 h-7 w-7 text-brand-secondary/60" />
                  Adicione produtos clicando nos cards ou usando o leitor de código de barras.
                </div>
              ) : (
                cart.map((item) => {
                  const gross = Math.round(item.product.salePriceCents * item.qty);
                  const lineTotal = Math.max(0, gross - item.discountCents);
                  return (
                    <div key={item.product.id} className="py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-brand-text">
                            {item.product.name}
                          </p>
                          <p className="text-xs text-brand-text/60 tabular-nums">
                            {formatBRL(item.product.salePriceCents)} / {item.product.unit}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => updateItemQty(item.product.id, 0)}
                          className="rounded-md p-1 text-brand-text/45 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1 rounded-lg border border-brand-text/15 bg-brand-muted/50 p-0.5">
                          <button
                            type="button"
                            onClick={() => updateItemQty(item.product.id, item.qty - 1)}
                            className="rounded-md p-1 hover:bg-white"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            type="number"
                            step="0.001"
                            min="0.001"
                            value={item.qty}
                            onChange={(e) => updateItemQty(item.product.id, Number(e.target.value) || 0)}
                            className="w-14 bg-transparent text-center text-xs font-semibold tabular-nums outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => updateItemQty(item.product.id, item.qty + 1)}
                            className="rounded-md p-1 hover:bg-white"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-brand-text/60">Desc. R$:</span>
                          <input
                            type="text"
                            defaultValue={(item.discountCents / 100).toFixed(2).replace('.', ',')}
                            onBlur={(e) => updateItemDiscount(item.product.id, e.target.value)}
                            className="w-16 rounded-lg border border-brand-text/15 px-2 py-0.5 text-end text-xs tabular-nums"
                          />
                          <span className="min-w-[74px] text-end text-sm font-bold text-brand-primary tabular-nums">
                            {formatBRL(lineTotal)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Discounts, Coupon & Payment */}
            <div className="space-y-3 border-t border-brand-muted bg-brand-muted/40 p-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white px-2.5 py-1.5">
                  <Tag className="h-3.5 w-3.5 shrink-0 text-brand-secondary" />
                  <input
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    placeholder="Cupom..."
                    className="w-full text-xs uppercase outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleApplyCoupon}
                    className="text-[11px] font-bold text-brand-primary hover:underline"
                  >
                    Aplicar
                  </button>
                </div>
                <div className="flex items-center justify-between gap-1.5 rounded-xl border border-brand-text/15 bg-white px-2.5 py-1.5">
                  <span className="text-[11px] text-brand-text/70">Desc. Venda R$</span>
                  <input
                    value={saleDiscountStr}
                    onChange={(e) => setSaleDiscountStr(e.target.value)}
                    className="w-16 text-end text-xs font-semibold tabular-nums outline-none"
                  />
                </div>
              </div>

              {/* Totals summary */}
              <div className="space-y-1 rounded-xl bg-white p-3 text-xs">
                <div className="flex justify-between text-brand-text/75">
                  <span>Subtotal bruto</span>
                  <span className="tabular-nums">{formatBRL(subtotalCents)}</span>
                </div>
                {(itemDiscountTotalCents + saleDiscountCents + couponDiscountCents + loyaltyDiscountCents) > 0 && (
                  <div className="flex justify-between text-brand-secondary">
                    <span>Descontos / Fidelidade</span>
                    <span className="tabular-nums">
                      -{formatBRL(itemDiscountTotalCents + saleDiscountCents + couponDiscountCents + loyaltyDiscountCents)}
                    </span>
                  </div>
                )}
                <div className="flex items-baseline justify-between border-t border-brand-muted pt-1.5 text-base font-bold text-brand-primary">
                  <span>TOTAL A PAGAR</span>
                  <span className="text-xl tabular-nums">{formatBRL(totalCents)}</span>
                </div>
              </div>

              {/* Payment method selector */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-brand-text/80">Forma de Pagamento</span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextMode = !splitMode;
                      setSplitMode(nextMode);
                      if (nextMode) {
                        setSplitPayments((prev) =>
                          buildEqualSplitPayments(totalCents, splitPeopleCount, prev),
                        );
                      }
                    }}
                    className="text-[11px] font-semibold text-brand-primary hover:underline"
                  >
                    {splitMode ? 'Usar pagamento único' : 'Dividir pagamento'}
                  </button>
                </div>

                {!splitMode ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-1.5">
                      {paymentMethods.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedMethodId(m.id)}
                          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                            selectedMethodId === m.id
                              ? 'border-brand-primary bg-brand-primary text-white'
                              : 'border-brand-text/15 bg-white text-brand-text hover:bg-brand-bg'
                          }`}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                    {selectedMethod?.type === 'DINHEIRO' && (
                      <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-xs">
                        <span className="font-medium">Valor Recebido (R$):</span>
                        <div className="flex items-center gap-3">
                          <input
                            value={cashReceivedStr}
                            onChange={(e) => setCashReceivedStr(e.target.value)}
                            placeholder={(totalCents / 100).toFixed(2).replace('.', ',')}
                            className="w-24 rounded-lg border border-brand-text/20 px-2 py-1 text-end font-semibold tabular-nums"
                          />
                          <span className="font-semibold text-brand-primary">
                            Troco: {formatBRL(changeCents)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5 rounded-xl bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-muted pb-2.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-primary">
                        <Users className="h-3.5 w-3.5" />
                        Dividir por pessoas
                      </span>
                      <div className="flex items-center rounded-lg border border-brand-text/15 bg-brand-muted/50 p-0.5">
                        <button
                          type="button"
                          onClick={() => setSplitPeopleCount((c) => Math.max(2, c - 1))}
                          aria-label="Diminuir pessoas"
                          className="rounded-md p-1 hover:bg-white"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <input
                          type="number"
                          min={2}
                          max={20}
                          value={splitPeopleCount}
                          onChange={(e) =>
                            setSplitPeopleCount(
                              Math.max(2, Math.min(20, Math.floor(Number(e.target.value) || 2))),
                            )
                          }
                          className="w-9 bg-transparent text-center text-xs font-bold tabular-nums outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setSplitPeopleCount((c) => Math.min(20, c + 1))}
                          aria-label="Aumentar pessoas"
                          className="rounded-md p-1 hover:bg-white"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div className="max-h-48 space-y-2 overflow-y-auto overscroll-contain pe-0.5">
                      {splitPayments.map((sp, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <span className="min-w-16 shrink-0 whitespace-nowrap text-[11px] font-medium text-brand-text/70">
                            Pessoa {idx + 1}
                          </span>
                          <select
                            value={sp.methodId}
                            onChange={(e) =>
                              setSplitPayments((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, methodId: e.target.value } : row,
                                ),
                              )
                            }
                            className="flex-1 rounded-lg border border-brand-text/15 px-2 py-1.5 text-xs"
                          >
                            {paymentMethods.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                          <input
                            value={sp.amountStr}
                            onChange={(e) => handleSplitAmountChange(idx, e.target.value)}
                            className={`w-24 rounded-lg border px-2 py-1.5 text-end text-xs font-semibold tabular-nums outline-none transition focus:border-brand-primary ${
                              sp.locked
                                ? 'border-brand-primary/45 bg-brand-bg/60 text-brand-primary'
                                : 'border-brand-text/15 bg-white text-brand-text'
                            }`}
                          />
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between border-t border-brand-muted pt-2 text-[11px]">
                      <span
                        className={
                          splitSumCents < totalCents
                            ? 'font-semibold text-red-700'
                            : splitSumCents > totalCents
                              ? 'font-semibold text-amber-700'
                              : 'font-semibold text-brand-primary'
                        }
                      >
                        Soma: {formatBRL(splitSumCents)}
                        {splitSumCents < totalCents && ` (faltam ${formatBRL(totalCents - splitSumCents)})`}
                        {splitSumCents > totalCents && ` (excede ${formatBRL(splitSumCents - totalCents)})`}
                      </span>
                      {(splitSumCents !== totalCents || splitPayments.some((sp) => sp.locked)) && (
                        <button
                          type="button"
                          onClick={() =>
                            setSplitPayments((prev) =>
                              buildEqualSplitPayments(totalCents, splitPeopleCount, prev),
                            )
                          }
                          className="font-semibold text-brand-primary hover:underline"
                        >
                          Dividir igual
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={submittingSale || cart.length === 0}
                onClick={handleFinalizeSale}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-primary py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-brand-primary-hover disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {submittingSale ? 'Processando Venda...' : `Finalizar Venda (${formatBRL(totalCents)})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'historico' && (
        <div className="surface-card overflow-hidden rounded-2xl bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                <tr>
                  <th className="px-4 py-3.5">Nº Venda</th>
                  <th className="px-4 py-3.5">Data / Hora</th>
                  <th className="px-4 py-3.5">Cliente</th>
                  <th className="px-4 py-3.5">Operador</th>
                  <th className="px-4 py-3.5">Pagamento</th>
                  <th className="px-4 py-3.5 text-end">Total</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-end">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-muted">
                {sales.map((s) => (
                  <tr key={s.id} className="hover:bg-brand-bg/40">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-brand-primary">
                      {s.saleNumber}
                      {s.isDemo && <Badge tone="warning" className="ms-1.5">Demo</Badge>}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums">{formatDateTimeBR(s.createdAt)}</td>
                    <td className="px-4 py-3 text-xs font-medium">{s.customerName || 'Consumidor Final'}</td>
                    <td className="px-4 py-3 text-xs text-brand-text/75">{s.userName}</td>
                    <td className="px-4 py-3 text-xs">{s.paymentMethod}</td>
                    <td className="px-4 py-3 text-end font-bold tabular-nums text-brand-primary">
                      {formatBRL(s.totalCents)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={s.status === 'CONCLUIDA' ? 'forest' : 'danger'}>
                        {s.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOpenSaleReceipt(s.id)}
                          title="Ver comprovante"
                          className="rounded-lg p-2 text-brand-text/70 hover:bg-brand-muted hover:text-brand-primary"
                        >
                          <Receipt className="h-4 w-4" />
                        </button>
                        {s.status === 'CONCLUIDA' && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(s)}
                            title="Cancelar venda"
                            className="rounded-lg p-2 text-brand-text/70 hover:bg-red-50 hover:text-red-700"
                          >
                            <XCircle className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'sessoes' && (
        <div className="surface-card overflow-hidden rounded-2xl bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                <tr>
                  <th className="px-4 py-3.5">Abertura</th>
                  <th className="px-4 py-3.5">Fechamento</th>
                  <th className="px-4 py-3.5">Operador</th>
                  <th className="px-4 py-3.5 text-end">Saldo Inicial</th>
                  <th className="px-4 py-3.5 text-end">Esperado Espécie</th>
                  <th className="px-4 py-3.5 text-end">Conferido</th>
                  <th className="px-4 py-3.5 text-end">Diferença</th>
                  <th className="px-4 py-3.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-muted">
                {registerHistory.map((r) => (
                  <tr key={r.id} className="hover:bg-brand-bg/40">
                    <td className="px-4 py-3 text-xs tabular-nums">{formatDateTimeBR(r.openedAt)}</td>
                    <td className="px-4 py-3 text-xs tabular-nums">
                      {r.closedAt ? formatDateTimeBR(r.closedAt) : 'Em aberto'}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{r.openedByName}</td>
                    <td className="px-4 py-3 text-end text-xs tabular-nums">
                      {formatBRL(r.openingBalanceCents)}
                    </td>
                    <td className="px-4 py-3 text-end text-xs tabular-nums">
                      {formatBRL(r.expectedCashCents)}
                    </td>
                    <td className="px-4 py-3 text-end text-xs tabular-nums">
                      {r.countedCashCents !== null ? formatBRL(r.countedCashCents) : '—'}
                    </td>
                    <td className="px-4 py-3 text-end text-xs font-bold tabular-nums">
                      {r.differenceCents !== null ? (
                        <span className={r.differenceCents < 0 ? 'text-red-700' : 'text-brand-primary'}>
                          {formatBRL(r.differenceCents)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={r.status === 'ABERTO' ? 'olive' : 'neutral'}>{r.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Quick Customer Modal */}
      <Modal
        open={quickCustOpen}
        onClose={() => setQuickCustOpen(false)}
        title="Cadastro Rápido de Cliente"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleQuickCustomer} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Nome Completo *</label>
            <input
              required
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Telefone / WhatsApp</label>
            <input
              value={qcPhone}
              onChange={(e) => setQcPhone(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">CPF (Opcional)</label>
            <input
              value={qcCpf}
              onChange={(e) => setQcCpf(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setQuickCustOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              Cadastrar
            </button>
          </div>
        </form>
      </Modal>

      {/* Receipt Modal */}
      <Modal
        open={Boolean(receiptSale)}
        onClose={() => setReceiptSale(null)}
        title={`Comprovante ${receiptSale?.saleNumber ?? ''}`}
        maxWidth="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white px-4 py-2 text-xs font-semibold hover:bg-brand-muted"
            >
              <Printer className="h-4 w-4" />
              Imprimir
            </button>
            <button
              type="button"
              onClick={() => setReceiptSale(null)}
              className="rounded-xl bg-brand-primary px-4 py-2 text-xs font-semibold text-white"
            >
              Fechar
            </button>
          </>
        }
      >
        {receiptSale && (
          <div className="space-y-3 text-xs">
            <div className="border-b border-dashed border-brand-text/25 pb-3 text-center">
              {branding.logoUrl && (
                <img
                  src={branding.logoUrl}
                  alt={branding.appName}
                  className="mx-auto mb-1.5 h-10 w-auto object-contain"
                />
              )}
              <p className="font-display text-xl font-bold text-brand-primary">{branding.appName}</p>
              <p className="text-brand-text/65">Comprovante Não Fiscal • {formatDateTimeBR(receiptSale.createdAt)}</p>
              <p className="mt-1 font-mono font-semibold">{receiptSale.saleNumber}</p>
            </div>
            <div className="space-y-1">
              <p>
                <strong>Cliente:</strong> {receiptSale.customerName || 'Consumidor Final'}
              </p>
              <p>
                <strong>Operador:</strong> {receiptSale.userName}
              </p>
            </div>
            <div className="border-y border-dashed border-brand-text/25 py-2">
              {receiptSale.items?.map((item) => (
                <div key={item.id} className="flex justify-between py-1">
                  <div>
                    <p className="font-medium">{item.productName}</p>
                    <p className="text-[11px] text-brand-text/60">
                      {formatQty(item.qty)} {item.unit} × {formatBRL(item.unitPriceCents)}
                    </p>
                  </div>
                  <span className="font-semibold tabular-nums">{formatBRL(item.totalCents)}</span>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatBRL(receiptSale.subtotalCents)}</span>
              </div>
              {receiptSale.totalCents < receiptSale.subtotalCents && (
                <div className="flex justify-between text-brand-secondary">
                  <span>Descontos</span>
                  <span className="tabular-nums">
                    -{formatBRL(receiptSale.subtotalCents - receiptSale.totalCents)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-brand-primary">
                <span>TOTAL</span>
                <span className="tabular-nums">{formatBRL(receiptSale.totalCents)}</span>
              </div>
              {receiptSale.payments?.map((p) => (
                <div key={p.id} className="flex justify-between text-[11px] text-brand-text/75">
                  <span>{p.methodName}</span>
                  <span className="tabular-nums">
                    {formatBRL(p.receivedCents)}
                    {p.changeCents > 0 ? ` (Troco ${formatBRL(p.changeCents)})` : ''}
                  </span>
                </div>
              ))}
            </div>
            {receiptSale.loyaltyPointsEarned > 0 && (
              <div className="rounded-lg bg-brand-bg px-3 py-2 text-center font-medium text-brand-primary">
                +{receiptSale.loyaltyPointsEarned} pontos acumulados no Programa de Fidelidade!
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Cancel Sale Modal */}
      <Modal
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        title={`Cancelar Venda ${cancelTarget?.saleNumber ?? ''}`}
        subtitle="O cancelamento estorna automaticamente o estoque, lotes FEFO, pontos e lançamento financeiro."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCancelSale} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Motivo do Cancelamento *</label>
            <textarea
              required
              minLength={5}
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          {!canCancelDirect && (
            <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5">
              <p className="text-xs font-semibold text-amber-950">
                Autorização Necessária (Gerente ou Administrador)
              </p>
              <input
                type="email"
                required
                placeholder="E-mail do autorizador"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm"
              />
              <input
                type="password"
                required
                placeholder="Senha do autorizador"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm"
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCancelTarget(null)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Voltar
            </button>
            <button
              type="submit"
              disabled={cancelling}
              className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
            >
              {cancelling ? 'Estornando...' : 'Confirmar Cancelamento'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Open Register Modal */}
      <Modal
        open={openRegModal}
        onClose={() => setOpenRegModal(false)}
        title="Abertura de Caixa"
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleOpenRegister} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Fundo de Troco Inicial (R$)</label>
            <input
              required
              value={openingBalanceStr}
              onChange={(e) => setOpeningBalanceStr(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpenRegModal(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              Abrir Caixa
            </button>
          </div>
        </form>
      </Modal>

      {/* Close Register Modal */}
      <Modal
        open={closeRegModal}
        onClose={() => setCloseRegModal(false)}
        title="Fechamento de Caixa"
        maxWidth="max-w-md"
      >
        {currentRegister && (
          <form onSubmit={handleCloseRegister} className="space-y-4">
            <div className="space-y-1.5 rounded-xl bg-brand-bg p-3.5 text-xs">
              <div className="flex justify-between">
                <span>Saldo Inicial:</span>
                <strong className="tabular-nums">{formatBRL(currentRegister.openingBalanceCents)}</strong>
              </div>
              <div className="flex justify-between">
                <span>Vendas na Sessão ({currentRegister.summary?.salesCount ?? 0}):</span>
                <strong className="tabular-nums">
                  {formatBRL(currentRegister.summary?.totalSalesCents ?? 0)}
                </strong>
              </div>
              {currentRegister.summary?.byMethod.map((m) => (
                <div key={m.methodName} className="flex justify-between ps-2 text-brand-text/75">
                  <span>• {m.methodName}</span>
                  <span className="tabular-nums">{formatBRL(m.totalCents)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-brand-text/15 pt-1.5 text-sm font-bold text-brand-primary">
                <span>Esperado em Dinheiro:</span>
                <span className="tabular-nums">{formatBRL(currentRegister.expectedCashCents)}</span>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Valor Conferido em Espécie (R$)</label>
              <input
                required
                value={countedCashStr}
                onChange={(e) => setCountedCashStr(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Observações de Fechamento</label>
              <input
                value={closeRegNotes}
                onChange={(e) => setCloseRegNotes(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloseRegModal(false)}
                className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
              >
                Encerrar Caixa
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

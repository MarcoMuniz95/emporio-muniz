import React, { useCallback, useEffect, useState } from 'react';
import { Award, Cake, Gift, Plus, Sparkles, Tag, Ticket } from 'lucide-react';
import {
  addDaysISODate,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  parseCurrencyInputToCents,
  todayISODateSP,
} from '@shared/formatters';
import type { Category, Coupon, LoyaltyConfig, Product, Promotion } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

interface LoyaltyOverviewPayload {
  config: LoyaltyConfig;
  coupons: Coupon[];
  promotions: Promotion[];
  topMembers: Array<{
    id: number;
    name: string;
    phone: string | null;
    birthDate: string | null;
    loyaltyPoints: number;
    purchaseCount: number;
    totalSpentCents: number;
  }>;
  birthdayCampaignTargets: Array<{
    id: number;
    name: string;
    phone: string | null;
    birthDate: string;
    loyaltyPoints: number;
  }>;
  recentTransactions: Array<{
    id: number;
    customerId: number;
    customerName: string;
    type: string;
    pointsDelta: number;
    balanceAfter: number;
    description: string;
    createdAt: string;
  }>;
}

export function LoyaltyPage() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canManage = hasPermission('loyalty.manage');

  const today = todayISODateSP();
  const [tab, setTab] = useState<'membros' | 'cupons' | 'promocoes' | 'regras'>('membros');
  const [data, setData] = useState<LoyaltyOverviewPayload | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  // Coupon modal
  const [couponModal, setCouponModal] = useState(false);
  const [couponForm, setCouponForm] = useState({
    code: '',
    description: '',
    discountType: 'PERCENTUAL' as 'PERCENTUAL' | 'FIXO',
    valueInput: '10',
    minPurchaseReais: '50,00',
    validFrom: today,
    validUntil: addDaysISODate(today, 30),
    maxUses: '100',
    targetSegment: 'TODOS' as 'TODOS' | 'RECORRENTES' | 'ANIVERSARIANTES' | 'NOVOS',
  });

  // Promotion modal
  const [promoModal, setPromoModal] = useState(false);
  const [promoForm, setPromoForm] = useState({
    name: '',
    description: '',
    discountType: 'PERCENTUAL' as 'PERCENTUAL' | 'FIXO',
    valueInput: '10',
    categoryId: '',
    productId: '',
    startDate: today,
    endDate: addDaysISODate(today, 14),
  });

  // Points adjustment modal
  const [ptsModal, setPtsModal] = useState(false);
  const [ptsTargetId, setPtsTargetId] = useState<number>(0);
  const [ptsTargetName, setPtsTargetName] = useState('');
  const [ptsDelta, setPtsDelta] = useState('50');
  const [ptsType, setPtsType] = useState<'BONUS' | 'AJUSTE' | 'RESGATE'>('BONUS');
  const [ptsDesc, setPtsDesc] = useState('');

  // Config form
  const [cfgForm, setCfgForm] = useState<LoyaltyConfig>({
    pointsPerReal: 1,
    pointValueCents: 5,
    minRedeemPoints: 100,
    minPurchaseCents: 2000,
    expirationDays: 365,
    birthdayBonusPoints: 150,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, catRes, prodRes] = await Promise.all([
        apiFetch<LoyaltyOverviewPayload>('/api/loyalty/overview'),
        apiFetch<{ categories: Category[] }>('/api/products/categories'),
        apiFetch<{ products: Product[] }>('/api/products'),
      ]);
      setData(res);
      if (res.config) setCfgForm(res.config);
      setCategories(catRes.categories);
      setProducts(prodRes.products);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar fidelidade',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const discountValue =
        couponForm.discountType === 'PERCENTUAL'
          ? Math.round((Number(couponForm.valueInput.replace(',', '.')) || 0) * 100)
          : parseCurrencyInputToCents(couponForm.valueInput);

      await apiFetch('/api/loyalty/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: couponForm.code,
          description: couponForm.description,
          discountType: couponForm.discountType,
          discountValue,
          minPurchaseCents: parseCurrencyInputToCents(couponForm.minPurchaseReais),
          validFrom: couponForm.validFrom,
          validUntil: couponForm.validUntil,
          maxUses: couponForm.maxUses ? Number(couponForm.maxUses) : null,
          targetSegment: couponForm.targetSegment,
          active: true,
        }),
      });
      toast({ title: 'Cupom criado com sucesso' });
      setCouponModal(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao criar cupom',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const discountValue =
        promoForm.discountType === 'PERCENTUAL'
          ? Math.round((Number(promoForm.valueInput.replace(',', '.')) || 0) * 100)
          : parseCurrencyInputToCents(promoForm.valueInput);

      await apiFetch('/api/loyalty/promotions', {
        method: 'POST',
        body: JSON.stringify({
          name: promoForm.name,
          description: promoForm.description,
          discountType: promoForm.discountType,
          discountValue,
          categoryId: promoForm.categoryId ? Number(promoForm.categoryId) : null,
          productId: promoForm.productId ? Number(promoForm.productId) : null,
          startDate: promoForm.startDate,
          endDate: promoForm.endDate,
          active: true,
        }),
      });
      toast({ title: 'Promoção criada com sucesso' });
      setPromoModal(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao criar promoção',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const raw = Math.trunc(Number(ptsDelta) || 0);
      const signed = ptsType === 'RESGATE' ? -Math.abs(raw) : raw;
      await apiFetch('/api/loyalty/points/adjust', {
        method: 'POST',
        body: JSON.stringify({
          customerId: ptsTargetId,
          pointsDelta: signed,
          type: ptsType,
          description: ptsDesc,
        }),
      });
      toast({ title: 'Pontuação atualizada' });
      setPtsModal(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao ajustar pontos',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleBirthdayCampaign = async () => {
    try {
      const res = await apiFetch<{ rewardedCount: number; bonusPoints: number }>(
        '/api/loyalty/campaigns/birthday-bonus',
        { method: 'POST' },
      );
      toast({
        title: 'Campanha de Aniversário executada!',
        description:
          res.rewardedCount > 0
            ? `${res.rewardedCount} aniversariante(s) receberam +${res.bonusPoints} pontos.`
            : 'Todos os aniversariantes deste mês já receberam o bônus.',
      });
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro na campanha de aniversário',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ loyaltyConfig: cfgForm }),
      });
      toast({ title: 'Regras de fidelidade atualizadas' });
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar regras',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  if (loading && !data) {
    return <div className="py-12 text-center text-sm text-brand-text/60">Carregando programa de fidelidade...</div>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Programa de Fidelidade & Campanhas"
        subtitle="Acúmulo e resgate de pontos, cupons de desconto, promoções e benefícios de aniversário."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="surface-card flex flex-wrap gap-1 rounded-xl bg-white p-1">
              {[
                { id: 'membros', label: 'Membros & Pontos' },
                { id: 'cupons', label: 'Cupons' },
                { id: 'promocoes', label: 'Promoções' },
                { id: 'regras', label: 'Regras' },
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
              <button
                type="button"
                onClick={handleBirthdayCampaign}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-secondary ps-3 pe-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-secondary-hover"
              >
                <Cake className="h-3.5 w-3.5" />
                Bonificar Aniversariantes
              </button>
            )}
          </div>
        }
      />

      {data && tab === 'membros' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="surface-card overflow-hidden rounded-2xl bg-white lg:col-span-2">
            <div className="border-b border-brand-muted px-5 py-4">
              <h2 className="text-base font-semibold text-brand-text">Ranking de Pontuação dos Clientes</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                  <tr>
                    <th className="px-4 py-3">Cliente</th>
                    <th className="px-4 py-3 text-end">Compras</th>
                    <th className="px-4 py-3 text-end">Total Gasto</th>
                    <th className="px-4 py-3 text-end">Saldo Pontos</th>
                    <th className="px-4 py-3 text-end">Equivalente</th>
                    {canManage && <th className="px-4 py-3 text-end">Ação</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-muted">
                  {data.topMembers.map((m) => (
                    <tr key={m.id} className="hover:bg-brand-bg/40">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-brand-text">{m.name}</p>
                        <p className="text-xs text-brand-text/60">{m.phone || '—'}</p>
                      </td>
                      <td className="px-4 py-3 text-end text-xs tabular-nums">{m.purchaseCount}</td>
                      <td className="px-4 py-3 text-end text-xs tabular-nums">
                        {formatBRL(m.totalSpentCents)}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <Badge tone="forest">{m.loyaltyPoints} pts</Badge>
                      </td>
                      <td className="px-4 py-3 text-end text-xs font-semibold tabular-nums text-brand-secondary">
                        {formatBRL(m.loyaltyPoints * cfgForm.pointValueCents)}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => {
                              setPtsTargetId(m.id);
                              setPtsTargetName(m.name);
                              setPtsDelta('50');
                              setPtsType('BONUS');
                              setPtsDesc('Bonificação especial de fidelidade');
                              setPtsModal(true);
                            }}
                            className="rounded-lg bg-brand-primary/10 px-2.5 py-1 text-xs font-semibold text-brand-primary hover:bg-brand-primary hover:text-white"
                          >
                            Ajustar / Resgatar
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-4">
            <div className="surface-card rounded-2xl bg-white p-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-brand-primary">
                <Cake className="h-4 w-4 text-brand-secondary" />
                Aniversariantes do Mês ({data.birthdayCampaignTargets.length})
              </h3>
              {data.birthdayCampaignTargets.length === 0 ? (
                <p className="text-xs text-brand-text/60">Nenhum aniversariante este mês.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {data.birthdayCampaignTargets.map((b) => (
                    <li
                      key={b.id}
                      className="flex items-center justify-between rounded-xl bg-brand-bg/70 px-3 py-2"
                    >
                      <div>
                        <p className="font-semibold">{b.name}</p>
                        <p className="text-[11px] text-brand-text/65">
                          Dia {formatDateBR(b.birthDate).slice(0, 5)} • {b.loyaltyPoints} pts
                        </p>
                      </div>
                      <Gift className="h-4 w-4 text-brand-secondary" />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="surface-card rounded-2xl bg-white p-5">
              <h3 className="mb-3 text-sm font-semibold text-brand-text">Últimas Movimentações</h3>
              <div className="max-h-72 space-y-2 overflow-y-auto overscroll-contain text-xs">
                {data.recentTransactions.length === 0 ? (
                  <p className="text-brand-text/60">Sem transações recentes.</p>
                ) : (
                  data.recentTransactions.map((t) => (
                    <div key={t.id} className="rounded-xl border border-brand-muted p-2.5">
                      <div className="flex justify-between font-semibold">
                        <span>{t.customerName}</span>
                        <span className={t.pointsDelta >= 0 ? 'text-brand-primary' : 'text-red-700'}>
                          {t.pointsDelta >= 0 ? '+' : ''}
                          {t.pointsDelta} pts
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-brand-text/70">{t.description}</p>
                      <p className="mt-0.5 text-[10px] text-brand-text/50">
                        {formatDateTimeBR(t.createdAt)} • Saldo: {t.balanceAfter} pts
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {data && tab === 'cupons' && (
        <div className="space-y-4">
          {canManage && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setCouponModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Novo Cupom
              </button>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {data.coupons.map((cp) => (
              <div
                key={cp.id}
                className="surface-card flex flex-col justify-between rounded-2xl bg-white p-5"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-primary px-3 py-1 font-mono text-xs font-bold text-brand-bg">
                      <Ticket className="h-3.5 w-3.5" />
                      {cp.code}
                    </span>
                    <Badge tone={cp.active ? 'olive' : 'neutral'}>
                      {cp.active ? 'Ativo' : 'Inativo'}
                    </Badge>
                  </div>
                  <p className="mt-3 text-sm font-semibold text-brand-text">{cp.description}</p>
                  <p className="mt-1 text-xs text-brand-text/65">
                    Desconto:{' '}
                    <strong>
                      {cp.discountType === 'PERCENTUAL'
                        ? `${(cp.discountValue / 100).toFixed(1)}%`
                        : formatBRL(cp.discountValue)}
                    </strong>{' '}
                    • Mínimo: {formatBRL(cp.minPurchaseCents)}
                  </p>
                  <p className="mt-1 text-xs text-brand-text/65">
                    Validade: {formatDateBR(cp.validFrom)} a {formatDateBR(cp.validUntil)}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-brand-muted pt-3 text-xs">
                  <span>
                    Usos: {cp.usedCount}
                    {cp.maxUses ? ` / ${cp.maxUses}` : ''} • Segmento: {cp.targetSegment}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() =>
                        apiFetch(`/api/loyalty/coupons/${cp.id}/toggle`, { method: 'PATCH' }).then(
                          () => void loadData(),
                        )
                      }
                      className="font-semibold text-brand-primary hover:underline"
                    >
                      {cp.active ? 'Desativar' : 'Ativar'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {data && tab === 'promocoes' && (
        <div className="space-y-4">
          {canManage && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPromoModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Nova Promoção
              </button>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {data.promotions.map((pr) => (
              <div
                key={pr.id}
                className="surface-card flex flex-col justify-between rounded-2xl bg-white p-5"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-primary">
                      <Sparkles className="h-4 w-4 text-brand-secondary" />
                      {pr.categoryName || pr.productName || 'Campanha Geral'}
                    </span>
                    <Badge tone={pr.active ? 'forest' : 'neutral'}>
                      {pr.active ? 'Ativa' : 'Inativa'}
                    </Badge>
                  </div>
                  <h3 className="mt-2 text-base font-semibold">{pr.name}</h3>
                  <p className="mt-1 text-xs text-brand-text/70">{pr.description}</p>
                  <p className="mt-2 text-xs text-brand-secondary font-semibold">
                    Benefício:{' '}
                    {pr.discountType === 'PERCENTUAL'
                      ? `${(pr.discountValue / 100).toFixed(1)}% OFF`
                      : `${formatBRL(pr.discountValue)} OFF`}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-brand-muted pt-3 text-xs">
                  <span>
                    {formatDateBR(pr.startDate)} a {formatDateBR(pr.endDate)}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() =>
                        apiFetch(`/api/loyalty/promotions/${pr.id}/toggle`, { method: 'PATCH' }).then(
                          () => void loadData(),
                        )
                      }
                      className="font-semibold text-brand-primary hover:underline"
                    >
                      {pr.active ? 'Pausar' : 'Ativar'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'regras' && (
        <form
          onSubmit={handleSaveRules}
          className="surface-card max-w-2xl space-y-4 rounded-2xl bg-white p-6"
        >
          <div className="flex items-center gap-2 border-b border-brand-muted pb-3">
            <Award className="h-5 w-5 text-brand-primary" />
            <h2 className="text-base font-semibold text-brand-text">Regras Configuráveis de Pontuação</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Pontos por R$ 1,00 gasto</label>
              <input
                type="number"
                step="0.1"
                min="0"
                disabled={!canManage}
                value={cfgForm.pointsPerReal}
                onChange={(e) => setCfgForm({ ...cfgForm, pointsPerReal: Number(e.target.value) })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Valor de cada ponto no resgate (centavos)</label>
              <input
                type="number"
                min="1"
                disabled={!canManage}
                value={cfgForm.pointValueCents}
                onChange={(e) => setCfgForm({ ...cfgForm, pointValueCents: Number(e.target.value) })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Mínimo de pontos para resgate</label>
              <input
                type="number"
                min="1"
                disabled={!canManage}
                value={cfgForm.minRedeemPoints}
                onChange={(e) => setCfgForm({ ...cfgForm, minRedeemPoints: Number(e.target.value) })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Bônus de aniversário (pontos)</label>
              <input
                type="number"
                min="0"
                disabled={!canManage}
                value={cfgForm.birthdayBonusPoints}
                onChange={(e) => setCfgForm({ ...cfgForm, birthdayBonusPoints: Number(e.target.value) })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>
          {canManage && (
            <button
              type="submit"
              className="rounded-xl bg-brand-primary px-5 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              Salvar Regras
            </button>
          )}
        </form>
      )}

      {/* Coupon Modal */}
      <Modal open={couponModal} onClose={() => setCouponModal(false)} title="Novo Cupom de Desconto" maxWidth="max-w-lg">
        <form onSubmit={handleCreateCoupon} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Código do Cupom *</label>
              <div className="relative">
                <Tag className="pointer-events-none absolute top-1/2 start-3 h-3.5 w-3.5 -translate-y-1/2 text-brand-text/40" />
                <input
                  required
                  value={couponForm.code}
                  onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
                  placeholder="VINHOS15"
                  className="w-full rounded-xl border border-brand-text/15 py-2 pe-3 ps-8 text-sm uppercase"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Público Alvo</label>
              <select
                value={couponForm.targetSegment}
                onChange={(e) =>
                  setCouponForm({
                    ...couponForm,
                    targetSegment: e.target.value as typeof couponForm.targetSegment,
                  })
                }
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                <option value="TODOS">Todos os clientes</option>
                <option value="RECORRENTES">Clientes recorrentes</option>
                <option value="ANIVERSARIANTES">Aniversariantes do mês</option>
                <option value="NOVOS">Novos clientes</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Descrição *</label>
            <input
              required
              value={couponForm.description}
              onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Tipo Desconto</label>
              <select
                value={couponForm.discountType}
                onChange={(e) =>
                  setCouponForm({ ...couponForm, discountType: e.target.value as 'PERCENTUAL' | 'FIXO' })
                }
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                <option value="PERCENTUAL">Percentual (%)</option>
                <option value="FIXO">Valor Fixo (R$)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                {couponForm.discountType === 'PERCENTUAL' ? 'Percentual (%)' : 'Valor (R$)'}
              </label>
              <input
                required
                value={couponForm.valueInput}
                onChange={(e) => setCouponForm({ ...couponForm, valueInput: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Compra Mínima (R$)</label>
              <input
                value={couponForm.minPurchaseReais}
                onChange={(e) => setCouponForm({ ...couponForm, minPurchaseReais: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Válido de</label>
              <input
                type="date"
                required
                value={couponForm.validFrom}
                onChange={(e) => setCouponForm({ ...couponForm, validFrom: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Válido até</label>
              <input
                type="date"
                required
                value={couponForm.validUntil}
                onChange={(e) => setCouponForm({ ...couponForm, validUntil: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Limite de Usos</label>
              <input
                type="number"
                min="1"
                value={couponForm.maxUses}
                onChange={(e) => setCouponForm({ ...couponForm, maxUses: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCouponModal(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              Criar Cupom
            </button>
          </div>
        </form>
      </Modal>

      {/* Promo Modal */}
      <Modal open={promoModal} onClose={() => setPromoModal(false)} title="Nova Promoção Especial" maxWidth="max-w-lg">
        <form onSubmit={handleCreatePromo} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Nome da Campanha *</label>
            <input
              required
              value={promoForm.name}
              onChange={(e) => setPromoForm({ ...promoForm, name: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Descrição *</label>
            <input
              required
              value={promoForm.description}
              onChange={(e) => setPromoForm({ ...promoForm, description: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Categoria Alvo</label>
              <select
                value={promoForm.categoryId}
                onChange={(e) => setPromoForm({ ...promoForm, categoryId: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                <option value="">Todas as categorias</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Produto Específico</label>
              <select
                value={promoForm.productId}
                onChange={(e) => setPromoForm({ ...promoForm, productId: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                <option value="">Qualquer produto</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Tipo</label>
              <select
                value={promoForm.discountType}
                onChange={(e) =>
                  setPromoForm({ ...promoForm, discountType: e.target.value as 'PERCENTUAL' | 'FIXO' })
                }
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                <option value="PERCENTUAL">Percentual (%)</option>
                <option value="FIXO">Fixo (R$)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Valor</label>
              <input
                required
                value={promoForm.valueInput}
                onChange={(e) => setPromoForm({ ...promoForm, valueInput: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Fim</label>
              <input
                type="date"
                required
                value={promoForm.endDate}
                onChange={(e) => setPromoForm({ ...promoForm, endDate: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPromoModal(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              Criar Promoção
            </button>
          </div>
        </form>
      </Modal>

      {/* Adjust Points Modal */}
      <Modal
        open={ptsModal}
        onClose={() => setPtsModal(false)}
        title={`Pontos de Fidelidade — ${ptsTargetName}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAdjustPoints} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">Operação</label>
              <select
                value={ptsType}
                onChange={(e) => setPtsType(e.target.value as typeof ptsType)}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
              >
                <option value="BONUS">Bonificação (+)</option>
                <option value="RESGATE">Resgate Manual (-)</option>
                <option value="AJUSTE">Ajuste (+/-)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Pontos</label>
              <input
                type="number"
                required
                value={ptsDelta}
                onChange={(e) => setPtsDelta(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Motivo / Descrição *</label>
            <input
              required
              minLength={3}
              value={ptsDesc}
              onChange={(e) => setPtsDesc(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPtsModal(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              Confirmar
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

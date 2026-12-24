import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Cake,
  Download,
  Edit3,
  Eye,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  formatBRL,
  formatCPF,
  formatDateBR,
  formatDateTimeBR,
  formatQty,
  maskCPF,
} from '@shared/formatters';
import type { Customer } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

const SEGMENT_META: Record<string, { label: string; tone: BadgeTone }> = {
  VIP: { label: 'VIP', tone: 'forest' },
  RECORRENTE: { label: 'Recorrente', tone: 'olive' },
  NOVO: { label: 'Novo', tone: 'neutral' },
  INATIVO: { label: 'Inativo', tone: 'danger' },
  SEM_COMPRAS: { label: 'Sem compras', tone: 'neutral' },
};

interface CustomerDetailPayload {
  customer: Customer & {
    avgFrequencyDays: number | null;
    favoriteProducts: Array<{
      productId: number;
      productName: string;
      totalQty: number;
      totalCents: number;
    }>;
  };
  sales: Array<{
    id: number;
    saleNumber: string;
    totalCents: number;
    paymentMethod: string;
    loyaltyPointsEarned: number;
    status: string;
    createdAt: string;
  }>;
  loyaltyHistory: Array<{
    id: number;
    type: string;
    pointsDelta: number;
    balanceAfter: number;
    description: string;
    createdAt: string;
  }>;
}

export function CustomersPage() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canManage = hasPermission('customers.manage');
  const canLgpd = hasPermission('customers.lgpd');

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [summary, setSummary] = useState({
    total: 0,
    vip: 0,
    recorrente: 0,
    novo: 0,
    inativo: 0,
    aniversariantesMes: 0,
  });
  const [search, setSearch] = useState('');
  const [segmentFilter, setSegmentFilter] = useState('ALL');
  const [birthdaysOnly, setBirthdaysOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  // Create / edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<{
    id?: number;
    name: string;
    cpf: string;
    phone: string;
    email: string;
    birthDate: string;
    address: string;
    notes: string;
    lgpdConsent: boolean;
    active: boolean;
  }>({
    name: '',
    cpf: '',
    phone: '',
    email: '',
    birthDate: '',
    address: '',
    notes: '',
    lgpdConsent: true,
    active: true,
  });

  // Detail modal
  const [detail, setDetail] = useState<CustomerDetailPayload | null>(null);
  const [anonymizeTarget, setAnonymizeTarget] = useState<Customer | null>(null);
  const [anonymizing, setAnonymizing] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ segment: segmentFilter });
      if (search) params.set('search', search);
      if (birthdaysOnly) params.set('birthdays', 'true');

      const res = await apiFetch<{ customers: Customer[]; summary: typeof summary }>(
        `/api/customers?${params.toString()}`,
      );
      setCustomers(res.customers);
      setSummary(res.summary);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar clientes',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [search, segmentFilter, birthdaysOnly, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openNew = () => {
    setForm({
      name: '',
      cpf: '',
      phone: '',
      email: '',
      birthDate: '',
      address: '',
      notes: '',
      lgpdConsent: true,
      active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setForm({
      id: c.id,
      name: c.name,
      cpf: c.cpf ? formatCPF(c.cpf) : '',
      phone: c.phone ?? '',
      email: c.email ?? '',
      birthDate: c.birthDate ?? '',
      address: c.address ?? '',
      notes: c.notes ?? '',
      lgpdConsent: c.lgpdConsent,
      active: c.active,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        cpf: form.cpf || null,
        phone: form.phone || null,
        email: form.email || null,
        birthDate: form.birthDate || null,
        address: form.address || null,
        notes: form.notes || null,
      };
      if (form.id) {
        await apiFetch(`/api/customers/${form.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast({ title: 'Cliente atualizado com sucesso' });
      } else {
        await apiFetch('/api/customers', { method: 'POST', body: JSON.stringify(payload) });
        toast({ title: 'Cliente cadastrado com sucesso' });
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar cliente',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (id: number) => {
    try {
      const res = await apiFetch<CustomerDetailPayload>(`/api/customers/${id}`);
      setDetail(res);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar histórico do cliente',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleLgpdExport = async (id: number) => {
    try {
      const data = await apiFetch<Record<string, unknown>>(`/api/customers/${id}/lgpd-export`);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lgpd-cliente-${id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: 'Portabilidade LGPD exportada' });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao exportar dados LGPD',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleLgpdAnonymize = async () => {
    if (!anonymizeTarget) return;
    setAnonymizing(true);
    try {
      await apiFetch(`/api/customers/${anonymizeTarget.id}/lgpd-anonymize`, { method: 'POST' });
      toast({ title: 'Dados pessoais anonimizados conforme LGPD' });
      setAnonymizeTarget(null);
      setDetail(null);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao anonimizar cliente',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setAnonymizing(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="CRM — Gestão de Clientes"
        subtitle="Histórico de consumo, recorrência, preferências, aniversariantes e conformidade LGPD."
        actions={
          canManage && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover"
            >
              <Plus className="h-4 w-4" />
              Novo Cliente
            </button>
          )
        }
      />

      {/* Segment Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {[
          { key: 'ALL', label: 'Total Ativos', value: summary.total, icon: Users },
          { key: 'VIP', label: 'Clientes VIP', value: summary.vip, icon: Award },
          { key: 'RECORRENTE', label: 'Recorrentes', value: summary.recorrente, icon: UserCheck },
          { key: 'NOVO', label: 'Novos', value: summary.novo, icon: Users },
          { key: 'INATIVO', label: 'Inativos', value: summary.inativo, icon: ShieldAlert },
        ].map((item) => {
          const Icon = item.icon;
          const active = segmentFilter === item.key && !birthdaysOnly;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setBirthdaysOnly(false);
                setSegmentFilter(item.key);
              }}
              className={`surface-card-interactive rounded-2xl bg-white p-4 text-start ${
                active ? '!border-brand-primary ring-2 ring-brand-primary/20' : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-brand-text/65">
                <span className="truncate">{item.label}</span>
                <Icon className="h-4 w-4 shrink-0 text-brand-secondary" />
              </div>
              <p className="mt-1.5 text-2xl font-bold text-brand-text tabular-nums">{item.value}</p>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setBirthdaysOnly((b) => !b)}
          className={`rounded-2xl border p-4 text-start shadow-xs transition hover:shadow-sm ${
            birthdaysOnly
              ? 'border-brand-primary bg-brand-primary text-white'
              : 'border-brand-secondary/30 bg-brand-bg text-brand-primary'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs opacity-85">
            <span className="truncate">Aniversariantes</span>
            <Cake className="h-4 w-4 shrink-0" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tabular-nums">{summary.aniversariantesMes}</p>
        </button>
      </div>

      {/* Filters */}
      <div className="surface-card grid items-center gap-3 rounded-2xl bg-white p-4 sm:grid-cols-3">
        <div className="relative sm:col-span-2">
          <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar cliente por nome, telefone, CPF ou e-mail..."
            className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2 pe-3 ps-9 text-sm outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>
        <select
          value={segmentFilter}
          onChange={(e) => setSegmentFilter(e.target.value)}
          className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
        >
          <option value="ALL">Todas as classificações</option>
          <option value="VIP">VIP</option>
          <option value="RECORRENTE">Recorrentes</option>
          <option value="NOVO">Novos</option>
          <option value="INATIVO">Inativos</option>
          <option value="SEM_COMPRAS">Sem compras</option>
        </select>
      </div>

      {/* Table */}
      <div className="surface-card overflow-hidden rounded-2xl bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-start text-xs sm:text-sm">
            <thead className="bg-brand-muted/60 text-[11px] font-semibold uppercase text-brand-text/70">
              <tr>
                <th className="px-3 py-3">Cliente</th>
                <th className="px-3 py-3">Contato</th>
                <th className="px-3 py-3">Segmento</th>
                <th className="px-3 py-3 text-end">Compras</th>
                <th className="px-3 py-3 text-end">Total</th>
                <th className="px-3 py-3 text-end">Ticket</th>
                <th className="px-3 py-3 text-end">Pontos</th>
                <th className="px-3 py-3">Última</th>
                <th className="px-3 py-3 text-end">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-muted">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-xs">
                    Carregando clientes...
                  </td>
                </tr>
              ) : customers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-xs text-brand-text/60">
                    Nenhum cliente encontrado.
                  </td>
                </tr>
              ) : (
                customers.map((c) => {
                  const seg = SEGMENT_META[c.segment ?? 'SEM_COMPRAS'];
                  return (
                    <tr key={c.id} className="hover:bg-brand-bg/40">
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-brand-text">{c.name}</span>
                          {c.isDemo && <Badge tone="warning">Demo</Badge>}
                          {c.lgpdConsent && (
                            <span title="Consentimento LGPD registrado">
                              <ShieldCheck className="h-3.5 w-3.5 text-brand-secondary" />
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-brand-text/60">
                          {c.cpf ? `CPF: ${maskCPF(c.cpf)}` : 'CPF não informado'}
                          {c.birthDate ? ` • Nasc.: ${formatDateBR(c.birthDate)}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-brand-text/80">
                        <p className="whitespace-nowrap">{c.phone || '—'}</p>
                        <p className="text-[11px] text-brand-text/55">{c.email || ''}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge tone={seg.tone}>{seg.label}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-end text-xs font-medium tabular-nums">
                        {c.purchaseCount ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-end whitespace-nowrap font-semibold tabular-nums text-brand-primary">
                        {formatBRL(c.totalSpentCents ?? 0)}
                      </td>
                      <td className="px-3 py-2.5 text-end whitespace-nowrap text-xs tabular-nums">
                        {formatBRL(c.avgTicketCents ?? 0)}
                      </td>
                      <td className="px-3 py-2.5 text-end">
                        <Badge tone="olive">{c.loyaltyPoints} pts</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-xs whitespace-nowrap tabular-nums text-brand-text/75">
                        {c.lastPurchaseAt ? formatDateBR(c.lastPurchaseAt) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-end">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void openDetail(c.id)}
                            title="Ficha 360° e histórico"
                            className="rounded-lg p-2 text-brand-text/70 hover:bg-brand-muted hover:text-brand-primary"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              title="Editar cliente"
                              className="rounded-lg p-2 text-brand-text/70 hover:bg-brand-muted hover:text-brand-primary"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? 'Editar Cliente' : 'Cadastrar Novo Cliente'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Nome Completo *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">CPF (Opcional)</label>
              <input
                value={form.cpf}
                onChange={(e) => setForm({ ...form, cpf: e.target.value })}
                placeholder="000.000.000-00"
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Telefone / WhatsApp</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="(11) 99999-9999"
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">E-mail</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Data de Nascimento</label>
              <input
                type="date"
                value={form.birthDate}
                onChange={(e) => setForm({ ...form, birthDate: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Endereço</label>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Preferências / Observações</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-xl bg-brand-bg p-3.5 text-xs">
            <label className="flex cursor-pointer items-center gap-2 font-medium text-brand-primary">
              <input
                type="checkbox"
                checked={form.lgpdConsent}
                onChange={(e) => setForm({ ...form, lgpdConsent: e.target.checked })}
                className="h-4 w-4 accent-brand-primary"
              />
              <span>
                Cliente consentiu com o tratamento de dados para programa de fidelidade e histórico de compras (LGPD)
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
                className="h-4 w-4 accent-brand-primary"
              />
              <span>Cadastro ativo</span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              {saving ? 'Salvando...' : 'Salvar Cliente'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Customer 360 Detail Modal */}
      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail?.customer.name ?? 'Ficha do Cliente'}
        subtitle={
          detail
            ? `${detail.customer.phone || 'Sem telefone'} • ${detail.customer.email || 'Sem e-mail'}`
            : undefined
        }
        maxWidth="max-w-3xl"
      >
        {detail && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-brand-bg p-3">
                <p className="text-[11px] text-brand-text/70">Total Comprado</p>
                <p className="mt-1 text-lg font-bold text-brand-primary tabular-nums">
                  {formatBRL(detail.customer.totalSpentCents ?? 0)}
                </p>
              </div>
              <div className="rounded-xl bg-brand-muted p-3">
                <p className="text-[11px] text-brand-text/70">Ticket Médio</p>
                <p className="mt-1 text-lg font-bold tabular-nums">
                  {formatBRL(detail.customer.avgTicketCents ?? 0)}
                </p>
              </div>
              <div className="rounded-xl bg-brand-muted p-3">
                <p className="text-[11px] text-brand-text/70">Frequência</p>
                <p className="mt-1 text-sm font-bold">
                  {detail.customer.purchaseCount ?? 0} compra(s)
                  {detail.customer.avgFrequencyDays
                    ? ` (a cada ${detail.customer.avgFrequencyDays}d)`
                    : ''}
                </p>
              </div>
              <div className="rounded-xl bg-brand-bg p-3">
                <p className="text-[11px] text-brand-text/70">Fidelidade</p>
                <p className="mt-1 text-lg font-bold text-brand-primary tabular-nums">
                  {detail.customer.loyaltyPoints} pts
                </p>
              </div>
            </div>

            {/* Produtos preferidos */}
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-brand-text/70">
                Produtos Preferidos
              </h4>
              {detail.customer.favoriteProducts.length === 0 ? (
                <p className="text-xs text-brand-text/60">Ainda sem compras concluídas.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {detail.customer.favoriteProducts.map((fp) => (
                    <div
                      key={fp.productId}
                      className="rounded-xl border border-brand-text/10 bg-white px-3 py-2 text-xs"
                    >
                      <p className="font-semibold text-brand-text">{fp.productName}</p>
                      <p className="text-brand-secondary">
                        {formatQty(fp.totalQty)} un/kg • {formatBRL(fp.totalCents)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Histórico de compras */}
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-brand-text/70">
                Histórico de Compras
              </h4>
              <div className="max-h-52 overflow-y-auto overscroll-contain rounded-xl border border-brand-muted">
                <table className="w-full text-start text-xs">
                  <thead className="bg-brand-muted font-semibold">
                    <tr>
                      <th className="px-3 py-2">Venda</th>
                      <th className="px-3 py-2">Data</th>
                      <th className="px-3 py-2">Pagamento</th>
                      <th className="px-3 py-2 text-end">Total</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-brand-muted">
                    {detail.sales.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-brand-text/60">
                          Sem vendas registradas.
                        </td>
                      </tr>
                    ) : (
                      detail.sales.map((s) => (
                        <tr key={s.id}>
                          <td className="px-3 py-2 font-mono font-semibold">{s.saleNumber}</td>
                          <td className="px-3 py-2 tabular-nums">{formatDateTimeBR(s.createdAt)}</td>
                          <td className="px-3 py-2">{s.paymentMethod}</td>
                          <td className="px-3 py-2 text-end font-semibold tabular-nums">
                            {formatBRL(s.totalCents)}
                          </td>
                          <td className="px-3 py-2">
                            <Badge tone={s.status === 'CONCLUIDA' ? 'forest' : 'danger'}>
                              {s.status}
                            </Badge>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* LGPD Controls */}
            {canLgpd && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-text/10 bg-brand-muted/60 p-3.5 text-xs">
                <div>
                  <p className="font-semibold text-brand-text">Governança e Direitos LGPD (Lei 13.709/2018)</p>
                  <p className="text-brand-text/65">
                    Consentimento: {detail.customer.lgpdConsent ? 'Concedido' : 'Não registrado'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleLgpdExport(detail.customer.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-brand-text/15 bg-white px-3 py-1.5 font-semibold hover:bg-brand-bg"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exportar Dados (JSON)
                  </button>
                  {!detail.customer.anonymized && (
                    <button
                      type="button"
                      onClick={() => setAnonymizeTarget(detail.customer)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white hover:bg-red-800"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Anonimizar Cliente
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(anonymizeTarget)}
        onClose={() => setAnonymizeTarget(null)}
        onConfirm={handleLgpdAnonymize}
        loading={anonymizing}
        title="Anonimizar Dados Pessoais (LGPD)"
        description={`Esta ação removerá permanentemente nome, CPF, telefone, e-mail, data de nascimento e endereço de "${anonymizeTarget?.name}", preservando apenas os registros financeiros agregados. Deseja prosseguir?`}
        confirmLabel="Anonimizar Permanentemente"
      />
    </div>
  );
}

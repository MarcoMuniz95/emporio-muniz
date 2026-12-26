import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Bell,
  Cake,
  CalendarClock,
  CreditCard,
  RefreshCw,
  X,
} from 'lucide-react';
import { formatBRL, formatDateBR, formatQty } from '@shared/formatters';
import { Badge } from '@/components/ui/Badge';

export interface SidebarAlertsData {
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
}

type AlertFilter = 'ALL' | 'STOCK' | 'VALIDITY' | 'FINANCIAL' | 'BIRTHDAYS';

interface AlertsDrawerProps {
  open: boolean;
  onClose: () => void;
  alerts: SidebarAlertsData;
  loading: boolean;
  onRefresh: () => void;
}

export function AlertsDrawer({ open, onClose, alerts, loading, onRefresh }: AlertsDrawerProps) {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<AlertFilter>('ALL');

  if (!open) return null;

  const operationalCount =
    alerts.lowStock.length + alerts.expiringBatches.length + alerts.dueFinancials.length;

  const goTo = (path: string) => {
    onClose();
    navigate(path);
  };

  const tabs: Array<{ id: AlertFilter; label: string; count: number }> = [
    { id: 'ALL', label: 'Todos', count: operationalCount + alerts.birthdayCustomers.length },
    { id: 'STOCK', label: 'Estoque', count: alerts.lowStock.length },
    { id: 'VALIDITY', label: 'Validade', count: alerts.expiringBatches.length },
    { id: 'FINANCIAL', label: 'Contas', count: alerts.dueFinancials.length },
    { id: 'BIRTHDAYS', label: 'Aniv.', count: alerts.birthdayCustomers.length },
  ];

  const showStock = filter === 'ALL' || filter === 'STOCK';
  const showValidity = filter === 'ALL' || filter === 'VALIDITY';
  const showFinancial = filter === 'ALL' || filter === 'FINANCIAL';
  const showBirthdays = filter === 'ALL' || filter === 'BIRTHDAYS';

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-brand-text/40 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <aside className="relative z-10 flex h-dvh w-full max-w-md flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-brand-muted px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-primary/10 text-brand-primary">
              <Bell className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-brand-text">
                Notificações e Alertas
              </h2>
              <p className="truncate text-[11px] text-brand-text/60">
                {operationalCount} alerta(s) operacional(is)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              title="Atualizar alertas"
              className="rounded-lg p-2 text-brand-text/65 transition hover:bg-brand-muted hover:text-brand-primary disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Fechar painel"
              className="rounded-lg p-2 text-brand-text/65 transition hover:bg-brand-muted hover:text-brand-text"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter pills */}
        <div className="flex flex-wrap gap-1.5 border-b border-brand-muted bg-brand-bg/50 px-4 py-2.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                filter === t.id
                  ? 'bg-brand-primary text-white'
                  : 'bg-white text-brand-text/75 hover:bg-brand-muted'
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                  filter === t.id
                    ? 'bg-white/20 text-white'
                    : 'bg-brand-muted text-brand-text/70'
                }`}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="safe-pb flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          {showStock && (
            <section className="rounded-2xl border border-brand-muted bg-brand-muted/45 p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-text">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  Estoque Baixo
                </span>
                <button
                  type="button"
                  onClick={() => goTo('/estoque')}
                  className="text-xs font-semibold text-brand-primary hover:underline"
                >
                  Ver tudo
                </button>
              </div>
              {alerts.lowStock.length === 0 ? (
                <p className="text-xs text-brand-text/55">
                  Todos os produtos estão acima do estoque mínimo.
                </p>
              ) : (
                <ul className="space-y-2">
                  {alerts.lowStock.map((p) => (
                    <li
                      key={p.id}
                      onClick={() => goTo('/estoque')}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs shadow-2xs transition hover:ring-1 hover:ring-brand-primary/30"
                    >
                      <span className="min-w-0 flex-1 truncate font-medium text-brand-text">
                        {p.name}
                      </span>
                      <Badge tone="warning">
                        {formatQty(p.stockQty)} / {formatQty(p.minStock)} {p.unit}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {showValidity && (
            <section className="rounded-2xl border border-brand-muted bg-brand-muted/45 p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-text">
                  <CalendarClock className="h-3.5 w-3.5 text-red-700" />
                  Validade & Lotes
                </span>
                <button
                  type="button"
                  onClick={() => goTo('/validade')}
                  className="text-xs font-semibold text-brand-primary hover:underline"
                >
                  Controlar
                </button>
              </div>
              {alerts.expiringBatches.length === 0 ? (
                <p className="text-xs text-brand-text/55">
                  Nenhum lote próximo do vencimento.
                </p>
              ) : (
                <ul className="space-y-2">
                  {alerts.expiringBatches.map((b) => (
                    <li
                      key={b.id}
                      onClick={() => goTo('/validade')}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs shadow-2xs transition hover:ring-1 hover:ring-brand-primary/30"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-brand-text">{b.productName}</p>
                        <p className="truncate text-[11px] text-brand-text/60">
                          Lote {b.batchCode} • {formatDateBR(b.expiryDate)}
                        </p>
                      </div>
                      <Badge
                        tone={
                          b.daysUntilExpiry < 0 || b.daysUntilExpiry <= 3 ? 'danger' : 'warning'
                        }
                      >
                        {b.daysUntilExpiry < 0 ? 'Vencido' : `${b.daysUntilExpiry}d`}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {showFinancial && (
            <section className="rounded-2xl border border-brand-muted bg-brand-muted/45 p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-text">
                  <CreditCard className="h-3.5 w-3.5 text-brand-primary" />
                  Contas a Vencer (7d)
                </span>
                <button
                  type="button"
                  onClick={() => goTo('/financeiro')}
                  className="text-xs font-semibold text-brand-primary hover:underline"
                >
                  Financeiro
                </button>
              </div>
              {alerts.dueFinancials.length === 0 ? (
                <p className="text-xs text-brand-text/55">
                  Nenhuma conta vencendo nos próximos 7 dias.
                </p>
              ) : (
                <ul className="space-y-2">
                  {alerts.dueFinancials.map((f) => (
                    <li
                      key={f.id}
                      onClick={() => goTo('/financeiro')}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs shadow-2xs transition hover:ring-1 hover:ring-brand-primary/30"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-brand-text">{f.title}</p>
                        <p className="truncate text-[11px] text-brand-text/60">
                          {f.entryType === 'PAGAR' ? 'Pagar' : 'Receber'} •{' '}
                          {formatDateBR(f.dueDate)}
                        </p>
                      </div>
                      <Badge
                        tone={
                          f.isOverdue
                            ? 'danger'
                            : f.entryType === 'PAGAR'
                              ? 'warning'
                              : 'olive'
                        }
                      >
                        {formatBRL(f.amountCents)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {showBirthdays && (
            <section className="rounded-2xl border border-brand-muted bg-brand-muted/45 p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-brand-text">
                  <Cake className="h-3.5 w-3.5 text-brand-secondary" />
                  Aniversariantes do Mês
                </span>
                <button
                  type="button"
                  onClick={() => goTo('/fidelidade')}
                  className="text-xs font-semibold text-brand-primary hover:underline"
                >
                  Campanha
                </button>
              </div>
              {alerts.birthdayCustomers.length === 0 ? (
                <p className="text-xs text-brand-text/55">
                  Nenhum aniversariante cadastrado neste mês.
                </p>
              ) : (
                <ul className="space-y-2">
                  {alerts.birthdayCustomers.map((c) => (
                    <li
                      key={c.id}
                      onClick={() => goTo('/fidelidade')}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs shadow-2xs transition hover:ring-1 hover:ring-brand-primary/30"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-brand-text">{c.name}</p>
                        <p className="truncate text-[11px] text-brand-text/60">
                          {c.phone || 'Sem telefone'}
                        </p>
                      </div>
                      <Badge tone="olive">{formatDateBR(c.birthDate).slice(0, 5)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}

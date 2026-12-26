import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Award,
  BarChart3,
  Bell,
  Boxes,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Info,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  Truck,
  Users,
  UserCog,
  X,
} from 'lucide-react';
import { APP_TIMEZONE, ROLE_LABELS, type PermissionKey } from '@shared/constants';
import type { SystemSettingsPayload } from '@shared/types';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';
import { AlertsDrawer, type SidebarAlertsData } from '@/components/AlertsDrawer';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission: PermissionKey | PermissionKey[];
  end?: boolean;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Operação',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view', end: true },
      { to: '/pdv', label: 'PDV — Frente de Caixa', icon: ShoppingCart, permission: 'pdv.operate' },
    ],
  },
  {
    title: 'Catálogo & Suprimentos',
    items: [
      { to: '/produtos', label: 'Produtos', icon: Package, permission: 'products.view' },
      { to: '/estoque', label: 'Controle de Estoque', icon: Boxes, permission: 'stock.view' },
      { to: '/validade', label: 'Validade & Lotes', icon: CalendarClock, permission: 'validity.view' },
      { to: '/fornecedores', label: 'Fornecedores', icon: Truck, permission: 'suppliers.view' },
      { to: '/compras', label: 'Pedidos de Compra', icon: ShoppingBag, permission: 'purchases.view' },
    ],
  },
  {
    title: 'Clientes & Finanças',
    items: [
      { to: '/clientes', label: 'Clientes (CRM)', icon: Users, permission: 'customers.view' },
      { to: '/fidelidade', label: 'Fidelidade & Cupons', icon: Award, permission: 'loyalty.view' },
      { to: '/financeiro', label: 'Gestão Financeira', icon: CreditCard, permission: 'financial.view' },
      { to: '/relatorios', label: 'Relatórios', icon: BarChart3, permission: 'reports.view' },
    ],
  },
  {
    title: 'Administração',
    items: [
      { to: '/usuarios', label: 'Usuários & Auditoria', icon: UserCog, permission: ['users.manage', 'audit.view'] },
      { to: '/configuracoes', label: 'Configurações', icon: Settings, permission: 'settings.manage' },
    ],
  },
];

export function AppLayout() {
  const { user, logout, hasPermission } = useAuth();
  const { branding } = useBranding();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [hasDemoData, setHasDemoData] = useState(false);
  const [clockText, setClockText] = useState('');
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alerts, setAlerts] = useState<SidebarAlertsData>({
    lowStock: [],
    expiringBatches: [],
    dueFinancials: [],
    birthdayCustomers: [],
  });

  const loadAlerts = useCallback(async () => {
    setAlertsLoading(true);
    try {
      const res = await apiFetch<{ alerts: SidebarAlertsData }>('/api/dashboard/alerts');
      setAlerts(res.alerts);
    } catch {
      // ignore if user session expired
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const updateClock = () => {
      setClockText(
        new Intl.DateTimeFormat('pt-BR', {
          timeZone: APP_TIMEZONE,
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date()),
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    apiFetch<SystemSettingsPayload>('/api/settings')
      .then((res) => {
        setHasDemoData(res.demoStats?.hasDemoData ?? false);
      })
      .catch(() => {
        // ignore if settings unavailable
      });
    void loadAlerts();
  }, [location.pathname, loadAlerts]);

  const operationalAlertCount =
    alerts.lowStock.length + alerts.expiringBatches.length + alerts.dueFinancials.length;
  const hasCriticalAlert =
    alerts.expiringBatches.some((b) => b.daysUntilExpiry < 0 || b.daysUntilExpiry <= 3) ||
    alerts.dueFinancials.some((f) => f.isOverdue);

  const visibleGroups = useMemo(() => {
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((item) =>
        Array.isArray(item.permission)
          ? item.permission.some((p) => hasPermission(p))
          : hasPermission(item.permission),
      ),
    })).filter((g) => g.items.length > 0);
  }, [hasPermission]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const SidebarContent = (
    <div className="flex h-full flex-col bg-brand-primary text-white">
      {/* Brand header */}
      <div className="flex min-h-16 items-center justify-between border-b border-white/10 px-4">
        <div className="flex min-w-0 items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-brand-bg text-brand-primary shadow-xs">
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={branding.appName}
                className="h-full w-full object-contain p-1"
              />
            ) : (
              <Store className="h-5 w-5" />
            )}
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-display truncate text-xl font-bold leading-none tracking-wide text-brand-bg">
                {branding.appName}
              </p>
              <p className="mt-0.5 truncate text-[10px] font-medium uppercase tracking-widest text-white/65">
                {branding.tagline || 'ERP & CRM'}
              </p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? 'Expandir menu' : 'Recolher menu'}
          className="hidden rounded-lg p-1.5 text-white/70 transition hover:bg-white/10 hover:text-white lg:inline-flex"
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4 rtl:-scale-x-100" strokeWidth={2} absoluteStrokeWidth />
          ) : (
            <ChevronLeft className="h-4 w-4 rtl:-scale-x-100" strokeWidth={2} absoluteStrokeWidth />
          )}
        </button>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" strokeWidth={2} absoluteStrokeWidth />
        </button>
      </div>

      {/* Nav links */}
      <nav className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-3 py-4">
        {visibleGroups.map((group) => (
          <div key={group.title}>
            {!collapsed && (
              <p className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-widest text-white/45">
                {group.title}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    title={collapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all ${
                        isActive
                          ? 'bg-brand-bg text-brand-primary shadow-xs'
                          : 'text-white/80 hover:bg-white/10 hover:text-white'
                      } ${collapsed ? 'justify-center px-2' : ''}`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* User Footer */}
      <div className="safe-pb border-t border-white/10 p-3">
        {!collapsed && user && (
          <div className="mb-2.5 rounded-xl bg-white/8 px-3 py-2">
            <p className="truncate text-xs font-semibold text-white">{user.name}</p>
            <p className="truncate text-[11px] text-brand-bg/75">{ROLE_LABELS[user.role]}</p>
          </div>
        )}
        <div className={`flex gap-1.5 ${collapsed ? 'flex-col items-center' : ''}`}>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              setAlertsOpen(true);
              void loadAlerts();
            }}
            title={
              operationalAlertCount > 0
                ? `Notificações e Alertas (${operationalAlertCount})`
                : 'Notificações e Alertas'
            }
            className="relative flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-2 text-xs font-medium text-white/90 transition hover:bg-white/20"
          >
            <Bell className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>Alertas</span>}
            {operationalAlertCount > 0 && (
              <span
                className={`inline-flex items-center justify-center rounded-full font-bold tabular-nums ${
                  collapsed
                    ? 'absolute -end-1 -top-1 h-4 min-w-4 px-1 text-[9px]'
                    : 'h-4 min-w-4 px-1 text-[10px]'
                } ${hasCriticalAlert ? 'bg-red-500 text-white' : 'bg-amber-400 text-amber-950'}`}
              >
                {operationalAlertCount > 99 ? '99+' : operationalAlertCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            title="Sair do sistema"
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-2 text-xs font-medium text-white/90 transition hover:bg-red-500/80"
          >
            <LogOut className="h-3.5 w-3.5" />
            {!collapsed && <span>Sair</span>}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh bg-brand-bg text-brand-text">
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden shrink-0 transition-all duration-200 lg:block ${
          collapsed ? 'w-[74px]' : 'w-64'
        }`}
      >
        <div className="sticky top-0 h-dvh">{SidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-brand-text/50 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 h-dvh w-72 max-w-[85vw] shadow-2xl">{SidebarContent}</div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-brand-text/8 bg-white/90 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-2 text-brand-text hover:bg-brand-muted lg:hidden"
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden text-xs text-brand-text/65 sm:block">
              <span className="font-medium text-brand-primary">Horário de Brasília:</span>{' '}
              <span className="tabular-nums">{clockText}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {hasDemoData && (
              <button
                type="button"
                onClick={() => navigate(hasPermission('settings.manage') ? '/configuracoes' : '/')}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 transition hover:bg-amber-100"
                title="Existem registros marcados como Demonstração. Gerencie em Configurações."
              >
                <Info className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                <span className="hidden md:inline">Dados de Demonstração Ativos</span>
                <span className="md:hidden">Modo Demo</span>
              </button>
            )}

            {hasPermission('pdv.operate') && location.pathname !== '/pdv' && (
              <button
                type="button"
                onClick={() => navigate('/pdv')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3 pe-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-brand-primary-hover"
              >
                <ShoppingCart className="h-3.5 w-3.5" strokeWidth={2} absoluteStrokeWidth />
                <span>Abrir PDV</span>
              </button>
            )}
          </div>
        </header>

        <main className="safe-pb mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          <Outlet />
        </main>
      </div>

      {/* Alerts Drawer */}
      <AlertsDrawer
        open={alertsOpen}
        onClose={() => setAlertsOpen(false)}
        alerts={alerts}
        loading={alertsLoading}
        onRefresh={() => void loadAlerts()}
      />
    </div>
  );
}

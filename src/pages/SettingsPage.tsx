import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CreditCard, Database, Plus, Save, Store, Trash2 } from 'lucide-react';
import type {
  AlertsConfig,
  PaymentMethodConfig,
  StoreProfile,
  SystemSettingsPayload,
} from '@shared/types';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PageHeader } from '@/components/ui/PageHeader';

export function SettingsPage() {
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [storeProfile, setStoreProfile] = useState<StoreProfile>({
    name: 'Empório Muniz',
    tradeName: '',
    cnpj: '',
    phone: '',
    email: '',
    address: '',
    cityState: '',
  });
  const [alertsConfig, setAlertsConfig] = useState<AlertsConfig>({
    validityDays: [30, 15, 7, 3],
    lowMarginPct: 20,
    inactiveCustomerDays: 60,
  });
  const [validityInput, setValidityInput] = useState('30, 15, 7, 3');
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodConfig[]>([]);
  const [demoStats, setDemoStats] = useState({
    hasDemoData: false,
    demoProducts: 0,
    demoSales: 0,
    demoCustomers: 0,
  });

  const [clearDemoConfirm, setClearDemoConfirm] = useState(false);
  const [seedDemoConfirm, setSeedDemoConfirm] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<SystemSettingsPayload>('/api/settings');
      if (res.storeProfile) setStoreProfile(res.storeProfile);
      if (res.alertsConfig) {
        setAlertsConfig(res.alertsConfig);
        setValidityInput(res.alertsConfig.validityDays.join(', '));
      }
      if (res.paymentMethods) setPaymentMethods(res.paymentMethods);
      if (res.demoStats) setDemoStats(res.demoStats);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar configurações',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedDays = validityInput
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);

    if (parsedDays.length === 0) {
      toast({ tone: 'error', title: 'Informe pelo menos um prazo de alerta em dias (ex: 30, 15, 7, 3)' });
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<SystemSettingsPayload>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          storeProfile,
          alertsConfig: {
            ...alertsConfig,
            validityDays: parsedDays,
          },
          paymentMethods,
        }),
      });
      setDemoStats(res.demoStats);
      toast({ title: 'Configurações salvas com sucesso' });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar configurações',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleClearDemo = async () => {
    try {
      const res = await apiFetch<SystemSettingsPayload>('/api/settings/demo/clear', {
        method: 'POST',
      });
      setDemoStats(res.demoStats);
      setClearDemoConfirm(false);
      toast({
        title: 'Dados de demonstração removidos!',
        description: 'O sistema está pronto para operação com dados reais.',
      });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao remover dados demo',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleSeedDemo = async () => {
    try {
      const res = await apiFetch<SystemSettingsPayload>('/api/settings/demo/seed', {
        method: 'POST',
      });
      setDemoStats(res.demoStats);
      setSeedDemoConfirm(false);
      toast({ title: 'Dados de demonstração carregados' });
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar dados demo',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  if (loading) {
    return <div className="py-12 text-center text-sm text-[#303630]/60">Carregando configurações...</div>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Configurações do Sistema"
        subtitle="Dados do estabelecimento, alertas operacionais, formas de pagamento e dados de demonstração."
      />

      <form onSubmit={handleSave} className="space-y-6">
        {/* Store profile */}
        <div className="rounded-2xl border border-[#303630]/8 bg-white p-6 shadow-xs">
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-[#244B36]">
            <Store className="h-4 w-4" />
            Dados do Empório
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Nome Fantasia *</label>
              <input
                required
                value={storeProfile.name}
                onChange={(e) => setStoreProfile({ ...storeProfile, name: e.target.value })}
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Razão Social / Subtítulo *</label>
              <input
                required
                value={storeProfile.tradeName}
                onChange={(e) => setStoreProfile({ ...storeProfile, tradeName: e.target.value })}
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">CNPJ</label>
              <input
                value={storeProfile.cnpj}
                onChange={(e) => setStoreProfile({ ...storeProfile, cnpj: e.target.value })}
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Telefone</label>
              <input
                value={storeProfile.phone}
                onChange={(e) => setStoreProfile({ ...storeProfile, phone: e.target.value })}
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">E-mail</label>
              <input
                value={storeProfile.email}
                onChange={(e) => setStoreProfile({ ...storeProfile, email: e.target.value })}
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Endereço / Cidade-UF</label>
              <input
                value={`${storeProfile.address}`}
                onChange={(e) => setStoreProfile({ ...storeProfile, address: e.target.value })}
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        {/* Operational Alerts */}
        <div className="rounded-2xl border border-[#303630]/8 bg-white p-6 shadow-xs">
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-[#244B36]">
            <Bell className="h-4 w-4" />
            Alertas de Validade, Margem e CRM
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium">
                Janelas de Alerta de Validade (dias, separados por vírgula)
              </label>
              <input
                value={validityInput}
                onChange={(e) => setValidityInput(e.target.value)}
                placeholder="30, 15, 7, 3"
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Margem Mínima de Rentabilidade (%)</label>
              <input
                type="number"
                min="0"
                max="95"
                value={alertsConfig.lowMarginPct}
                onChange={(e) =>
                  setAlertsConfig({ ...alertsConfig, lowMarginPct: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Dias sem compra p/ Cliente Inativo</label>
              <input
                type="number"
                min="7"
                max="365"
                value={alertsConfig.inactiveCustomerDays}
                onChange={(e) =>
                  setAlertsConfig({ ...alertsConfig, inactiveCustomerDays: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Payment Methods */}
        <div className="rounded-2xl border border-[#303630]/8 bg-white p-6 shadow-xs">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#244B36]">
              <CreditCard className="h-4 w-4" />
              Formas de Pagamento no PDV
            </h2>
            <button
              type="button"
              onClick={() =>
                setPaymentMethods((prev) => [
                  ...prev,
                  {
                    id: `custom_${Date.now()}`,
                    name: 'Nova Forma',
                    type: 'OUTRO',
                    enabled: true,
                    feePct: 0,
                    settlementDays: 0,
                  },
                ])
              }
              className="inline-flex items-center gap-1 rounded-xl border border-[#303630]/15 px-3 py-1.5 text-xs font-semibold hover:bg-[#F1F2EF]"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar Forma
            </button>
          </div>
          <div className="space-y-2.5">
            {paymentMethods.map((pm, idx) => (
              <div
                key={pm.id}
                className="grid items-center gap-3 rounded-xl border border-[#F1F2EF] bg-[#F1F2EF]/40 p-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-4">
                  <input
                    value={pm.name}
                    onChange={(e) =>
                      setPaymentMethods((prev) =>
                        prev.map((m, i) => (i === idx ? { ...m, name: e.target.value } : m)),
                      )
                    }
                    className="w-full rounded-lg border border-[#303630]/15 bg-white px-2.5 py-1.5 text-xs font-medium"
                  />
                </div>
                <div className="sm:col-span-2">
                  <select
                    value={pm.type}
                    onChange={(e) =>
                      setPaymentMethods((prev) =>
                        prev.map((m, i) => (i === idx ? { ...m, type: e.target.value } : m)),
                      )
                    }
                    className="w-full rounded-lg border border-[#303630]/15 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="DINHEIRO">Dinheiro</option>
                    <option value="PIX">PIX</option>
                    <option value="DEBITO">Débito</option>
                    <option value="CREDITO">Crédito</option>
                    <option value="PRAZO">A Prazo</option>
                    <option value="OUTRO">Outro</option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5 text-xs sm:col-span-2">
                  <span>Taxa %:</span>
                  <input
                    type="number"
                    step="0.01"
                    value={pm.feePct}
                    onChange={(e) =>
                      setPaymentMethods((prev) =>
                        prev.map((m, i) => (i === idx ? { ...m, feePct: Number(e.target.value) } : m)),
                      )
                    }
                    className="w-16 rounded-lg border border-[#303630]/15 bg-white px-2 py-1 text-right"
                  />
                </div>
                <div className="flex items-center gap-1.5 text-xs sm:col-span-2">
                  <span>Prazo (d):</span>
                  <input
                    type="number"
                    value={pm.settlementDays}
                    onChange={(e) =>
                      setPaymentMethods((prev) =>
                        prev.map((m, i) =>
                          i === idx ? { ...m, settlementDays: Number(e.target.value) } : m,
                        ),
                      )
                    }
                    className="w-14 rounded-lg border border-[#303630]/15 bg-white px-2 py-1 text-right"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 sm:col-span-2">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={pm.enabled}
                      onChange={(e) =>
                        setPaymentMethods((prev) =>
                          prev.map((m, i) => (i === idx ? { ...m, enabled: e.target.checked } : m)),
                        )
                      }
                      className="h-4 w-4 accent-[#244B36]"
                    />
                    <span>Ativa</span>
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-[#244B36] px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#1c3b2a]"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Salvando...' : 'Salvar Configurações'}
          </button>
        </div>
      </form>

      {/* Demo Data Governance Card */}
      <div className="rounded-2xl border border-[#303630]/8 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-[#244B36]" />
              <h2 className="text-base font-semibold text-[#303630]">
                Gerenciamento de Dados de Demonstração
              </h2>
              <Badge tone={demoStats.hasDemoData ? 'warning' : 'forest'}>
                {demoStats.hasDemoData ? 'Dados Demo Presentes' : 'Operação 100% Real'}
              </Badge>
            </div>
            <p className="text-xs text-[#303630]/70">
              Produtos demo: {demoStats.demoProducts} • Vendas demo: {demoStats.demoSales} • Clientes demo:{' '}
              {demoStats.demoCustomers}. Ao iniciar a operação real, limpe os registros demonstrativos mantendo
              usuários, categorias e configurações.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {demoStats.hasDemoData && (
              <button
                type="button"
                onClick={() => setClearDemoConfirm(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Limpar Dados de Demonstração
              </button>
            )}
            <button
              type="button"
              onClick={() => setSeedDemoConfirm(true)}
              className="rounded-xl border border-[#303630]/15 bg-white px-4 py-2 text-xs font-semibold text-[#303630] hover:bg-[#F1F2EF]"
            >
              Recarregar Dados de Demonstração
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={clearDemoConfirm}
        onClose={() => setClearDemoConfirm(false)}
        onConfirm={handleClearDemo}
        title="Limpar Dados de Demonstração"
        description="Todos os produtos, vendas, lotes, clientes e lançamentos marcados como Demonstração serão removidos. Seus cadastros reais, categorias e usuários serão preservados."
        confirmLabel="Limpar Dados Demo"
      />
      <ConfirmDialog
        open={seedDemoConfirm}
        onClose={() => setSeedDemoConfirm(false)}
        onConfirm={handleSeedDemo}
        title="Recarregar Dados de Demonstração"
        description="Isso irá popular o conjunto de dados demonstrativos claramente identificados como Demo para testes e avaliação."
        confirmLabel="Carregar Demo"
        tone="forest"
      />
    </div>
  );
}

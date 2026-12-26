import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CreditCard,
  Database,
  KeyRound,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Store,
  Trash2,
  Upload,
} from 'lucide-react';
import { BRAND_THEME_PRESETS, DEFAULT_BRANDING } from '@shared/constants';
import type {
  AlertsConfig,
  BrandingConfig,
  PaymentMethodConfig,
  StoreProfile,
  SystemSettingsPayload,
} from '@shared/types';
import { apiFetch } from '@/lib/api';
import { useBranding } from '@/contexts/BrandingContext';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

export function SettingsPage() {
  const { toast } = useToast();
  const { branding: savedBranding, setBranding: commitBranding, previewBranding } = useBranding();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [brandingForm, setBrandingForm] = useState<BrandingConfig>({ ...DEFAULT_BRANDING });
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

  // Change own password modal
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<SystemSettingsPayload>('/api/settings');
      if (res.branding) {
        setBrandingForm(res.branding);
        commitBranding(res.branding);
      }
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
  }, [commitBranding, toast]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // Restore committed branding if user leaves Settings without saving a live preview
  useEffect(() => {
    return () => {
      previewBranding(savedBranding);
    };
  }, [previewBranding, savedBranding]);

  const updateBrandingDraft = (patch: Partial<BrandingConfig>) => {
    setBrandingForm((prev) => {
      const next = { ...prev, ...patch };
      previewBranding(next);
      return next;
    });
  };

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{ url: string }>('/api/settings/upload-logo', {
          method: 'POST',
          body: JSON.stringify({ filename: file.name, dataUrl: String(reader.result) }),
        });
        updateBrandingDraft({ logoUrl: res.url });
        toast({ title: 'Logo carregado! Clique em Salvar Configurações para persistir.' });
      } catch (err) {
        toast({
          tone: 'error',
          title: 'Falha ao enviar logo',
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setUploadingLogo(false);
      }
    };
    reader.readAsDataURL(file);
  };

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
          branding: brandingForm,
          storeProfile,
          alertsConfig: {
            ...alertsConfig,
            validityDays: parsedDays,
          },
          paymentMethods,
        }),
      });
      if (res.branding) {
        setBrandingForm(res.branding);
        commitBranding(res.branding);
      }
      setDemoStats(res.demoStats);
      toast({ title: 'Configurações e identidade visual salvas com sucesso' });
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

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPw(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      toast({ title: 'Senha alterada com sucesso' });
      setPwModalOpen(false);
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Não foi possível alterar a senha',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingPw(false);
    }
  };

  if (loading) {
    return <div className="py-12 text-center text-sm text-brand-text/60">Carregando configurações...</div>;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Configurações do Sistema"
        subtitle="Dados do estabelecimento, alertas operacionais, formas de pagamento, senha e dados de demonstração."
        actions={
          <button
            type="button"
            onClick={() => setPwModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white ps-3.5 pe-4 py-2 text-xs font-semibold text-brand-text shadow-2xs transition hover:bg-brand-muted"
          >
            <KeyRound className="h-3.5 w-3.5 text-brand-primary" />
            Alterar Minha Senha
          </button>
        }
      />

      <form onSubmit={handleSave} className="space-y-6">
        {/* White-Label Branding Studio */}
        <div className="surface-card rounded-2xl bg-white p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-brand-primary">
                <Palette className="h-4 w-4" />
                Identidade Visual &amp; Marca (White-Label)
              </h2>
              <p className="mt-0.5 text-xs text-brand-text/65">
                Personalize logo, nome, subtítulo e paleta de cores para qualquer empresa — aplicado no
                menu, login, gráficos, comprovantes, PDF e Excel.
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateBrandingDraft({ ...DEFAULT_BRANDING })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white ps-3 pe-3.5 py-1.5 text-xs font-semibold text-brand-text hover:bg-brand-muted"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restaurar Padrão
            </button>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Logo & Live Brand Preview */}
            <div className="space-y-4 lg:col-span-5">
              <div
                className="rounded-2xl p-4 text-white shadow-sm"
                style={{ backgroundColor: brandingForm.primaryColor }}
              >
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-white/65">
                  Pré-visualização do Cabeçalho
                </p>
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl shadow-xs"
                    style={{
                      backgroundColor: brandingForm.backgroundColor,
                      color: brandingForm.primaryColor,
                    }}
                  >
                    {brandingForm.logoUrl ? (
                      <img
                        src={brandingForm.logoUrl}
                        alt={brandingForm.appName}
                        className="h-full w-full object-contain p-1"
                      />
                    ) : (
                      <Store className="h-6 w-6" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p
                      className="font-display truncate text-2xl font-bold leading-none"
                      style={{ color: brandingForm.backgroundColor }}
                    >
                      {brandingForm.appName || 'Sua Empresa'}
                    </p>
                    <p className="mt-1 truncate text-[11px] uppercase tracking-widest text-white/75">
                      {brandingForm.tagline || 'ERP & CRM'}
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium">Logo da Empresa (PNG, JPG ou WEBP)</label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-brand-primary ps-3 pe-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingLogo ? 'Enviando...' : 'Enviar Logo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={handleLogoFile}
                    />
                  </label>
                  {brandingForm.logoUrl && (
                    <button
                      type="button"
                      onClick={() => updateBrandingDraft({ logoUrl: null })}
                      className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 ps-2.5 pe-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remover
                    </button>
                  )}
                </div>
                <input
                  value={brandingForm.logoUrl ?? ''}
                  onChange={(e) => updateBrandingDraft({ logoUrl: e.target.value || null })}
                  placeholder="Ou cole a URL da imagem (/uploads/... ou https://...)"
                  className="mt-2 w-full rounded-xl border border-brand-text/15 px-3 py-2 text-xs"
                />
              </div>
            </div>

            {/* Name, Tagline, Presets & Color Pickers */}
            <div className="space-y-4 lg:col-span-7">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium">Nome da Marca / Sistema *</label>
                  <input
                    required
                    value={brandingForm.appName}
                    onChange={(e) => updateBrandingDraft({ appName: e.target.value })}
                    placeholder="Ex.: Casa do Sabor"
                    className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Subtítulo / Tagline</label>
                  <input
                    value={brandingForm.tagline}
                    onChange={(e) => updateBrandingDraft({ tagline: e.target.value })}
                    placeholder="Ex.: ERP & CRM Comercial"
                    className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium">Descrição na Tela de Login</label>
                  <input
                    value={brandingForm.loginDescription}
                    onChange={(e) => updateBrandingDraft({ loginDescription: e.target.value })}
                    placeholder="Texto institucional exibido no painel de login..."
                    className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {/* Theme Presets */}
              <div>
                <p className="mb-2 text-xs font-semibold text-brand-text/75">Paletas Prontas (1 clique)</p>
                <div className="flex flex-wrap gap-2">
                  {BRAND_THEME_PRESETS.map((preset) => {
                    const active =
                      brandingForm.primaryColor.toLowerCase() === preset.primaryColor.toLowerCase() &&
                      brandingForm.secondaryColor.toLowerCase() === preset.secondaryColor.toLowerCase();
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          updateBrandingDraft({
                            primaryColor: preset.primaryColor,
                            secondaryColor: preset.secondaryColor,
                            backgroundColor: preset.backgroundColor,
                            surfaceColor: preset.surfaceColor,
                            mutedColor: preset.mutedColor,
                            textColor: preset.textColor,
                          })
                        }
                        className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'border-brand-primary bg-brand-bg text-brand-primary ring-2 ring-brand-primary/20'
                            : 'border-brand-text/15 bg-white text-brand-text hover:bg-brand-muted'
                        }`}
                      >
                        <span className="flex items-center -space-x-1">
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-white"
                            style={{ backgroundColor: preset.primaryColor }}
                          />
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-white"
                            style={{ backgroundColor: preset.secondaryColor }}
                          />
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-black/15"
                            style={{ backgroundColor: preset.backgroundColor }}
                          />
                        </span>
                        <span>{preset.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Individual Color Pickers */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {(
                  [
                    { key: 'primaryColor', label: 'Primária' },
                    { key: 'secondaryColor', label: 'Secundária' },
                    { key: 'backgroundColor', label: 'Fundo' },
                    { key: 'mutedColor', label: 'Superfície' },
                    { key: 'textColor', label: 'Texto' },
                  ] as const
                ).map((item) => (
                  <div key={item.key} className="rounded-xl border border-brand-text/10 bg-brand-muted/40 p-2.5">
                    <label className="mb-1.5 block text-[11px] font-semibold text-brand-text/80">
                      {item.label}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={brandingForm[item.key]}
                        onChange={(e) => updateBrandingDraft({ [item.key]: e.target.value })}
                        className="h-7 w-8 shrink-0 cursor-pointer rounded border border-brand-text/15 bg-white"
                      />
                      <input
                        value={brandingForm[item.key]}
                        onChange={(e) => {
                          const val = e.target.value;
                          setBrandingForm((prev) => ({ ...prev, [item.key]: val }));
                          if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
                            previewBranding({ ...brandingForm, [item.key]: val });
                          }
                        }}
                        className="w-full min-w-0 rounded border border-brand-text/15 bg-white px-1.5 py-1 font-mono text-[11px] uppercase"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Store profile */}
        <div className="surface-card rounded-2xl bg-white p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-brand-primary">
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
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Razão Social / Subtítulo *</label>
              <input
                required
                value={storeProfile.tradeName}
                onChange={(e) => setStoreProfile({ ...storeProfile, tradeName: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">CNPJ</label>
              <input
                value={storeProfile.cnpj}
                onChange={(e) => setStoreProfile({ ...storeProfile, cnpj: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Telefone</label>
              <input
                value={storeProfile.phone}
                onChange={(e) => setStoreProfile({ ...storeProfile, phone: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">E-mail</label>
              <input
                value={storeProfile.email}
                onChange={(e) => setStoreProfile({ ...storeProfile, email: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Endereço / Cidade-UF</label>
              <input
                value={`${storeProfile.address}`}
                onChange={(e) => setStoreProfile({ ...storeProfile, address: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        {/* Operational Alerts */}
        <div className="surface-card rounded-2xl bg-white p-6">
          <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-brand-primary">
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
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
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
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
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
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums"
              />
            </div>
          </div>
        </div>

        {/* Payment Methods */}
        <div className="surface-card rounded-2xl bg-white p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-brand-primary">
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
              className="inline-flex items-center gap-1 rounded-xl border border-brand-text/15 px-3 py-1.5 text-xs font-semibold hover:bg-brand-muted"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar Forma
            </button>
          </div>
          <div className="space-y-2.5">
            {paymentMethods.map((pm, idx) => (
              <div
                key={pm.id}
                className="grid items-center gap-3 rounded-xl border border-brand-muted bg-brand-muted/40 p-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-4">
                  <input
                    value={pm.name}
                    onChange={(e) =>
                      setPaymentMethods((prev) =>
                        prev.map((m, i) => (i === idx ? { ...m, name: e.target.value } : m)),
                      )
                    }
                    className="w-full rounded-lg border border-brand-text/15 bg-white px-2.5 py-1.5 text-xs font-medium"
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
                    className="w-full rounded-lg border border-brand-text/15 bg-white px-2 py-1.5 text-xs"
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
                    className="w-16 rounded-lg border border-brand-text/15 bg-white px-2 py-1 text-end"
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
                    className="w-14 rounded-lg border border-brand-text/15 bg-white px-2 py-1 text-end"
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
                      className="h-4 w-4 accent-brand-primary"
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
            className="inline-flex items-center gap-2 rounded-xl bg-brand-primary ps-5 pe-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-primary-hover"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Salvando...' : 'Salvar Configurações'}
          </button>
        </div>
      </form>

      {/* Demo Data Governance Card */}
      <div className="surface-card rounded-2xl bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-brand-primary" />
              <h2 className="text-base font-semibold text-brand-text">
                Gerenciamento de Dados de Demonstração
              </h2>
              <Badge tone={demoStats.hasDemoData ? 'warning' : 'forest'}>
                {demoStats.hasDemoData ? 'Dados Demo Presentes' : 'Operação 100% Real'}
              </Badge>
            </div>
            <p className="text-xs text-brand-text/70">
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
              className="rounded-xl border border-brand-text/15 bg-white px-4 py-2 text-xs font-semibold text-brand-text hover:bg-brand-muted"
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
      <Modal
        open={pwModalOpen}
        onClose={() => setPwModalOpen(false)}
        title="Alterar Minha Senha"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Senha Atual</label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">
              Nova Senha (mín. 6 caracteres)
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPwModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium text-brand-text hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingPw}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:opacity-50"
            >
              {savingPw ? 'Salvando...' : 'Atualizar Senha'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

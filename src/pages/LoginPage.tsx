import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail, ShieldCheck, Store } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useBranding } from '@/contexts/BrandingContext';

export function LoginPage() {
  const { login } = useAuth();
  const { branding } = useBranding();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao entrar no sistema.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-brand-bg px-4 py-10">
      <div className="surface-overlay mx-auto grid w-full max-w-4xl overflow-hidden rounded-3xl bg-white md:grid-cols-5">
        {/* Left editorial panel */}
        <div className="flex flex-col justify-between bg-brand-primary p-8 text-white md:col-span-2">
          <div>
            <div className="inline-flex h-12 w-12 items-center justify-center overflow-hidden rounded-2xl bg-brand-bg text-brand-primary shadow-sm">
              {branding.logoUrl ? (
                <img
                  src={branding.logoUrl}
                  alt={branding.appName}
                  className="h-full w-full object-contain p-1.5"
                />
              ) : (
                <Store className="h-6 w-6" />
              )}
            </div>
            <h1 className="font-display mt-5 text-3xl font-bold tracking-wide text-brand-bg">
              {branding.appName}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-white/80">
              {branding.loginDescription ||
                'Plataforma integrada de gestão ERP & CRM para sua operação empresarial.'}
            </p>
          </div>

          <div className="mt-8 space-y-2 rounded-[20px] border border-white/15 bg-white/8 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-brand-bg">
              <ShieldCheck className="h-4 w-4 shrink-0 text-brand-secondary" />
              <span>Ambiente Seguro &amp; Auditado</span>
            </div>
            <p className="leading-relaxed text-white/75">
              Acesso restrito a colaboradores autorizados com controle de permissões por perfil
              (RBAC), proteção contra força bruta e trilha completa de auditoria.
            </p>
          </div>
        </div>

        {/* Right login form */}
        <div className="flex flex-col justify-center p-8 sm:p-10 md:col-span-3">
          <h2 className="text-2xl font-bold text-brand-primary">Acessar Plataforma</h2>
          <p className="mt-1 text-sm text-brand-text/65">
            Informe suas credenciais para gerenciar estoque, frente de caixa, clientes e finanças.
          </p>

          <form onSubmit={handleSubmit} className="mt-7 space-y-4">
            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-brand-text/70">
                E-mail corporativo
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 start-3.5 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nome@empresa.com.br"
                  className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2.5 pe-4 ps-10 text-sm outline-none transition focus:border-brand-primary focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-brand-text/70">
                Senha de acesso
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 start-3.5 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2.5 pe-4 ps-10 text-sm outline-none transition focus:border-brand-primary focus:bg-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 w-full rounded-xl bg-brand-primary py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-primary-hover disabled:opacity-60"
            >
              {loading ? 'Autenticando...' : 'Entrar no Sistema'}
            </button>
          </form>

          <p className="mt-6 text-center text-[11px] text-brand-text/55">
            Conformidade LGPD • Auditoria de operações • Fuso horário America/Sao_Paulo
          </p>
        </div>
      </div>
    </div>
  );
}

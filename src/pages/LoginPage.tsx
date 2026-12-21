import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail, ShieldCheck, Store } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';

const DEMO_ACCOUNTS = [
  { role: 'Administrador', email: 'admin@emporiomuniz.com.br', pass: 'Admin@123' },
  { role: 'Gerente', email: 'gerente@emporiomuniz.com.br', pass: 'Gerente@123' },
  { role: 'Operador de Caixa', email: 'caixa@emporiomuniz.com.br', pass: 'Caixa@123' },
  { role: 'Estoquista', email: 'estoque@emporiomuniz.com.br', pass: 'Estoque@123' },
];

export function LoginPage() {
  const { login } = useAuth();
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
    <div className="flex min-h-screen flex-col justify-center bg-[#F5F0E6] px-4 py-10">
      <div className="mx-auto grid w-full max-w-4xl overflow-hidden rounded-3xl border border-[#303630]/10 bg-white shadow-xl md:grid-cols-5">
        {/* Left editorial panel */}
        <div className="flex flex-col justify-between bg-[#244B36] p-8 text-white md:col-span-2">
          <div>
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F5F0E6] text-[#244B36] shadow-sm">
              <Store className="h-6 w-6" />
            </div>
            <h1 className="font-display mt-5 text-3xl font-bold tracking-wide text-[#F5F0E6]">
              Empório Muniz
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-white/80">
              Plataforma integrada de gestão ERP & CRM para empórios, adegas e mercearias artesanais.
            </p>
          </div>

          <div className="mt-8 space-y-2.5 rounded-2xl border border-white/15 bg-white/8 p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#F5F0E6]">
              <ShieldCheck className="h-4 w-4 text-[#71865A]" />
              <span>Perfis de Acesso para Avaliação</span>
            </div>
            <p className="text-[11px] text-white/70">
              Clique em um perfil abaixo para preencher o acesso inicial:
            </p>
            <div className="space-y-1.5 pt-1">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.pass);
                    setError('');
                  }}
                  className="flex w-full items-center justify-between rounded-lg bg-white/10 px-2.5 py-1.5 text-left transition hover:bg-white/20"
                >
                  <span className="font-medium text-white">{acc.role}</span>
                  <span className="text-[10px] text-[#F5F0E6]/80">{acc.email.split('@')[0]}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right login form */}
        <div className="flex flex-col justify-center p-8 sm:p-10 md:col-span-3">
          <h2 className="text-2xl font-bold text-[#244B36]">Acessar Plataforma</h2>
          <p className="mt-1 text-sm text-[#303630]/65">
            Informe suas credenciais para gerenciar estoque, frente de caixa, clientes e finanças.
          </p>

          <form onSubmit={handleSubmit} className="mt-7 space-y-4">
            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#303630]/70">
                E-mail corporativo
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#303630]/40" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nome@emporiomuniz.com.br"
                  className="w-full rounded-xl border border-[#303630]/15 bg-[#F1F2EF]/40 py-2.5 pr-4 pl-10 text-sm outline-none transition focus:border-[#244B36] focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#303630]/70">
                Senha de acesso
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#303630]/40" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-[#303630]/15 bg-[#F1F2EF]/40 py-2.5 pr-4 pl-10 text-sm outline-none transition focus:border-[#244B36] focus:bg-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 w-full rounded-xl bg-[#244B36] py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#1c3b2a] disabled:opacity-60"
            >
              {loading ? 'Autenticando...' : 'Entrar no Sistema'}
            </button>
          </form>

          <p className="mt-6 text-center text-[11px] text-[#303630]/55">
            Conformidade LGPD • Auditoria de operações • Fuso horário America/Sao_Paulo
          </p>
        </div>
      </div>
    </div>
  );
}

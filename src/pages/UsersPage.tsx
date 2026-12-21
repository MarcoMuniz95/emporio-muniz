import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, History, Plus, Search, Shield, UserCheck } from 'lucide-react';
import { ROLE_LABELS, USER_ROLES, type PermissionKey, type UserRole } from '@shared/constants';
import { formatDateTimeBR } from '@shared/formatters';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

interface UserRow {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

interface PermDef {
  key: PermissionKey;
  label: string;
  module: string;
}

interface AuditRow {
  id: number;
  userName: string;
  action: string;
  module: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

export function UsersPage() {
  const { hasPermission, refreshUser } = useAuth();
  const { toast } = useToast();
  const canManageUsers = hasPermission('users.manage');
  const canViewAudit = hasPermission('audit.view');

  const [tab, setTab] = useState<'usuarios' | 'permissoes' | 'auditoria'>(
    canManageUsers ? 'usuarios' : 'auditoria',
  );
  const [users, setUsers] = useState<UserRow[]>([]);
  const [permDefs, setPermDefs] = useState<PermDef[]>([]);
  const [matrix, setMatrix] = useState<Record<UserRole, Record<string, boolean>>>({
    ADMIN: {},
    GERENTE: {},
    CAIXA: {},
    ESTOQUISTA: {},
  });
  const [selectedRole, setSelectedRole] = useState<UserRole>('GERENTE');
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditModule, setAuditModule] = useState('');

  // User modal
  const [userModal, setUserModal] = useState(false);
  const [savingUser, setSavingUser] = useState(false);
  const [userForm, setUserForm] = useState<{
    id?: number;
    name: string;
    email: string;
    role: UserRole;
    password: string;
    active: boolean;
  }>({ name: '', email: '', role: 'CAIXA', password: '', active: true });

  const loadData = useCallback(async () => {
    try {
      if (canManageUsers) {
        const [uRes, pRes] = await Promise.all([
          apiFetch<{ users: UserRow[] }>('/api/users'),
          apiFetch<{ definitions: PermDef[]; matrix: Record<UserRole, Record<string, boolean>> }>(
            '/api/users/permissions/matrix',
          ),
        ]);
        setUsers(uRes.users);
        setPermDefs(pRes.definitions);
        setMatrix(pRes.matrix);
      }
      if (canViewAudit) {
        const aParams = new URLSearchParams();
        if (auditSearch) aParams.set('search', auditSearch);
        if (auditModule) aParams.set('module', auditModule);
        const aRes = await apiFetch<{ logs: AuditRow[] }>(`/api/users/audit/logs?${aParams.toString()}`);
        setAuditLogs(aRes.logs);
      }
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar administração',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }, [canManageUsers, canViewAudit, auditSearch, auditModule, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingUser(true);
    try {
      if (userForm.id) {
        await apiFetch(`/api/users/${userForm.id}`, {
          method: 'PUT',
          body: JSON.stringify(userForm),
        });
        toast({ title: 'Usuário atualizado' });
      } else {
        await apiFetch('/api/users', {
          method: 'POST',
          body: JSON.stringify(userForm),
        });
        toast({ title: 'Usuário criado com sucesso' });
      }
      setUserModal(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar usuário',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingUser(false);
    }
  };

  const handleSavePermissions = async () => {
    try {
      const allowed = Object.entries(matrix[selectedRole] || {})
        .filter(([, v]) => v)
        .map(([k]) => k);
      await apiFetch('/api/users/permissions/matrix', {
        method: 'PUT',
        body: JSON.stringify({ role: selectedRole, permissions: allowed }),
      });
      toast({ title: `Permissões de ${ROLE_LABELS[selectedRole]} atualizadas` });
      await refreshUser();
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar permissões',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const groupedPerms = permDefs.reduce<Record<string, PermDef[]>>((acc, def) => {
    if (!acc[def.module]) acc[def.module] = [];
    acc[def.module].push(def);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <PageHeader
        title="Usuários, Permissões & Auditoria"
        subtitle="Controle de acesso por perfil (RBAC) e rastreabilidade completa de operações."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-[#303630]/10 bg-white p-1">
              {canManageUsers && (
                <>
                  <button
                    type="button"
                    onClick={() => setTab('usuarios')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      tab === 'usuarios' ? 'bg-[#244B36] text-white' : 'text-[#303630]/75 hover:bg-[#F1F2EF]'
                    }`}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Usuários
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('permissoes')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      tab === 'permissoes' ? 'bg-[#244B36] text-white' : 'text-[#303630]/75 hover:bg-[#F1F2EF]'
                    }`}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    Permissões
                  </button>
                </>
              )}
              {canViewAudit && (
                <button
                  type="button"
                  onClick={() => setTab('auditoria')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    tab === 'auditoria' ? 'bg-[#244B36] text-white' : 'text-[#303630]/75 hover:bg-[#F1F2EF]'
                  }`}
                >
                  <History className="h-3.5 w-3.5" />
                  Auditoria
                </button>
              )}
            </div>

            {tab === 'usuarios' && canManageUsers && (
              <button
                type="button"
                onClick={() => {
                  setUserForm({ name: '', email: '', role: 'CAIXA', password: '', active: true });
                  setUserModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#244B36] px-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Novo Usuário
              </button>
            )}
          </div>
        }
      />

      {tab === 'usuarios' && canManageUsers && (
        <div className="overflow-hidden rounded-2xl border border-[#303630]/8 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F1F2EF]/60 text-xs font-semibold uppercase text-[#303630]/70">
                <tr>
                  <th className="px-4 py-3.5">Nome</th>
                  <th className="px-4 py-3.5">E-mail</th>
                  <th className="px-4 py-3.5">Perfil</th>
                  <th className="px-4 py-3.5">Último Acesso</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-right">Editar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F2EF]">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#F5F0E6]/40">
                    <td className="px-4 py-3 font-semibold text-[#303630]">{u.name}</td>
                    <td className="px-4 py-3 text-xs text-[#303630]/75">{u.email}</td>
                    <td className="px-4 py-3">
                      <Badge tone={u.role === 'ADMIN' ? 'forest' : 'olive'}>{ROLE_LABELS[u.role]}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-[#303630]/65">
                      {u.lastLoginAt ? formatDateTimeBR(u.lastLoginAt) : 'Nunca acessou'}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={u.active ? 'forest' : 'danger'}>{u.active ? 'Ativo' : 'Inativo'}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setUserForm({
                            id: u.id,
                            name: u.name,
                            email: u.email,
                            role: u.role,
                            password: '',
                            active: u.active,
                          });
                          setUserModal(true);
                        }}
                        className="rounded-lg p-1.5 text-[#303630]/70 hover:bg-[#F1F2EF] hover:text-[#244B36]"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'permissoes' && canManageUsers && (
        <div className="space-y-4 rounded-2xl border border-[#303630]/8 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#F1F2EF] pb-4">
            <div className="flex flex-wrap gap-2">
              {USER_ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSelectedRole(r)}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                    selectedRole === r
                      ? 'bg-[#244B36] text-white'
                      : 'border border-[#303630]/15 bg-white text-[#303630] hover:bg-[#F5F0E6]'
                  }`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleSavePermissions}
              className="rounded-xl bg-[#244B36] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1c3b2a]"
            >
              Salvar Permissões ({ROLE_LABELS[selectedRole]})
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {Object.entries(groupedPerms).map(([moduleName, perms]) => (
              <div key={moduleName} className="rounded-xl border border-[#F1F2EF] bg-[#F1F2EF]/40 p-4">
                <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[#244B36]">
                  {moduleName}
                </h3>
                <div className="space-y-2">
                  {perms.map((p) => {
                    const checked = Boolean(matrix[selectedRole]?.[p.key]);
                    const lockedAdmin =
                      selectedRole === 'ADMIN' &&
                      (p.key === 'users.manage' || p.key === 'settings.manage' || p.key === 'audit.view');
                    return (
                      <label
                        key={p.key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-[#303630]"
                      >
                        <input
                          type="checkbox"
                          disabled={lockedAdmin}
                          checked={checked}
                          onChange={(e) =>
                            setMatrix((prev) => ({
                              ...prev,
                              [selectedRole]: {
                                ...prev[selectedRole],
                                [p.key]: e.target.checked,
                              },
                            }))
                          }
                          className="h-4 w-4 accent-[#244B36]"
                        />
                        <span>{p.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'auditoria' && canViewAudit && (
        <div className="space-y-4">
          <div className="grid gap-3 rounded-2xl border border-[#303630]/8 bg-white p-4 shadow-xs sm:grid-cols-3">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#303630]/40" />
              <input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Buscar por usuário, ação ou detalhes..."
                className="w-full rounded-xl border border-[#303630]/15 bg-[#F1F2EF]/40 py-2 pr-3 pl-9 text-sm outline-none focus:border-[#244B36] focus:bg-white"
              />
            </div>
            <select
              value={auditModule}
              onChange={(e) => setAuditModule(e.target.value)}
              className="rounded-xl border border-[#303630]/15 bg-white px-3 py-2 text-sm"
            >
              <option value="">Todos os módulos</option>
              {[
                'AUTENTICACAO',
                'PRODUTOS',
                'ESTOQUE',
                'VALIDADE',
                'PDV',
                'CRM',
                'FORNECEDORES',
                'COMPRAS',
                'FINANCEIRO',
                'FIDELIDADE',
                'USUARIOS',
                'CONFIGURACOES',
              ].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-hidden rounded-2xl border border-[#303630]/8 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F1F2EF]/60 font-semibold uppercase text-[#303630]/70">
                  <tr>
                    <th className="px-4 py-3">Data / Hora</th>
                    <th className="px-4 py-3">Usuário</th>
                    <th className="px-4 py-3">Módulo</th>
                    <th className="px-4 py-3">Ação</th>
                    <th className="px-4 py-3">Detalhes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F2EF]">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#F5F0E6]/40">
                      <td className="px-4 py-2.5 tabular-nums">{formatDateTimeBR(log.createdAt)}</td>
                      <td className="px-4 py-2.5 font-semibold">{log.userName}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone="olive">{log.module}</Badge>
                      </td>
                      <td className="px-4 py-2.5 font-mono">{log.action}</td>
                      <td className="max-w-md truncate px-4 py-2.5 text-[#303630]/75">
                        {log.details ? JSON.stringify(log.details) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* User Modal */}
      <Modal
        open={userModal}
        onClose={() => setUserModal(false)}
        title={userForm.id ? 'Editar Usuário' : 'Novo Usuário'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Nome Completo *</label>
            <input
              required
              value={userForm.name}
              onChange={(e) => setUserForm({ ...userForm, name: e.target.value })}
              className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">E-mail *</label>
            <input
              type="email"
              required
              value={userForm.email}
              onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
              className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Perfil de Acesso</label>
            <select
              value={userForm.role}
              onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
              className="w-full rounded-xl border border-[#303630]/15 bg-white px-3 py-2 text-sm"
            >
              {USER_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">
              {userForm.id ? 'Redefinir Senha (deixe em branco para manter)' : 'Senha Inicial *'}
            </label>
            <input
              type="password"
              required={!userForm.id}
              minLength={userForm.id ? undefined : 6}
              value={userForm.password}
              onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
              className="w-full rounded-xl border border-[#303630]/15 px-3 py-2 text-sm"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={userForm.active}
              onChange={(e) => setUserForm({ ...userForm, active: e.target.checked })}
              className="h-4 w-4 accent-[#244B36]"
            />
            <span>Usuário ativo</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setUserModal(false)}
              className="rounded-xl border border-[#303630]/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingUser}
              className="rounded-xl bg-[#244B36] px-4 py-2 text-sm font-semibold text-white"
            >
              {savingUser ? 'Salvando...' : 'Salvar Usuário'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

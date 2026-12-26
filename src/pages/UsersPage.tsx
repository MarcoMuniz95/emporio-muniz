import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, History, Plus, Search, Shield, Trash2, UserCheck } from 'lucide-react';
import { ROLE_LABELS, USER_ROLES, type PermissionKey, type UserRole } from '@shared/constants';
import { formatDateTimeBR } from '@shared/formatters';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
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
  const { user: currentUser, hasPermission, refreshUser } = useAuth();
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
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);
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

  const handleDeleteUser = async () => {
    if (!deleteTarget) return;
    setDeletingUser(true);
    try {
      const res = await apiFetch<{ ok: boolean; deactivatedOnly?: boolean; message?: string }>(
        `/api/users/${deleteTarget.id}`,
        { method: 'DELETE' },
      );
      if (res.deactivatedOnly) {
        toast({
          tone: 'info',
          title: 'Usuário desativado',
          description: res.message,
        });
      } else {
        toast({ title: 'Usuário excluído com sucesso' });
      }
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Não foi possível excluir o usuário',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingUser(false);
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
            <div className="surface-card flex flex-wrap gap-1 rounded-xl bg-white p-1">
              {canManageUsers && (
                <>
                  <button
                    type="button"
                    onClick={() => setTab('usuarios')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      tab === 'usuarios' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
                    }`}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Usuários
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('permissoes')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      tab === 'permissoes' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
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
                    tab === 'auditoria' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                Novo Usuário
              </button>
            )}
          </div>
        }
      />

      {tab === 'usuarios' && canManageUsers && (
        <div className="surface-card overflow-hidden rounded-2xl bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead className="bg-brand-muted/60 text-xs font-semibold uppercase text-brand-text/70">
                <tr>
                  <th className="px-4 py-3.5">Nome</th>
                  <th className="px-4 py-3.5">E-mail</th>
                  <th className="px-4 py-3.5">Perfil</th>
                  <th className="px-4 py-3.5">Último Acesso</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-end">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-muted">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-brand-bg/40">
                    <td className="px-4 py-3 font-semibold text-brand-text">{u.name}</td>
                    <td className="px-4 py-3 text-xs text-brand-text/75">{u.email}</td>
                    <td className="px-4 py-3">
                      <Badge tone={u.role === 'ADMIN' ? 'forest' : 'olive'}>{ROLE_LABELS[u.role]}</Badge>
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums text-brand-text/65">
                      {u.lastLoginAt ? formatDateTimeBR(u.lastLoginAt) : 'Nunca acessou'}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={u.active ? 'forest' : 'danger'}>{u.active ? 'Ativo' : 'Inativo'}</Badge>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          title="Editar usuário"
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
                          className="rounded-lg p-1.5 text-brand-text/70 hover:bg-brand-muted hover:text-brand-primary"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={u.id === currentUser?.id}
                          title={
                            u.id === currentUser?.id
                              ? 'Você não pode excluir o usuário atualmente logado'
                              : 'Excluir usuário'
                          }
                          onClick={() => setDeleteTarget(u)}
                          className="rounded-lg p-1.5 text-brand-text/70 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'permissoes' && canManageUsers && (
        <div className="surface-card space-y-4 rounded-2xl bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-brand-muted pb-4">
            <div className="flex flex-wrap gap-2">
              {USER_ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSelectedRole(r)}
                  className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                    selectedRole === r
                      ? 'bg-brand-primary text-white'
                      : 'border border-brand-text/15 bg-white text-brand-text hover:bg-brand-bg'
                  }`}
                >
                  {ROLE_LABELS[r]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleSavePermissions}
              className="rounded-xl bg-brand-primary px-5 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
            >
              Salvar Permissões ({ROLE_LABELS[selectedRole]})
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {Object.entries(groupedPerms).map(([moduleName, perms]) => (
              <div key={moduleName} className="rounded-xl border border-brand-muted bg-brand-muted/40 p-4">
                <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-brand-primary">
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
                        className="flex cursor-pointer items-center gap-2 text-xs text-brand-text"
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
                          className="h-4 w-4 accent-brand-primary"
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
          <div className="surface-card grid items-center gap-3 rounded-2xl bg-white p-4 sm:grid-cols-3">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
              <input
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Buscar por usuário, ação ou detalhes..."
                className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2 pe-3 ps-9 text-sm outline-none focus:border-brand-primary focus:bg-white"
              />
            </div>
            <select
              value={auditModule}
              onChange={(e) => setAuditModule(e.target.value)}
              className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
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

          <div className="surface-card overflow-hidden rounded-2xl bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead className="bg-brand-muted/60 font-semibold uppercase text-brand-text/70">
                  <tr>
                    <th className="px-4 py-3">Data / Hora</th>
                    <th className="px-4 py-3">Usuário</th>
                    <th className="px-4 py-3">Módulo</th>
                    <th className="px-4 py-3">Ação</th>
                    <th className="px-4 py-3">Detalhes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-muted">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-brand-bg/40">
                      <td className="px-4 py-2.5 tabular-nums">{formatDateTimeBR(log.createdAt)}</td>
                      <td className="px-4 py-2.5 font-semibold">{log.userName}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone="olive">{log.module}</Badge>
                      </td>
                      <td className="px-4 py-2.5 font-mono">{log.action}</td>
                      <td className="max-w-md truncate px-4 py-2.5 text-brand-text/75">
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
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">E-mail *</label>
            <input
              type="email"
              required
              value={userForm.email}
              onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Perfil de Acesso</label>
            <select
              value={userForm.role}
              onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })}
              className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm"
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
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={userForm.active}
              onChange={(e) => setUserForm({ ...userForm, active: e.target.checked })}
              className="h-4 w-4 accent-brand-primary"
            />
            <span>Usuário ativo</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setUserModal(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingUser}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
            >
              {savingUser ? 'Salvando...' : 'Salvar Usuário'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deletingUser && setDeleteTarget(null)}
        onConfirm={handleDeleteUser}
        loading={deletingUser}
        title="Excluir Usuário"
        description={
          deleteTarget
            ? `Tem certeza que deseja excluir o usuário "${deleteTarget.name}" (${deleteTarget.email})? Caso ele já tenha movimentações de vendas, estoque ou financeiro registradas, a conta será desativada automaticamente para preservar o histórico.`
            : ''
        }
        confirmLabel="Excluir"
        tone="danger"
      />
    </div>
  );
}

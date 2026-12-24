import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, Mail, Phone, Plus, Search, Trash2, Truck } from 'lucide-react';
import { formatCNPJOrCPF } from '@shared/formatters';
import type { Supplier } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

interface SupplierRow extends Supplier {
  productCount?: number;
  orderCount?: number;
}

export function SuppliersPage() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canManage = hasPermission('suppliers.manage');

  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<{
    id?: number;
    name: string;
    document: string;
    phone: string;
    email: string;
    address: string;
    commercialContact: string;
    notes: string;
    active: boolean;
  }>({
    name: '',
    document: '',
    phone: '',
    email: '',
    address: '',
    commercialContact: '',
    notes: '',
    active: true,
  });

  const [deleteTarget, setDeleteTarget] = useState<SupplierRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      const res = await apiFetch<{ suppliers: SupplierRow[] }>(`/api/suppliers${qs}`);
      setSuppliers(res.suppliers);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar fornecedores',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [search, toast]);

  useEffect(() => {
    void loadSuppliers();
  }, [loadSuppliers]);

  const openNew = () => {
    setForm({
      name: '',
      document: '',
      phone: '',
      email: '',
      address: '',
      commercialContact: '',
      notes: '',
      active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (s: SupplierRow) => {
    setForm({
      id: s.id,
      name: s.name,
      document: s.document ?? '',
      phone: s.phone ?? '',
      email: s.email ?? '',
      address: s.address ?? '',
      commercialContact: s.commercialContact ?? '',
      notes: s.notes ?? '',
      active: s.active,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        document: form.document || null,
        phone: form.phone || null,
        email: form.email || null,
        address: form.address || null,
        commercialContact: form.commercialContact || null,
        notes: form.notes || null,
      };
      if (form.id) {
        await apiFetch(`/api/suppliers/${form.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast({ title: 'Fornecedor atualizado' });
      } else {
        await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(payload) });
        toast({ title: 'Fornecedor cadastrado' });
      }
      setModalOpen(false);
      await loadSuppliers();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar fornecedor',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch<{ deactivatedOnly?: boolean; message?: string }>(
        `/api/suppliers/${deleteTarget.id}`,
        { method: 'DELETE' },
      );
      toast({
        title: res.deactivatedOnly ? 'Fornecedor desativado' : 'Fornecedor excluído',
        description: res.message,
      });
      setDeleteTarget(null);
      await loadSuppliers();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao remover fornecedor',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fornecedores & Parceiros"
        subtitle="Cadastro de produtores artesanais, importadoras e distribuidores."
        actions={
          canManage && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover"
            >
              <Plus className="h-4 w-4" />
              Novo Fornecedor
            </button>
          )
        }
      />

      <div className="surface-card rounded-2xl bg-white p-4">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por razão social, CNPJ/CPF ou contato comercial..."
            className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2 pe-3 ps-9 text-sm outline-none focus:border-brand-primary focus:bg-white"
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {loading ? (
          <div className="col-span-full py-10 text-center text-sm text-brand-text/60">
            Carregando fornecedores...
          </div>
        ) : suppliers.length === 0 ? (
          <div className="col-span-full rounded-2xl border border-brand-text/8 bg-white py-12 text-center text-sm text-brand-text/60">
            Nenhum fornecedor encontrado.
          </div>
        ) : (
          suppliers.map((s) => (
            <div
              key={s.id}
              className="surface-card-interactive flex flex-col justify-between rounded-2xl bg-white p-5"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-primary/10 text-brand-primary">
                      <Truck className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h3 className="font-semibold text-brand-text">{s.name}</h3>
                        {s.isDemo && <Badge tone="warning">Demo</Badge>}
                      </div>
                      <p className="text-xs text-brand-text/60">
                        {s.document ? formatCNPJOrCPF(s.document) : 'Documento não informado'}
                      </p>
                    </div>
                  </div>
                  <Badge tone={s.active ? 'forest' : 'neutral'}>
                    {s.active ? 'Ativo' : 'Inativo'}
                  </Badge>
                </div>

                <div className="space-y-1 text-xs text-brand-text/80">
                  {s.commercialContact && (
                    <p>
                      <span className="font-medium">Contato:</span> {s.commercialContact}
                    </p>
                  )}
                  {s.phone && (
                    <p className="flex items-center gap-1.5">
                      <Phone className="h-3.5 w-3.5 text-brand-secondary" />
                      {s.phone}
                    </p>
                  )}
                  {s.email && (
                    <p className="flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-brand-secondary" />
                      {s.email}
                    </p>
                  )}
                  {s.address && <p className="text-brand-text/65">{s.address}</p>}
                  {s.notes && (
                    <p className="rounded-lg bg-brand-muted/70 px-2.5 py-1.5 text-[11px] italic text-brand-text/75">
                      {s.notes}
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-brand-muted pt-3">
                <div className="flex gap-2 text-xs text-brand-text/65">
                  <span>{s.productCount ?? 0} produto(s)</span>
                  <span>•</span>
                  <span>{s.orderCount ?? 0} pedido(s)</span>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(s)}
                      className="rounded-lg p-2 text-brand-text/70 hover:bg-brand-muted hover:text-brand-primary"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(s)}
                      className="rounded-lg p-2 text-brand-text/70 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={form.id ? 'Editar Fornecedor' : 'Novo Fornecedor'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Nome ou Razão Social *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">CNPJ ou CPF</label>
              <input
                value={form.document}
                onChange={(e) => setForm({ ...form, document: e.target.value })}
                placeholder="00.000.000/0001-00"
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Contato Comercial</label>
              <input
                value={form.commercialContact}
                onChange={(e) => setForm({ ...form, commercialContact: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Telefone</label>
              <input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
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
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Endereço</label>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Observações</label>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
              className="h-4 w-4 accent-brand-primary"
            />
            <span>Fornecedor ativo</span>
          </label>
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
              {saving ? 'Salvando...' : 'Salvar Fornecedor'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title="Remover Fornecedor"
        description={`Confirmar remoção de "${deleteTarget?.name}"? Fornecedores vinculados a produtos ou pedidos serão desativados para manter a rastreabilidade.`}
      />
    </div>
  );
}

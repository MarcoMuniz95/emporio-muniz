import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit3,
  Image as ImageIcon,
  Plus,
  Search,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { PRODUCT_UNITS } from '@shared/constants';
import {
  calculateMarkupPct,
  calculateProfitMarginPct,
  formatBRL,
  formatQty,
  parseCurrencyInputToCents,
} from '@shared/formatters';
import type { Category, Product, Supplier } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';

interface ProductFormState {
  id?: number;
  name: string;
  internalCode: string;
  barcode: string;
  description: string;
  categoryId: number;
  brand: string;
  supplierId: string;
  imageUrl: string;
  unit: string;
  costReais: string;
  salePriceReais: string;
  stockQty: string;
  minStock: string;
  maxStock: string;
  isPerishable: boolean;
  active: boolean;
}

function centsToInputStr(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

export function ProductsPage() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canManage = hasPermission('products.manage');

  const [tab, setTab] = useState<'produtos' | 'categorias'>('produtos');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [lowMarginThreshold, setLowMarginThreshold] = useState(20);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [lowProfitOnly, setLowProfitOnly] = useState(false);

  // Modals
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [savingProd, setSavingProd] = useState(false);
  const [form, setForm] = useState<ProductFormState>({
    name: '',
    internalCode: '',
    barcode: '',
    description: '',
    categoryId: 1,
    brand: '',
    supplierId: '',
    imageUrl: '',
    unit: 'un',
    costReais: '0,00',
    salePriceReais: '0,00',
    stockQty: '0',
    minStock: '5',
    maxStock: '50',
    isPerishable: false,
    active: true,
  });

  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Category modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catForm, setCatForm] = useState<{
    id?: number;
    name: string;
    description: string;
    color: string;
    active: boolean;
  }>({ name: '', description: '', color: '#244B36', active: true });
  const [savingCat, setSavingCat] = useState(false);

  // Import CSV modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (categoryFilter) params.set('categoryId', categoryFilter);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (lowProfitOnly) params.set('lowProfit', 'true');

      const [prodRes, catRes, supRes] = await Promise.all([
        apiFetch<{ products: Product[]; lowMarginThreshold: number }>(
          `/api/products?${params.toString()}`,
        ),
        apiFetch<{ categories: Category[] }>('/api/products/categories'),
        hasPermission('suppliers.view')
          ? apiFetch<{ suppliers: Supplier[] }>('/api/suppliers')
          : Promise.resolve({ suppliers: [] }),
      ]);
      setProducts(prodRes.products);
      setLowMarginThreshold(prodRes.lowMarginThreshold);
      setCategories(catRes.categories);
      setSuppliers(supRes.suppliers);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao carregar catálogo',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, statusFilter, lowProfitOnly, hasPermission, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const liveCostCents = useMemo(() => parseCurrencyInputToCents(form.costReais), [form.costReais]);
  const liveSaleCents = useMemo(() => parseCurrencyInputToCents(form.salePriceReais), [form.salePriceReais]);
  const liveMarginPct = useMemo(
    () => calculateProfitMarginPct(liveCostCents, liveSaleCents),
    [liveCostCents, liveSaleCents],
  );
  const liveMarkupPct = useMemo(
    () => calculateMarkupPct(liveCostCents, liveSaleCents),
    [liveCostCents, liveSaleCents],
  );

  const openCreateProduct = () => {
    setForm({
      name: '',
      internalCode: `EMP-${String(products.length + 1).padStart(3, '0')}`,
      barcode: '',
      description: '',
      categoryId: categories[0]?.id ?? 1,
      brand: '',
      supplierId: '',
      imageUrl: '',
      unit: 'un',
      costReais: '0,00',
      salePriceReais: '0,00',
      stockQty: '0',
      minStock: '5',
      maxStock: '50',
      isPerishable: false,
      active: true,
    });
    setProdModalOpen(true);
  };

  const openEditProduct = (p: Product) => {
    setForm({
      id: p.id,
      name: p.name,
      internalCode: p.internalCode,
      barcode: p.barcode ?? '',
      description: p.description ?? '',
      categoryId: p.categoryId,
      brand: p.brand ?? '',
      supplierId: p.supplierId ? String(p.supplierId) : '',
      imageUrl: p.imageUrl ?? '',
      unit: p.unit,
      costReais: centsToInputStr(p.costCents),
      salePriceReais: centsToInputStr(p.salePriceCents),
      stockQty: String(p.stockQty),
      minStock: String(p.minStock),
      maxStock: String(p.maxStock),
      isPerishable: p.isPerishable,
      active: p.active,
    });
    setProdModalOpen(true);
  };

  const handleImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiFetch<{ url: string }>('/api/products/upload-image', {
          method: 'POST',
          body: JSON.stringify({ filename: file.name, dataUrl: String(reader.result) }),
        });
        setForm((prev) => ({ ...prev, imageUrl: res.url }));
        toast({ title: 'Imagem enviada com sucesso' });
      } catch (err) {
        toast({
          tone: 'error',
          title: 'Falha ao enviar imagem',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProd(true);
    try {
      const payload = {
        name: form.name,
        internalCode: form.internalCode,
        barcode: form.barcode || null,
        description: form.description || null,
        categoryId: Number(form.categoryId),
        brand: form.brand || null,
        supplierId: form.supplierId ? Number(form.supplierId) : null,
        imageUrl: form.imageUrl || null,
        unit: form.unit,
        costCents: parseCurrencyInputToCents(form.costReais),
        salePriceCents: parseCurrencyInputToCents(form.salePriceReais),
        stockQty: Number(form.stockQty.replace(',', '.')) || 0,
        minStock: Number(form.minStock.replace(',', '.')) || 0,
        maxStock: Number(form.maxStock.replace(',', '.')) || 0,
        isPerishable: form.isPerishable,
        active: form.active,
      };

      if (form.id) {
        await apiFetch(`/api/products/${form.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast({ title: 'Produto atualizado com sucesso' });
      } else {
        await apiFetch('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast({ title: 'Produto cadastrado com sucesso' });
      }
      setProdModalOpen(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar produto',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingProd(false);
    }
  };

  const handleDeleteProduct = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch<{ deactivatedOnly?: boolean; message?: string }>(
        `/api/products/${deleteTarget.id}`,
        { method: 'DELETE' },
      );
      toast({
        title: res.deactivatedOnly ? 'Produto desativado' : 'Produto excluído',
        description: res.message,
      });
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao excluir produto',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCat(true);
    try {
      if (catForm.id) {
        await apiFetch(`/api/products/categories/${catForm.id}`, {
          method: 'PUT',
          body: JSON.stringify(catForm),
        });
        toast({ title: 'Categoria atualizada' });
      } else {
        await apiFetch('/api/products/categories', {
          method: 'POST',
          body: JSON.stringify(catForm),
        });
        toast({ title: 'Categoria criada' });
      }
      setCatModalOpen(false);
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao salvar categoria',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingCat(false);
    }
  };

  const exportCsv = () => {
    const header = [
      'CodigoInterno',
      'CodigoBarras',
      'Nome',
      'Categoria',
      'Marca',
      'Unidade',
      'CustoR$',
      'VendaR$',
      'Margem%',
      'Estoque',
      'EstoqueMinimo',
      'EstoqueMaximo',
      'Perecivel',
      'Ativo',
    ];
    const sanitizeCsvCell = (raw: string) => {
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = products.map((p) =>
      [
        sanitizeCsvCell(p.internalCode),
        sanitizeCsvCell(p.barcode || ''),
        sanitizeCsvCell(p.name),
        sanitizeCsvCell(p.categoryName || ''),
        sanitizeCsvCell(p.brand || ''),
        sanitizeCsvCell(p.unit),
        (p.costCents / 100).toFixed(2).replace('.', ','),
        (p.salePriceCents / 100).toFixed(2).replace('.', ','),
        p.profitMarginPct.toFixed(2).replace('.', ','),
        String(p.stockQty).replace('.', ','),
        String(p.minStock).replace('.', ','),
        String(p.maxStock).replace('.', ','),
        p.isPerishable ? 'SIM' : 'NAO',
        p.active ? 'ATIVO' : 'INATIVO',
      ].join(';'),
    );
    const csv = '\uFEFF' + [header.join(';'), ...lines].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `emporio-muniz-produtos.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: 'Exportação CSV concluída' });
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    // Skip header row if first cell matches "CodigoInterno" or "Nome"
    const startIdx = /codigo|nome/i.test(lines[0]) ? 1 : 0;
    const items = lines.slice(startIdx).map((line) => {
      const sep = line.includes(';') ? ';' : ',';
      const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
      // Format: internalCode;name;categoryName;unit;cost;salePrice;stockQty;minStock;maxStock;barcode
      return {
        internalCode: cols[0] || `IMP-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        name: cols[1] || 'Produto Importado',
        categoryName: cols[2] || undefined,
        unit: cols[3] || 'un',
        costCents: parseCurrencyInputToCents(cols[4] || '0'),
        salePriceCents: parseCurrencyInputToCents(cols[5] || '0'),
        stockQty: Number((cols[6] || '0').replace(',', '.')) || 0,
        minStock: Number((cols[7] || '0').replace(',', '.')) || 0,
        maxStock: Number((cols[8] || '0').replace(',', '.')) || 0,
        barcode: cols[9] || null,
      };
    });

    setImporting(true);
    try {
      const res = await apiFetch<{ created: number; updated: number }>('/api/products/import', {
        method: 'POST',
        body: JSON.stringify({ items }),
      });
      toast({
        title: 'Importação concluída',
        description: `${res.created} produto(s) criado(s) e ${res.updated} atualizado(s).`,
      });
      setImportModalOpen(false);
      setCsvText('');
      await loadData();
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao importar CSV',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Catálogo de Produtos & Categorias"
        subtitle="Gerencie preços, custos, margens de rentabilidade, fotos, unidades e importação."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="surface-card flex flex-wrap gap-1 rounded-xl bg-white p-1">
              <button
                type="button"
                onClick={() => setTab('produtos')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === 'produtos' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
                }`}
              >
                Produtos ({products.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('categorias')}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === 'categorias' ? 'bg-brand-primary text-white' : 'text-brand-text/75 hover:bg-brand-muted'
                }`}
              >
                Categorias ({categories.length})
              </button>
            </div>

            {tab === 'produtos' && (
              <>
                <button
                  type="button"
                  onClick={exportCsv}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white ps-3 pe-3.5 py-2 text-xs font-semibold text-brand-text hover:bg-brand-muted"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar CSV
                </button>
                {canManage && (
                  <>
                    <button
                      type="button"
                      onClick={() => setImportModalOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white ps-3 pe-3.5 py-2 text-xs font-semibold text-brand-text hover:bg-brand-muted"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Importar
                    </button>
                    <button
                      type="button"
                      onClick={openCreateProduct}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover"
                    >
                      <Plus className="h-4 w-4" />
                      Novo Produto
                    </button>
                  </>
                )}
              </>
            )}

            {tab === 'categorias' && canManage && (
              <button
                type="button"
                onClick={() => {
                  setCatForm({ name: '', description: '', color: '#244B36', active: true });
                  setCatModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-brand-primary-hover"
              >
                <Plus className="h-4 w-4" />
                Nova Categoria
              </button>
            )}
          </div>
        }
      />

      {tab === 'produtos' ? (
        <>
          {/* Filter Bar */}
          <div className="surface-card grid items-center gap-3 rounded-2xl bg-white p-4 sm:grid-cols-2 xl:grid-cols-5">
            <div className="relative xl:col-span-2">
              <Search className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome, código interno, barras ou marca..."
                className="w-full rounded-xl border border-brand-text/15 bg-brand-muted/40 py-2 pe-3 ps-9 text-sm outline-none focus:border-brand-primary focus:bg-white"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              <option value="">Todas as categorias</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
            >
              <option value="ALL">Todos os status</option>
              <option value="ACTIVE">Somente ativos</option>
              <option value="INACTIVE">Somente inativos</option>
            </select>

            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-brand-text/15 px-3 py-2 text-xs font-medium text-brand-text">
              <input
                type="checkbox"
                checked={lowProfitOnly}
                onChange={(e) => setLowProfitOnly(e.target.checked)}
                className="h-4 w-4 shrink-0 accent-brand-primary"
              />
              <span className="whitespace-nowrap">Margem &lt;{lowMarginThreshold}%</span>
            </label>
          </div>

          {/* Products Table */}
          <div className="surface-card overflow-hidden rounded-2xl bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="border-b border-brand-muted bg-brand-muted/60 text-xs font-semibold uppercase tracking-wider text-brand-text/70">
                  <tr>
                    <th className="px-3 py-3">Produto</th>
                    <th className="px-3 py-3">Categoria</th>
                    <th className="px-3 py-3 text-end">Custo</th>
                    <th className="px-3 py-3 text-end">Venda</th>
                    <th className="px-3 py-3 text-end">Margem</th>
                    <th className="px-3 py-3 text-end">Estoque</th>
                    <th className="px-3 py-3">Status</th>
                    {canManage && <th className="px-3 py-3 text-end">Ações</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-muted">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-sm text-brand-text/60">
                        Carregando produtos...
                      </td>
                    </tr>
                  ) : products.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-10 text-center text-sm text-brand-text/60">
                        Nenhum produto encontrado para os filtros atuais.
                      </td>
                    </tr>
                  ) : (
                    products.map((p) => {
                      const isLowMargin = p.profitMarginPct < lowMarginThreshold;
                      const isLowStock = p.stockQty <= p.minStock;
                      return (
                        <tr key={p.id} className="transition hover:bg-brand-bg/40">
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2.5">
                              {p.imageUrl ? (
                                <img
                                  src={p.imageUrl}
                                  alt={p.name}
                                  className="content-image h-9 w-9 rounded-xl object-cover"
                                />
                              ) : (
                                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-muted text-brand-text/40">
                                  <ImageIcon className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="font-semibold text-brand-text">{p.name}</p>
                                  {p.isDemo && <Badge tone="warning">Demo</Badge>}
                                </div>
                                <p className="text-[11px] text-brand-text/60">
                                  {p.internalCode}
                                  {p.barcode ? ` • EAN: ${p.barcode}` : ''}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand-text">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: p.categoryColor || '#244B36' }}
                              />
                              {p.categoryName}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-end whitespace-nowrap tabular-nums text-brand-text/75">
                            {formatBRL(p.costCents)}
                          </td>
                          <td className="px-3 py-2.5 text-end whitespace-nowrap font-semibold tabular-nums text-brand-primary">
                            {formatBRL(p.salePriceCents)}
                            <span className="ms-1 text-[11px] font-normal text-brand-text/55">/{p.unit}</span>
                          </td>
                          <td className="px-3 py-2.5 text-end tabular-nums">
                            <div className="inline-flex items-center gap-1">
                              {isLowMargin && (
                                <AlertTriangle
                                  className="h-3.5 w-3.5 text-amber-600"
                                  aria-label="Baixa rentabilidade"
                                />
                              )}
                              <Badge tone={isLowMargin ? 'warning' : 'olive'}>
                                {p.profitMarginPct.toFixed(1).replace('.', ',')}%
                              </Badge>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-end tabular-nums">
                            <Badge tone={isLowStock ? 'danger' : 'neutral'}>
                              {formatQty(p.stockQty)} {p.unit}
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5">
                            <Badge tone={p.active ? 'forest' : 'neutral'}>
                              {p.active ? 'Ativo' : 'Inativo'}
                            </Badge>
                          </td>
                          {canManage && (
                            <td className="px-3 py-2.5 text-end whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openEditProduct(p)}
                                  title="Editar produto"
                                  className="rounded-lg p-2 text-brand-text/70 hover:bg-brand-muted hover:text-brand-primary"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(p)}
                                  title="Excluir / Desativar produto"
                                  className="rounded-lg p-2 text-brand-text/70 hover:bg-red-50 hover:text-red-700"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Categories Grid */
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {categories.map((cat) => (
            <div
              key={cat.id}
              className="surface-card flex items-start justify-between rounded-2xl bg-white p-5"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className="h-3.5 w-3.5 rounded-full"
                    style={{ backgroundColor: cat.color }}
                  />
                  <h3 className="font-semibold text-brand-text">{cat.name}</h3>
                </div>
                <p className="text-xs text-brand-text/65">{cat.description || 'Sem descrição.'}</p>
                <div className="pt-1 flex items-center gap-2">
                  <Badge tone="olive">{cat.productCount ?? 0} produto(s)</Badge>
                  <Badge tone={cat.active ? 'forest' : 'neutral'}>
                    {cat.active ? 'Ativa' : 'Inativa'}
                  </Badge>
                </div>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setCatForm({
                      id: cat.id,
                      name: cat.name,
                      description: cat.description ?? '',
                      color: cat.color,
                      active: cat.active,
                    });
                    setCatModalOpen(true);
                  }}
                  className="rounded-lg p-1.5 text-brand-text/60 hover:bg-brand-muted hover:text-brand-primary"
                >
                  <Edit3 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Product Modal */}
      <Modal
        open={prodModalOpen}
        onClose={() => setProdModalOpen(false)}
        title={form.id ? 'Editar Produto' : 'Cadastrar Novo Produto'}
        subtitle="A margem de lucro é calculada automaticamente entre custo e preço de venda."
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSaveProduct} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Nome do Produto *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Código Interno *</label>
              <input
                required
                value={form.internalCode}
                onChange={(e) => setForm({ ...form, internalCode: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Código de Barras (EAN)</label>
              <input
                value={form.barcode}
                onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                placeholder="789..."
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Categoria *</label>
              <select
                required
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: Number(e.target.value) })}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Marca</label>
              <input
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Fornecedor Principal</label>
              <select
                value={form.supplierId}
                onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
              >
                <option value="">Sem fornecedor vinculado</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Unidade de Medida *</label>
              <div className="flex gap-2">
                <select
                  value={PRODUCT_UNITS.some((u) => u.value === form.unit) ? form.unit : '_custom'}
                  onChange={(e) => {
                    if (e.target.value !== '_custom') setForm({ ...form, unit: e.target.value });
                  }}
                  className="flex-1 rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm outline-none focus:border-brand-primary"
                >
                  {PRODUCT_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                  <option value="_custom">Outra unidade...</option>
                </select>
                <input
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-20 rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
                  placeholder="un"
                />
              </div>
            </div>
          </div>

          {/* Pricing & Automatic Margin */}
          <div className="rounded-2xl border border-brand-secondary/25 bg-brand-bg/60 p-4">
            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-brand-text/80">Preço de Custo (R$)</label>
                <input
                  required
                  value={form.costReais}
                  onChange={(e) => setForm({ ...form, costReais: e.target.value })}
                  className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-brand-text/80">Preço de Venda (R$)</label>
                <input
                  required
                  value={form.salePriceReais}
                  onChange={(e) => setForm({ ...form, salePriceReais: e.target.value })}
                  className="w-full rounded-xl border border-brand-text/15 bg-white px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
                />
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-brand-text/80">Margem de Lucro</p>
                <div className="flex min-h-[38px] items-center rounded-xl bg-white px-3 py-1.5 text-sm font-bold tabular-nums">
                  <span className={liveMarginPct < lowMarginThreshold ? 'text-amber-700' : 'text-brand-primary'}>
                    {liveMarginPct.toFixed(2).replace('.', ',')}%
                  </span>
                </div>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-brand-text/80">Markup s/ Custo</p>
                <div className="flex min-h-[38px] items-center rounded-xl bg-white px-3 py-1.5 text-sm font-medium tabular-nums text-brand-text">
                  {liveMarkupPct.toFixed(1).replace('.', ',')}%
                </div>
              </div>
            </div>
          </div>

          {/* Stock quantities */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Quantidade em Estoque</label>
              <input
                required
                value={form.stockQty}
                onChange={(e) => setForm({ ...form, stockQty: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Estoque Mínimo</label>
              <input
                required
                value={form.minStock}
                onChange={(e) => setForm({ ...form, minStock: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Estoque Máximo</label>
              <input
                required
                value={form.maxStock}
                onChange={(e) => setForm({ ...form, maxStock: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm tabular-nums outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          {/* Photo & Description */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Foto do Produto (Arquivo ou URL)</label>
              <div className="flex items-center gap-2">
                <input
                  value={form.imageUrl}
                  onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
                  placeholder="/uploads/... ou https://..."
                  className="flex-1 rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
                />
                <label className="cursor-pointer rounded-xl border border-brand-text/15 bg-brand-muted px-3 py-2 text-xs font-semibold text-brand-text hover:bg-[#E5E7E2]">
                  Enviar
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImageFile} />
                </label>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-brand-text/80">Descrição</label>
              <input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Notas de degustação, origem, peso..."
                className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.isPerishable}
                onChange={(e) => setForm({ ...form, isPerishable: e.target.checked })}
                className="h-4 w-4 accent-brand-primary"
              />
              <span>Produto perecível (controle de lotes e validade)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
                className="h-4 w-4 accent-brand-primary"
              />
              <span>Produto ativo para venda</span>
            </label>
          </div>

          <div className="flex justify-end gap-2.5 border-t border-brand-muted pt-4">
            <button
              type="button"
              onClick={() => setProdModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingProd}
              className="rounded-xl bg-brand-primary px-5 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:opacity-50"
            >
              {savingProd ? 'Salvando...' : form.id ? 'Salvar Alterações' : 'Cadastrar Produto'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={catForm.id ? 'Editar Categoria' : 'Nova Categoria'}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleSaveCategory} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Nome da Categoria *</label>
            <div className="relative">
              <Tag className="pointer-events-none absolute top-1/2 start-3 h-4 w-4 -translate-y-1/2 text-brand-text/40" />
              <input
                required
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                className="w-full rounded-xl border border-brand-text/15 py-2 pe-3 ps-9 text-sm outline-none focus:border-brand-primary"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-brand-text/80">Descrição</label>
            <input
              value={catForm.description}
              onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
              className="w-full rounded-xl border border-brand-text/15 px-3 py-2 text-sm outline-none focus:border-brand-primary"
            />
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-sm">
              <span>Cor no painel:</span>
              <input
                type="color"
                value={catForm.color}
                onChange={(e) => setCatForm({ ...catForm, color: e.target.value })}
                className="h-8 w-12 cursor-pointer rounded border border-brand-text/15"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={catForm.active}
                onChange={(e) => setCatForm({ ...catForm, active: e.target.checked })}
                className="h-4 w-4 accent-brand-primary"
              />
              <span>Ativa</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCatModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingCat}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              {savingCat ? 'Salvando...' : 'Salvar Categoria'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Import CSV Modal */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Importar Produtos via CSV"
        subtitle="Cole linhas separadas por ponto-e-vírgula (Codigo;Nome;Categoria;Unidade;Custo;Venda;Estoque;Min;Max;EAN)."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleImportCsv} className="space-y-4">
          <textarea
            rows={7}
            required
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="EMP-101;Azeite Grego Kalamata 500ml;Azeites & Condimentos;gf;48,00;89,90;12;4;24;7890001234567"
            className="w-full rounded-xl border border-brand-text/15 p-3 font-mono text-xs outline-none focus:border-brand-primary"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(false)}
              className="rounded-xl border border-brand-text/15 px-4 py-2 text-sm font-medium hover:bg-brand-muted"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={importing}
              className="rounded-xl bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover"
            >
              {importing ? 'Importando...' : 'Processar Importação'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteProduct}
        loading={deleting}
        title="Excluir / Desativar Produto"
        description={`Deseja remover "${deleteTarget?.name}"? Caso o produto possua histórico de vendas ou pedidos, ele será desativado automaticamente para preservar o histórico fiscal.`}
        confirmLabel="Confirmar"
      />
    </div>
  );
}

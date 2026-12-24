import { useCallback, useEffect, useState } from 'react';
import { BarChart3, FileSpreadsheet, FileText } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  addDaysISODate,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  formatQty,
  todayISODateSP,
} from '@shared/formatters';
import type { Category, Product, Supplier } from '@shared/types';
import { useAuth } from '@/contexts/AuthContext';
import { hexToRgbTuple, useBranding } from '@/contexts/BrandingContext';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ToastProvider';
import { PageHeader } from '@/components/ui/PageHeader';

interface ReportColumn {
  key: string;
  label: string;
  format?: 'text' | 'currency' | 'qty' | 'pct' | 'date' | 'datetime';
}

interface ReportResponse {
  type: string;
  title: string;
  subtitle: string;
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  summary: Array<{ label: string; value: string }>;
}

const REPORT_TYPES = [
  { id: 'vendas_periodo', label: 'Vendas por Período' },
  { id: 'mais_vendidos', label: 'Produtos Mais Vendidos' },
  { id: 'menos_vendidos', label: 'Produtos Menos Vendidos' },
  { id: 'mais_lucrativos', label: 'Produtos Mais Lucrativos' },
  { id: 'baixa_margem', label: 'Produtos com Baixa Margem' },
  { id: 'estoque_atual', label: 'Estoque Atual' },
  { id: 'proximos_vencimento', label: 'Próximos do Vencimento' },
  { id: 'perdas_avarias', label: 'Perdas e Avarias' },
  { id: 'compras_fornecedor', label: 'Compras por Fornecedor' },
  { id: 'desempenho_clientes', label: 'Desempenho de Clientes' },
  { id: 'fluxo_caixa', label: 'Fluxo de Caixa' },
];

function formatCell(value: unknown, format?: ReportColumn['format']): string {
  if (value === null || value === undefined) return '—';
  switch (format) {
    case 'currency':
      return formatBRL(Number(value));
    case 'qty':
      return formatQty(Number(value));
    case 'pct':
      return `${Number(value).toFixed(2).replace('.', ',')}%`;
    case 'date':
      return formatDateBR(String(value));
    case 'datetime':
      return formatDateTimeBR(String(value));
    default:
      return String(value);
  }
}

export function ReportsPage() {
  const { hasPermission } = useAuth();
  const { branding } = useBranding();
  const { toast } = useToast();
  const canExport = hasPermission('reports.export');

  const today = todayISODateSP();
  const [selectedType, setSelectedType] = useState('vendas_periodo');
  const [startDate, setStartDate] = useState(addDaysISODate(today, -30));
  const [endDate, setEndDate] = useState(today);
  const [categoryId, setCategoryId] = useState('');
  const [productId, setProductId] = useState('');
  const [supplierId, setSupplierId] = useState('');

  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiFetch<{ categories: Category[] }>('/api/products/categories'),
      apiFetch<{ products: Product[] }>('/api/products'),
      hasPermission('suppliers.view')
        ? apiFetch<{ suppliers: Supplier[] }>('/api/suppliers')
        : Promise.resolve({ suppliers: [] }),
    ])
      .then(([catRes, prodRes, supRes]) => {
        setCategories(catRes.categories);
        setProducts(prodRes.products);
        setSuppliers(supRes.suppliers);
      })
      .catch(() => {
        // ignore filter options failure
      });
  }, [hasPermission]);

  const buildQueryString = useCallback(() => {
    const params = new URLSearchParams({ startDate, endDate });
    if (categoryId) params.set('categoryId', categoryId);
    if (productId) params.set('productId', productId);
    if (supplierId) params.set('supplierId', supplierId);
    return params.toString();
  }, [startDate, endDate, categoryId, productId, supplierId]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<ReportResponse>(`/api/reports/${selectedType}?${buildQueryString()}`);
      setReport(res);
    } catch (err) {
      toast({
        tone: 'error',
        title: 'Erro ao gerar relatório',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [selectedType, buildQueryString, toast]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const exportPdf = () => {
    if (!report) return;
    const doc = new jsPDF({ orientation: report.columns.length > 6 ? 'landscape' : 'portrait' });
    const primaryRgb = hexToRgbTuple(branding.primaryColor);
    const textRgb = hexToRgbTuple(branding.textColor);
    const bgRgb = hexToRgbTuple(branding.backgroundColor);
    const brandSlug =
      branding.appName
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'sistema';

    doc.setFontSize(16);
    doc.setTextColor(...primaryRgb);
    doc.text(`${branding.appName} — ${report.title}`, 14, 16);

    doc.setFontSize(10);
    doc.setTextColor(...textRgb);
    doc.text(`${report.subtitle} • Emitido em ${formatDateTimeBR(new Date())}`, 14, 23);

    autoTable(doc, {
      startY: 28,
      head: [report.columns.map((c) => c.label)],
      body: report.rows.map((r) => report.columns.map((c) => formatCell(r[c.key], c.format))),
      headStyles: { fillColor: primaryRgb, textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8 },
      alternateRowStyles: { fillColor: bgRgb },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 40;
    doc.setFontSize(10);
    let yOffset = finalY + 10;
    for (const s of report.summary) {
      doc.text(`${s.label}: ${s.value}`, 14, yOffset);
      yOffset += 6;
    }

    doc.save(`${brandSlug}-${report.type}-${today}.pdf`);
    toast({ title: 'PDF exportado com sucesso' });
  };

  const exportExcel = () => {
    if (!report) return;
    window.open(`/api/reports/${selectedType}/excel?${buildQueryString()}`, '_blank');
    toast({ title: 'Download do Excel (.xlsx) iniciado' });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Relatórios & Indicadores Gerenciais"
        subtitle="Análises detalhadas de vendas, rentabilidade, estoque, perdas, fornecedores, CRM e caixa."
        actions={
          canExport &&
          report && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportPdf}
                className="inline-flex items-center gap-1.5 rounded-xl border border-brand-text/15 bg-white ps-3.5 pe-4 py-2 text-xs font-semibold text-brand-text hover:bg-brand-muted"
              >
                <FileText className="h-4 w-4 text-red-700" />
                Exportar PDF
              </button>
              <button
                type="button"
                onClick={exportExcel}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-primary ps-3.5 pe-4 py-2 text-xs font-semibold text-white hover:bg-brand-primary-hover"
              >
                <FileSpreadsheet className="h-4 w-4" />
                Exportar Excel (.xlsx)
              </button>
            </div>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Report Selector */}
        <div className="surface-card rounded-2xl bg-white p-4 lg:col-span-3">
          <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-brand-text/70">
            <BarChart3 className="h-4 w-4 text-brand-primary" />
            Modelos de Relatório
          </p>
          <div className="space-y-1">
            {REPORT_TYPES.map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => setSelectedType(rt.id)}
                className={`w-full rounded-xl px-3 py-2.5 text-start text-xs font-medium transition ${
                  selectedType === rt.id
                    ? 'bg-brand-primary font-semibold text-white'
                    : 'text-brand-text hover:bg-brand-bg'
                }`}
              >
                {rt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Filters & Table */}
        <div className="space-y-4 lg:col-span-9">
          <div className="surface-card grid gap-3 rounded-2xl bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-brand-text/65">Data Inicial</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-brand-text/65">Data Final</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-brand-text/65">Categoria</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Todas</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-brand-text/65">Produto</label>
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Todos</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-brand-text/65">Fornecedor</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full rounded-xl border border-brand-text/15 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Todos</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {report && (
            <div className="space-y-4">
              {/* Summary strip */}
              <div className="grid gap-3 sm:grid-cols-3">
                {report.summary.map((s) => (
                  <div
                    key={s.label}
                    className="surface-card rounded-2xl bg-white p-4"
                  >
                    <p className="text-xs text-brand-text/65">{s.label}</p>
                    <p className="mt-1 text-xl font-bold text-brand-primary tabular-nums">{s.value}</p>
                  </div>
                ))}
              </div>

              {/* Report Table */}
              <div className="surface-card overflow-hidden rounded-2xl bg-white">
                <div className="border-b border-brand-muted px-5 py-4">
                  <h2 className="text-base font-semibold text-brand-text">{report.title}</h2>
                  <p className="text-xs text-brand-text/60">{report.subtitle}</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-brand-muted/70 font-semibold uppercase text-brand-text/75">
                      <tr>
                        {report.columns.map((col) => (
                          <th
                            key={col.key}
                            className={`px-4 py-3 ${
                              col.format === 'currency' || col.format === 'qty' || col.format === 'pct'
                                ? 'text-end'
                                : ''
                            }`}
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-brand-muted">
                      {loading ? (
                        <tr>
                          <td colSpan={report.columns.length} className="px-4 py-8 text-center">
                            Gerando relatório...
                          </td>
                        </tr>
                      ) : report.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={report.columns.length}
                            className="px-4 py-8 text-center text-brand-text/60"
                          >
                            Nenhum registro encontrado para os filtros aplicados.
                          </td>
                        </tr>
                      ) : (
                        report.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-brand-bg/40">
                            {report.columns.map((col) => (
                              <td
                                key={col.key}
                                className={`px-4 py-2.5 tabular-nums ${
                                  col.format === 'currency' || col.format === 'qty' || col.format === 'pct'
                                    ? 'text-end font-medium'
                                    : ''
                                }`}
                              >
                                {formatCell(row[col.key], col.format)}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

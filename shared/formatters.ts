import { APP_TIMEZONE } from './constants.js';

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const qtyFormatter = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

export function formatBRL(cents: number | null | undefined): string {
  const safe = Number.isFinite(cents) ? Number(cents) : 0;
  return brlFormatter.format(safe / 100);
}

export function formatQty(qty: number | null | undefined): string {
  const safe = Number.isFinite(qty) ? Number(qty) : 0;
  return qtyFormatter.format(safe);
}

export function roundQty(qty: number): number {
  return Math.round((qty + Number.EPSILON) * 1000) / 1000;
}

export function parseCurrencyInputToCents(raw: string | number): number {
  if (typeof raw === 'number') {
    return Math.round(raw * 100);
  }
  const cleaned = raw.replace(/[^\d,.-]/g, '').trim();
  if (!cleaned) return 0;
  // Support Brazilian format "1.234,56" or plain "123.45"
  let normalized = cleaned;
  if (cleaned.includes(',')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  }
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function calculateProfitMarginPct(costCents: number, salePriceCents: number): number {
  if (salePriceCents <= 0) return 0;
  const margin = ((salePriceCents - costCents) / salePriceCents) * 100;
  return Math.round(margin * 100) / 100;
}

export function calculateMarkupPct(costCents: number, salePriceCents: number): number {
  if (costCents <= 0) return 0;
  const markup = ((salePriceCents - costCents) / costCents) * 100;
  return Math.round(markup * 100) / 100;
}

/**
 * Returns YYYY-MM-DD in America/Sao_Paulo timezone.
 */
export function todayISODateSP(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function addDaysISODate(baseDate: string, days: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysISODate(targetDate: string, referenceDate: string = todayISODateSP()): number {
  const [ty, tm, td] = targetDate.slice(0, 10).split('-').map(Number);
  const [ry, rm, rd] = referenceDate.slice(0, 10).split('-').map(Number);
  const t = Date.UTC(ty, tm - 1, td);
  const r = Date.UTC(ry, rm - 1, rd);
  return Math.round((t - r) / (1000 * 60 * 60 * 24));
}

export function formatDateBR(input: string | Date | null | undefined): string {
  if (!input) return '—';
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split('-');
    return `${d}/${m}/${y}`;
  }
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: APP_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatDateTimeBR(input: string | Date | null | undefined): string {
  if (!input) return '—';
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: APP_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatTimeBR(input: string | Date | null | undefined): string {
  if (!input) return '—';
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: APP_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

export function isValidCPF(raw: string): boolean {
  const cpf = digitsOnly(raw);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(cpf[i]) * (10 - i);
  let rev = 11 - (sum % 11);
  if (rev >= 10) rev = 0;
  if (rev !== Number(cpf[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(cpf[i]) * (11 - i);
  rev = 11 - (sum % 11);
  if (rev >= 10) rev = 0;
  return rev === Number(cpf[10]);
}

export function isValidCNPJ(raw: string): boolean {
  const cnpj = digitsOnly(raw);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const calc = (sliceLen: number, weights: number[]) => {
    let sum = 0;
    for (let i = 0; i < sliceLen; i++) sum += Number(cnpj[i]) * weights[i];
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };
  const d1 = calc(12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(cnpj[12])) return false;
  const d2 = calc(13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(cnpj[13]);
}

export function isValidCpfOrCnpj(raw: string): boolean {
  const digits = digitsOnly(raw);
  if (digits.length === 11) return isValidCPF(digits);
  if (digits.length === 14) return isValidCNPJ(digits);
  return false;
}

export function formatCPF(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = digitsOnly(raw);
  if (d.length !== 11) return raw;
  return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

export function maskCPF(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = digitsOnly(raw);
  if (d.length !== 11) return raw;
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

export function formatCNPJOrCPF(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = digitsOnly(raw);
  if (d.length === 11) return formatCPF(d);
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return raw;
}

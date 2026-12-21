import type { LucideIcon } from 'lucide-react';

export function KpiCard({
  title,
  value,
  subtitle,
  icon: Icon,
  tone = 'forest',
  onClick,
}: {
  title: string;
  value: string;
  subtitle?: string;
  icon: LucideIcon;
  tone?: 'forest' | 'olive' | 'warning' | 'danger' | 'neutral';
  onClick?: () => void;
}) {
  const iconStyles = {
    forest: 'bg-[#244B36]/10 text-[#244B36]',
    olive: 'bg-[#71865A]/15 text-[#71865A]',
    warning: 'bg-amber-100 text-amber-800',
    danger: 'bg-red-100 text-red-700',
    neutral: 'bg-[#F1F2EF] text-[#303630]',
  }[tone];

  return (
    <div
      onClick={onClick}
      className={`flex flex-col justify-between rounded-2xl border border-[#303630]/8 bg-white p-4 shadow-xs transition-all duration-200 hover:shadow-md ${
        onClick ? 'cursor-pointer hover:border-[#244B36]/30' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase leading-snug tracking-wider text-[#303630]/65">
          {title}
        </p>
        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${iconStyles}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <div className="mt-2.5">
        <p className="text-xl font-bold tracking-tight text-[#303630] tabular-nums xl:text-[22px]">
          {value}
        </p>
        {subtitle && (
          <p className="mt-1 text-xs leading-snug text-[#303630]/65">{subtitle}</p>
        )}
      </div>
    </div>
  );
}

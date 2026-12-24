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
    forest: 'bg-brand-primary/10 text-brand-primary',
    olive: 'bg-brand-secondary/15 text-brand-secondary',
    warning: 'bg-amber-100 text-amber-800',
    danger: 'bg-red-100 text-red-700',
    neutral: 'bg-brand-muted text-brand-text',
  }[tone];

  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`flex flex-col justify-between rounded-2xl bg-white p-4 ${
        onClick ? 'surface-card-interactive cursor-pointer' : 'surface-card'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase leading-snug tracking-wider text-brand-text/65">
          {title}
        </p>
        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconStyles}`}>
          <Icon className="h-4 w-4" strokeWidth={2} absoluteStrokeWidth />
        </div>
      </div>
      <div className="mt-2.5">
        <p className="text-xl font-bold tracking-tight text-brand-text tabular-nums xl:text-[22px]">
          {value}
        </p>
        {subtitle && (
          <p className="mt-1 text-xs leading-snug text-brand-text/65">{subtitle}</p>
        )}
      </div>
    </div>
  );
}

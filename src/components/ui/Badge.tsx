import React from 'react';

export type BadgeTone = 'forest' | 'olive' | 'warning' | 'danger' | 'neutral';

const TONE_CLASSES: Record<BadgeTone, string> = {
  forest: 'bg-[#244B36]/12 text-[#244B36] border-[#244B36]/20',
  olive: 'bg-[#71865A]/15 text-[#4B5B39] border-[#71865A]/25',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-red-50 text-red-800 border-red-200',
  neutral: 'bg-[#F1F2EF] text-[#303630]/80 border-[#303630]/10',
};

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

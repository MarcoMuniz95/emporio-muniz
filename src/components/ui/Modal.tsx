import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-2xl',
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-brand-text/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`surface-overlay flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-2xl bg-white ${maxWidth}`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-brand-muted px-6 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-brand-text">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-brand-text/65">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="shrink-0 rounded-lg p-1.5 text-brand-text/60 transition hover:bg-brand-muted hover:text-brand-text"
          >
            <X className="h-5 w-5" strokeWidth={2} absoluteStrokeWidth />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2.5 border-t border-brand-muted bg-brand-muted/40 px-6 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

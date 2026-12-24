import React, { createContext, useCallback, useContext, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface ToastContextValue {
  toast: (opts: { tone?: ToastTone; title: string; description?: string }) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const toast = useCallback(
    ({ tone = 'success', title, description }: { tone?: ToastTone; title: string; description?: string }) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setItems((prev) => [...prev, { id, tone, title, description }]);
      setTimeout(() => {
        setItems((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    [],
  );

  const dismiss = (id: number) => setItems((prev) => prev.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="no-print toast-viewport z-50 flex w-full flex-col gap-2 pointer-events-none">
        {items.map((t) => {
          const Icon =
            t.tone === 'error' ? AlertCircle : t.tone === 'info' ? Info : CheckCircle2;
          const iconColor =
            t.tone === 'error'
              ? 'text-[#9E3E33]'
              : t.tone === 'info'
                ? 'text-brand-secondary'
                : 'text-brand-primary';

          return (
            <div
              key={t.id}
              className="surface-overlay pointer-events-auto flex items-start gap-3 rounded-xl bg-white p-3.5 text-brand-text transition-all"
            >
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconColor}`} strokeWidth={2} absoluteStrokeWidth />
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-semibold text-brand-text">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs text-brand-text/75">{t.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="shrink-0 rounded-md p-1 text-brand-text/50 hover:bg-brand-muted hover:text-brand-text"
              >
                <X className="h-4 w-4" strokeWidth={2} absoluteStrokeWidth />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast deve ser usado dentro de ToastProvider.');
  return ctx;
}

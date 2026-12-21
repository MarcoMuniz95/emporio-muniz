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
      <div className="no-print fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2 pointer-events-none">
        {items.map((t) => {
          const styles =
            t.tone === 'error'
              ? 'border-[#9E3E33]/30 bg-white text-[#303630]'
              : t.tone === 'info'
                ? 'border-[#71865A]/40 bg-white text-[#303630]'
                : 'border-[#244B36]/30 bg-white text-[#303630]';
          const Icon =
            t.tone === 'error' ? AlertCircle : t.tone === 'info' ? Info : CheckCircle2;
          const iconColor =
            t.tone === 'error'
              ? 'text-[#9E3E33]'
              : t.tone === 'info'
                ? 'text-[#71865A]'
                : 'text-[#244B36]';

          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-lg transition-all ${styles}`}
            >
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconColor}`} />
              <div className="flex-1 text-sm">
                <p className="font-semibold text-[#303630]">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs text-[#303630]/75">{t.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="rounded-md p-1 text-[#303630]/50 hover:bg-[#F1F2EF] hover:text-[#303630]"
              >
                <X className="h-4 w-4" />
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

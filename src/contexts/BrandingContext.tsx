import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { DEFAULT_BRANDING } from '@shared/constants';
import type { BrandingConfig } from '@shared/types';
import { apiFetch } from '@/lib/api';

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) return [36, 75, 54];
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

export function darkenHex(hex: string, factor = 0.8): string {
  const [r, g, b] = hexToRgbTuple(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n * factor)));
  const toHex = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function applyBrandingToDocument(branding: BrandingConfig): void {
  const root = document.documentElement;
  root.style.setProperty('--brand-primary', branding.primaryColor);
  root.style.setProperty('--brand-primary-hover', darkenHex(branding.primaryColor, 0.8));
  root.style.setProperty('--brand-secondary', branding.secondaryColor);
  root.style.setProperty('--brand-secondary-hover', darkenHex(branding.secondaryColor, 0.82));
  root.style.setProperty('--brand-bg', branding.backgroundColor);
  root.style.setProperty('--brand-surface', branding.surfaceColor || '#FFFFFF');
  root.style.setProperty('--brand-muted', branding.mutedColor || '#F1F2EF');
  root.style.setProperty('--brand-text', branding.textColor);
  document.title = `${branding.appName} — ${branding.tagline || 'Gestão ERP & CRM'}`;
}

interface BrandingContextValue {
  branding: BrandingConfig;
  setBranding: (next: BrandingConfig) => void;
  previewBranding: (next: BrandingConfig) => void;
  refreshBranding: () => Promise<void>;
}

const BrandingContext = createContext<BrandingContextValue | null>(null);

export function BrandingProvider({ children }: { children: React.ReactNode }) {
  const [branding, setBrandingState] = useState<BrandingConfig>({ ...DEFAULT_BRANDING });

  const setBranding = useCallback((next: BrandingConfig) => {
    setBrandingState(next);
    applyBrandingToDocument(next);
  }, []);

  const previewBranding = useCallback((next: BrandingConfig) => {
    applyBrandingToDocument(next);
  }, []);

  const refreshBranding = useCallback(async () => {
    try {
      const res = await apiFetch<{ branding: BrandingConfig }>('/api/settings/public-branding');
      if (res.branding) {
        setBranding(res.branding);
      }
    } catch {
      applyBrandingToDocument(DEFAULT_BRANDING);
    }
  }, [setBranding]);

  useEffect(() => {
    applyBrandingToDocument(DEFAULT_BRANDING);
    void refreshBranding();
  }, [refreshBranding]);

  return (
    <BrandingContext.Provider value={{ branding, setBranding, previewBranding, refreshBranding }}>
      {children}
    </BrandingContext.Provider>
  );
}

export function useBranding(): BrandingContextValue {
  const ctx = useContext(BrandingContext);
  if (!ctx) throw new Error('useBranding deve ser usado dentro de BrandingProvider.');
  return ctx;
}

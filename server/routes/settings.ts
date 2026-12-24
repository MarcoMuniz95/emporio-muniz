import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { DEFAULT_BRANDING } from '../../shared/constants.js';
import type { BrandingConfig } from '../../shared/types.js';
import { getDb, withTransaction } from '../db/connection.js';
import { clearDemoData, seedDemoDataIfNeeded } from '../db/seed.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody } from '../utils/http.js';

export const settingsRouter = Router();

export function getBrandingConfig(): BrandingConfig {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM system_settings WHERE key = 'branding'").get() as
    | { value_json: string }
    | undefined;
  if (!row) return { ...DEFAULT_BRANDING };
  return { ...DEFAULT_BRANDING, ...(JSON.parse(row.value_json) as Partial<BrandingConfig>) };
}

// Public read-only endpoint so Login screen & page title load brand identity before authentication
settingsRouter.get('/public-branding', (_req, res) => {
  res.json({ branding: getBrandingConfig() });
});

// All remaining settings endpoints require authentication
settingsRouter.use(requireAuth);

export function getSettingsPayload() {
  const db = getDb();
  const rows = db.prepare('SELECT key, value_json FROM system_settings').all() as Array<{
    key: string;
    value_json: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, JSON.parse(r.value_json)]));

  const demoProducts = (db.prepare('SELECT COUNT(*) as c FROM products WHERE is_demo = 1').get() as { c: number }).c;
  const demoSales = (db.prepare('SELECT COUNT(*) as c FROM sales WHERE is_demo = 1').get() as { c: number }).c;
  const demoCustomers = (db.prepare('SELECT COUNT(*) as c FROM customers WHERE is_demo = 1').get() as { c: number }).c;

  return {
    branding: { ...DEFAULT_BRANDING, ...(map.get('branding') ?? {}) },
    storeProfile: map.get('store_profile'),
    alertsConfig: map.get('alerts_config'),
    paymentMethods: map.get('payment_methods'),
    loyaltyConfig: map.get('loyalty_config'),
    demoStats: {
      hasDemoData: demoProducts > 0 || demoSales > 0 || demoCustomers > 0,
      demoProducts,
      demoSales,
      demoCustomers,
    },
  };
}

const hexColor = z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/, 'Cor hexadecimal inválida (use #RRGGBB).');

const settingsUpdateSchema = z.object({
  branding: z
    .object({
      appName: z.string().trim().min(2, 'Informe o nome da marca/empresa.').max(60),
      tagline: z.string().trim().max(60).optional().default('ERP & CRM'),
      loginDescription: z.string().trim().max(240).optional().default(''),
      logoUrl: z.string().trim().max(500).nullable().optional().default(null),
      primaryColor: hexColor,
      secondaryColor: hexColor,
      backgroundColor: hexColor,
      surfaceColor: hexColor.optional().default('#FFFFFF'),
      mutedColor: hexColor.optional().default('#F1F2EF'),
      textColor: hexColor,
    })
    .optional(),
  storeProfile: z
    .object({
      name: z.string().trim().min(2),
      tradeName: z.string().trim().min(2),
      cnpj: z.string().trim().optional().default(''),
      phone: z.string().trim().optional().default(''),
      email: z.string().trim().optional().default(''),
      address: z.string().trim().optional().default(''),
      cityState: z.string().trim().optional().default(''),
    })
    .optional(),
  alertsConfig: z
    .object({
      validityDays: z.array(z.number().int().positive()).min(1),
      lowMarginPct: z.number().min(0).max(95),
      inactiveCustomerDays: z.number().int().min(7).max(365),
    })
    .optional(),
  paymentMethods: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        name: z.string().trim().min(1),
        type: z.string().trim().min(1),
        enabled: z.boolean(),
        feePct: z.number().min(0).max(50),
        settlementDays: z.number().int().min(0).max(365),
      }),
    )
    .optional(),
  loyaltyConfig: z
    .object({
      pointsPerReal: z.number().min(0).max(100),
      pointValueCents: z.number().int().min(1).max(1000),
      minRedeemPoints: z.number().int().min(1),
      minPurchaseCents: z.number().int().min(0),
      expirationDays: z.number().int().min(30),
      birthdayBonusPoints: z.number().int().min(0),
    })
    .optional(),
});

const uploadLogoSchema = z.object({
  filename: z.string().min(1),
  dataUrl: z.string().startsWith('data:image/'),
});

settingsRouter.post('/upload-logo', requirePermission('settings.manage'), (req, res) => {
  const { dataUrl } = parseBody(uploadLogoSchema, req.body);
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new HttpError(400, 'Formato inválido para logo. Utilize PNG, JPG ou WEBP.');
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) {
    throw new HttpError(400, 'A imagem do logo deve ter no máximo 2 MB.');
  }

  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  const fileName = `logo-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(uploadsDir, fileName), buffer);

  res.json({ url: `/uploads/${fileName}` });
});

settingsRouter.get('/', (_req, res) => {
  res.json(getSettingsPayload());
});

settingsRouter.put('/', requirePermission('settings.manage'), (req, res) => {
  const data = parseBody(settingsUpdateSchema, req.body);
  const now = new Date().toISOString();

  withTransaction((tx) => {
    const upsert = tx.prepare(`
      INSERT INTO system_settings (key, value_json, updated_at, updated_by)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by
    `);

    if (data.branding) {
      upsert.run('branding', JSON.stringify(data.branding), now, req.user!.id);
    }
    if (data.storeProfile) {
      upsert.run('store_profile', JSON.stringify(data.storeProfile), now, req.user!.id);
    }
    if (data.alertsConfig) {
      const sorted = [...new Set(data.alertsConfig.validityDays)].sort((a, b) => b - a);
      upsert.run(
        'alerts_config',
        JSON.stringify({ ...data.alertsConfig, validityDays: sorted }),
        now,
        req.user!.id,
      );
    }
    if (data.paymentMethods) {
      upsert.run('payment_methods', JSON.stringify(data.paymentMethods), now, req.user!.id);
    }
    if (data.loyaltyConfig) {
      upsert.run('loyalty_config', JSON.stringify(data.loyaltyConfig), now, req.user!.id);
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'SETTINGS_UPDATED',
      module: 'CONFIGURACOES',
      entityType: 'system_settings',
      details: { sections: Object.keys(data) },
      ipAddress: getClientIp(req),
    });
  });

  res.json(getSettingsPayload());
});

settingsRouter.post('/demo/clear', requirePermission('settings.manage'), (req, res) => {
  withTransaction((tx) => {
    clearDemoData(tx, { id: req.user!.id, name: req.user!.name });
  });
  res.json(getSettingsPayload());
});

settingsRouter.post('/demo/seed', requirePermission('settings.manage'), (req, res) => {
  withTransaction((tx) => {
    seedDemoDataIfNeeded(tx, true);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'DEMO_DATA_SEEDED',
      module: 'CONFIGURACOES',
      entityType: 'system',
      ipAddress: getClientIp(req),
    });
  });
  res.json(getSettingsPayload());
});

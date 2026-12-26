import { Hono } from 'hono';
import { z } from 'zod';
import { DEFAULT_BRANDING } from '../../shared/constants.js';
import type { BrandingConfig } from '../../shared/types.js';
import type { DbClient } from '../db/client.js';
import { clearDemoData, seedDemoDataIfNeeded } from '../db/seed.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { randomHex } from '../utils/crypto.js';
import { getClientIp, parseBody, readJsonBody } from '../utils/http.js';
import { isSafeImageUrl, validateImageDataUrl } from '../utils/media.js';

export const settingsRouter = new Hono<AppEnv>();

export async function getBrandingConfig(db: DbClient): Promise<BrandingConfig> {
  const row = await db.get<{ value_json: string }>(
    "SELECT value_json FROM system_settings WHERE key = 'branding'",
  );
  if (!row) return { ...DEFAULT_BRANDING };
  return { ...DEFAULT_BRANDING, ...(JSON.parse(row.value_json) as Partial<BrandingConfig>) };
}

// Public read-only endpoint so Login screen & page title load brand identity before authentication
settingsRouter.get('/public-branding', async (c) => {
  return c.json({ branding: await getBrandingConfig(c.get('db')) });
});

export async function getSettingsPayload(db: DbClient) {
  const rows = await db.all<{ key: string; value_json: string }>('SELECT key, value_json FROM system_settings');
  const map = new Map(rows.map((r) => [r.key, JSON.parse(r.value_json)]));

  const demoProducts = ((await db.get<{ c: number }>('SELECT COUNT(*) as c FROM products WHERE is_demo = 1')) ?? { c: 0 }).c;
  const demoSales = ((await db.get<{ c: number }>('SELECT COUNT(*) as c FROM sales WHERE is_demo = 1')) ?? { c: 0 }).c;
  const demoCustomers = ((await db.get<{ c: number }>('SELECT COUNT(*) as c FROM customers WHERE is_demo = 1')) ?? { c: 0 }).c;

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
      logoUrl: z
        .string()
        .trim()
        .max(500)
        .nullable()
        .optional()
        .default(null)
        .refine((v) => isSafeImageUrl(v), 'URL de logo inválida. Utilize um upload local ou HTTPS.'),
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

settingsRouter.post('/upload-logo', requireAuth, requirePermission('settings.manage'), async (c) => {
  const { dataUrl } = parseBody(uploadLogoSchema, await readJsonBody(c));
  const decoded = validateImageDataUrl(dataUrl);

  const fileName = `logo-${Date.now()}-${randomHex(4)}.${decoded.ext}`;
  const db = c.get('db');
  await db.run(
    `INSERT INTO media_assets (filename, content_type, data_base64, size_bytes, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    fileName,
    decoded.contentType,
    decoded.base64Data,
    decoded.sizeBytes,
    new Date().toISOString(),
  );

  return c.json({ url: `/uploads/${fileName}` });
});

settingsRouter.get('/', requireAuth, async (c) => {
  return c.json(await getSettingsPayload(c.get('db')));
});

settingsRouter.put('/', requireAuth, requirePermission('settings.manage'), async (c) => {
  const data = parseBody(settingsUpdateSchema, await readJsonBody(c));
  const now = new Date().toISOString();
  const db = c.get('db');
  const user = c.get('user')!;
  const ip = getClientIp(c);

  await db.transaction(async (tx) => {
    const upsert = async (key: string, val: unknown) => {
      await tx.run(
        `INSERT INTO system_settings (key, value_json, updated_at, updated_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        key,
        JSON.stringify(val),
        now,
        user.id,
      );
    };

    if (data.branding) await upsert('branding', data.branding);
    if (data.storeProfile) await upsert('store_profile', data.storeProfile);
    if (data.alertsConfig) {
      const sorted = [...new Set(data.alertsConfig.validityDays)].sort((a, b) => b - a);
      await upsert('alerts_config', { ...data.alertsConfig, validityDays: sorted });
    }
    if (data.paymentMethods) await upsert('payment_methods', data.paymentMethods);
    if (data.loyaltyConfig) await upsert('loyalty_config', data.loyaltyConfig);

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'SETTINGS_UPDATED',
      module: 'CONFIGURACOES',
      entityType: 'system_settings',
      details: { sections: Object.keys(data) },
      ipAddress: ip,
    });
  });

  return c.json(await getSettingsPayload(db));
});

settingsRouter.post('/demo/clear', requireAuth, requirePermission('settings.manage'), async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  await db.transaction(async (tx) => {
    await clearDemoData(tx, { id: user.id, name: user.name });
  });
  return c.json(await getSettingsPayload(db));
});

settingsRouter.post('/demo/seed', requireAuth, requirePermission('settings.manage'), async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const ip = getClientIp(c);
  await db.transaction(async (tx) => {
    await seedDemoDataIfNeeded(tx, true);
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'DEMO_DATA_SEEDED',
      module: 'CONFIGURACOES',
      entityType: 'system',
      ipAddress: ip,
    });
  });
  return c.json(await getSettingsPayload(db));
});

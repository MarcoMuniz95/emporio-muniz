import { Hono } from 'hono';
import { z } from 'zod';
import { calculateProfitMarginPct, roundQty } from '../../shared/formatters.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import type { AppEnv } from '../types.js';
import { logAudit } from '../utils/audit.js';
import { randomHex } from '../utils/crypto.js';
import { getClientIp, HttpError, parseBody, parseIdParam, readJsonBody } from '../utils/http.js';
import { isSafeImageUrl, validateImageDataUrl } from '../utils/media.js';

export const productsRouter = new Hono<AppEnv>();
productsRouter.use('*', requireAuth);

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da categoria.'),
  description: z.string().trim().optional().nullable(),
  color: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/, 'Cor hexadecimal inválida.').default('#244B36'),
  active: z.boolean().optional().default(true),
});

const productSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome do produto.'),
  internalCode: z.string().trim().min(1, 'Informe o código interno.'),
  barcode: z.string().trim().optional().nullable(),
  description: z.string().trim().optional().nullable(),
  categoryId: z.number().int().positive('Selecione uma categoria.'),
  brand: z.string().trim().optional().nullable(),
  supplierId: z.number().int().positive().optional().nullable(),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .refine((v) => isSafeImageUrl(v), 'URL de imagem inválida. Utilize upload local ou HTTPS.'),
  unit: z.string().trim().min(1, 'Informe a unidade de medida.').max(16),
  costCents: z.number().int().min(0, 'Preço de custo inválido.'),
  salePriceCents: z.number().int().min(0, 'Preço de venda inválido.'),
  stockQty: z.number().min(0, 'Estoque não pode ser negativo.'),
  minStock: z.number().min(0, 'Estoque mínimo inválido.'),
  maxStock: z.number().min(0, 'Estoque máximo inválido.'),
  isPerishable: z.boolean().optional().default(false),
  active: z.boolean().optional().default(true),
});

// ---- CATEGORIES ----
productsRouter.get('/categories', requirePermission('products.view'), async (c) => {
  const db = c.get('db');
  const rows = await db.all<{
    id: number;
    name: string;
    description: string | null;
    color: string;
    active: number;
    productCount: number;
  }>(`
    SELECT
      c.id, c.name, c.description, c.color, c.active,
      COUNT(p.id) as productCount
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    GROUP BY c.id
    ORDER BY c.name ASC
  `);

  return c.json({
    categories: rows.map((row) => ({
      ...row,
      active: row.active === 1,
    })),
  });
});

productsRouter.post('/categories', requirePermission('products.manage'), async (c) => {
  const data = parseBody(categorySchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const dup = await db.get('SELECT id FROM categories WHERE name = ?', data.name);
  if (dup) {
    throw new HttpError(409, 'Já existe uma categoria com este nome.');
  }

  const now = new Date().toISOString();
  const ip = getClientIp(c);
  const id = await db.transaction(async (tx) => {
    const result = await tx.run(
      'INSERT INTO categories (name, description, color, active, created_at) VALUES (?, ?, ?, ?, ?)',
      data.name,
      data.description ?? null,
      data.color,
      data.active ? 1 : 0,
      now,
    );
    const catId = result.lastInsertRowid;
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'CATEGORY_CREATED',
      module: 'PRODUTOS',
      entityType: 'category',
      entityId: catId,
      details: { name: data.name },
      ipAddress: ip,
    });
    return catId;
  });

  return c.json({ id }, 201);
});

productsRouter.put('/categories/:id', requirePermission('products.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const data = parseBody(categorySchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;
  const existing = await db.get('SELECT id FROM categories WHERE id = ?', id);
  if (!existing) throw new HttpError(404, 'Categoria não encontrada.');

  const dup = await db.get('SELECT id FROM categories WHERE name = ? AND id != ?', data.name, id);
  if (dup) throw new HttpError(409, 'Já existe outra categoria com este nome.');

  const ip = getClientIp(c);
  await db.transaction(async (tx) => {
    await tx.run(
      'UPDATE categories SET name = ?, description = ?, color = ?, active = ? WHERE id = ?',
      data.name,
      data.description ?? null,
      data.color,
      data.active ? 1 : 0,
      id,
    );
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'CATEGORY_UPDATED',
      module: 'PRODUTOS',
      entityType: 'category',
      entityId: id,
      details: { name: data.name },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

// ---- IMAGE UPLOAD ----
const uploadImageSchema = z.object({
  filename: z.string().min(1),
  dataUrl: z.string().startsWith('data:image/'),
});

productsRouter.post('/upload-image', requirePermission('products.manage'), async (c) => {
  const { dataUrl } = parseBody(uploadImageSchema, await readJsonBody(c));
  const decoded = validateImageDataUrl(dataUrl);

  const fileName = `prod-${Date.now()}-${randomHex(4)}.${decoded.ext}`;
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

// ---- IMPORT ----
const importRowSchema = z.object({
  name: z.string().trim().min(2),
  internalCode: z.string().trim().min(1),
  barcode: z.string().trim().optional().nullable(),
  categoryName: z.string().trim().optional(),
  brand: z.string().trim().optional().nullable(),
  unit: z.string().trim().default('un'),
  costCents: z.number().int().min(0),
  salePriceCents: z.number().int().min(0),
  stockQty: z.number().min(0).default(0),
  minStock: z.number().min(0).default(0),
  maxStock: z.number().min(0).default(0),
  isPerishable: z.boolean().optional().default(false),
});

productsRouter.post('/import', requirePermission('products.manage'), async (c) => {
  const body = (await readJsonBody(c)) as { items?: unknown };
  const rows = parseBody(z.array(importRowSchema).min(1).max(500), body?.items);
  const db = c.get('db');
  const user = c.get('user')!;
  const now = new Date().toISOString();
  const ip = getClientIp(c);

  const categories = await db.all<{ id: number; name: string }>('SELECT id, name FROM categories');
  const catByName = new Map(categories.map((cat) => [cat.name.toLowerCase(), cat.id]));
  const fallbackCatId = categories[0]?.id;
  if (!fallbackCatId) {
    throw new HttpError(400, 'Cadastre pelo menos uma categoria antes de importar produtos.');
  }

  let created = 0;
  let updated = 0;

  await db.transaction(async (tx) => {
    for (const r of rows) {
      let categoryId = fallbackCatId;
      if (r.categoryName) {
        const hit = catByName.get(r.categoryName.toLowerCase());
        if (hit) {
          categoryId = hit;
        } else {
          const catRes = await tx.run(
            'INSERT INTO categories (name, color, active, created_at) VALUES (?, ?, 1, ?)',
            r.categoryName,
            '#71865A',
            now,
          );
          categoryId = catRes.lastInsertRowid;
          catByName.set(r.categoryName.toLowerCase(), categoryId);
        }
      }

      const margin = calculateProfitMarginPct(r.costCents, r.salePriceCents);
      const existing = await tx.get<{ id: number }>(
        'SELECT id FROM products WHERE internal_code = ?',
        r.internalCode,
      );

      if (existing) {
        await tx.run(
          `UPDATE products SET
            name = ?, barcode = COALESCE(?, barcode), category_id = ?, brand = ?, unit = ?,
            cost_cents = ?, sale_price_cents = ?, profit_margin_pct = ?,
            min_stock = ?, max_stock = ?, is_perishable = ?, updated_at = ?
          WHERE id = ?`,
          r.name,
          r.barcode || null,
          categoryId,
          r.brand ?? null,
          r.unit,
          r.costCents,
          r.salePriceCents,
          margin,
          roundQty(r.minStock),
          roundQty(r.maxStock),
          r.isPerishable ? 1 : 0,
          now,
          existing.id,
        );
        updated++;
      } else {
        const prodRes = await tx.run(
          `INSERT INTO products (
            name, internal_code, barcode, category_id, brand, unit,
            cost_cents, sale_price_cents, profit_margin_pct,
            stock_qty, min_stock, max_stock, is_perishable, active, is_demo, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`,
          r.name,
          r.internalCode,
          r.barcode || null,
          categoryId,
          r.brand ?? null,
          r.unit,
          r.costCents,
          r.salePriceCents,
          margin,
          roundQty(r.stockQty),
          roundQty(r.minStock),
          roundQty(r.maxStock),
          r.isPerishable ? 1 : 0,
          now,
          now,
        );
        const newId = prodRes.lastInsertRowid;
        if (r.stockQty > 0) {
          await tx.run(
            `INSERT INTO stock_movements (
              product_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
              reason, reference_type, reference_id, user_id, is_demo, created_at
            ) VALUES (?, 'ENTRADA', ?, 0, ?, ?, 'Importação em lote de produtos', 'import', ?, ?, 0, ?)`,
            newId,
            roundQty(r.stockQty),
            roundQty(r.stockQty),
            r.costCents,
            newId,
            user.id,
            now,
          );
        }
        created++;
      }
    }

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'PRODUCTS_IMPORTED',
      module: 'PRODUTOS',
      entityType: 'product',
      details: { created, updated, totalRows: rows.length },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true, created, updated });
});

// ---- PRODUCTS ----
productsRouter.get('/', requirePermission('products.view'), async (c) => {
  const db = c.get('db');
  const search = (c.req.query('search') ?? '').trim();
  const categoryId = c.req.query('categoryId') ? Number(c.req.query('categoryId')) : null;
  const supplierId = c.req.query('supplierId') ? Number(c.req.query('supplierId')) : null;
  const status = c.req.query('status') ?? 'ALL';
  const lowProfitOnly = c.req.query('lowProfit') === 'true';
  const lowStockOnly = c.req.query('lowStock') === 'true';

  const alertsRow = await db.get<{ value_json: string }>(
    "SELECT value_json FROM system_settings WHERE key = 'alerts_config'",
  );
  const lowMarginThreshold = alertsRow
    ? (JSON.parse(alertsRow.value_json) as { lowMarginPct: number }).lowMarginPct
    : 20;

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (search) {
    conditions.push('(p.name LIKE ? OR p.internal_code LIKE ? OR p.barcode LIKE ? OR p.brand LIKE ?)');
    const pat = `%${search}%`;
    params.push(pat, pat, pat, pat);
  }
  if (categoryId) {
    conditions.push('p.category_id = ?');
    params.push(categoryId);
  }
  if (supplierId) {
    conditions.push('p.supplier_id = ?');
    params.push(supplierId);
  }
  if (status === 'ACTIVE') {
    conditions.push('p.active = 1');
  } else if (status === 'INACTIVE') {
    conditions.push('p.active = 0');
  }
  if (lowProfitOnly) {
    conditions.push('p.profit_margin_pct < ?');
    params.push(lowMarginThreshold);
  }
  if (lowStockOnly) {
    conditions.push('p.stock_qty <= p.min_stock');
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await db.all<Record<string, unknown>>(
    `SELECT
      p.id, p.name, p.internal_code as internalCode, p.barcode, p.description,
      p.category_id as categoryId, c.name as categoryName, c.color as categoryColor,
      p.brand, p.supplier_id as supplierId, s.name as supplierName,
      p.image_url as imageUrl, p.unit, p.cost_cents as costCents,
      p.sale_price_cents as salePriceCents, p.profit_margin_pct as profitMarginPct,
      p.stock_qty as stockQty, p.min_stock as minStock, p.max_stock as maxStock,
      p.is_perishable as isPerishable, p.active, p.is_demo as isDemo,
      p.created_at as createdAt, p.updated_at as updatedAt
    FROM products p
    JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    ${where}
    ORDER BY p.name ASC`,
    ...params,
  );

  return c.json({
    lowMarginThreshold,
    products: rows.map((r) => ({
      ...r,
      isPerishable: r.isPerishable === 1,
      active: r.active === 1,
      isDemo: r.isDemo === 1,
    })),
  });
});

productsRouter.post('/', requirePermission('products.manage'), async (c) => {
  const data = parseBody(productSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;

  if (data.maxStock > 0 && data.maxStock < data.minStock) {
    throw new HttpError(400, 'O estoque máximo não pode ser menor que o estoque mínimo.');
  }

  const dupCode = await db.get('SELECT id FROM products WHERE internal_code = ?', data.internalCode);
  if (dupCode) throw new HttpError(409, 'Código interno já cadastrado em outro produto.');

  const cleanBarcode = data.barcode?.trim() || null;
  if (cleanBarcode) {
    const dupBar = await db.get('SELECT id FROM products WHERE barcode = ?', cleanBarcode);
    if (dupBar) throw new HttpError(409, 'Código de barras já cadastrado em outro produto.');
  }

  const margin = calculateProfitMarginPct(data.costCents, data.salePriceCents);
  const stockQty = roundQty(data.stockQty);
  const now = new Date().toISOString();
  const ip = getClientIp(c);

  const productId = await db.transaction(async (tx) => {
    const result = await tx.run(
      `INSERT INTO products (
        name, internal_code, barcode, description, category_id, brand, supplier_id,
        image_url, unit, cost_cents, sale_price_cents, profit_margin_pct,
        stock_qty, min_stock, max_stock, is_perishable, active, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      data.name,
      data.internalCode,
      cleanBarcode,
      data.description ?? null,
      data.categoryId,
      data.brand ?? null,
      data.supplierId ?? null,
      data.imageUrl ?? null,
      data.unit,
      data.costCents,
      data.salePriceCents,
      margin,
      stockQty,
      roundQty(data.minStock),
      roundQty(data.maxStock),
      data.isPerishable ? 1 : 0,
      data.active ? 1 : 0,
      now,
      now,
    );
    const id = result.lastInsertRowid;

    if (stockQty > 0) {
      await tx.run(
        `INSERT INTO stock_movements (
          product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
          reason, reference_type, reference_id, user_id, is_demo, created_at
        ) VALUES (?, NULL, 'ENTRADA', ?, 0, ?, ?, 'Saldo inicial no cadastro do produto', 'product', ?, ?, 0, ?)`,
        id,
        stockQty,
        stockQty,
        data.costCents,
        id,
        user.id,
        now,
      );
    }

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'PRODUCT_CREATED',
      module: 'PRODUTOS',
      entityType: 'product',
      entityId: id,
      details: { name: data.name, internalCode: data.internalCode, salePriceCents: data.salePriceCents },
      ipAddress: ip,
    });

    return id;
  });

  return c.json({ id: productId }, 201);
});

productsRouter.put('/:id', requirePermission('products.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const data = parseBody(productSchema, await readJsonBody(c));
  const db = c.get('db');
  const user = c.get('user')!;

  const current = await db.get<{ id: number; stock_qty: number }>('SELECT id, stock_qty FROM products WHERE id = ?', id);
  if (!current) throw new HttpError(404, 'Produto não encontrado.');

  if (data.maxStock > 0 && data.maxStock < data.minStock) {
    throw new HttpError(400, 'O estoque máximo não pode ser menor que o estoque mínimo.');
  }

  const dupCode = await db.get('SELECT id FROM products WHERE internal_code = ? AND id != ?', data.internalCode, id);
  if (dupCode) throw new HttpError(409, 'Código interno já pertence a outro produto.');

  const cleanBarcode = data.barcode?.trim() || null;
  if (cleanBarcode) {
    const dupBar = await db.get('SELECT id FROM products WHERE barcode = ? AND id != ?', cleanBarcode, id);
    if (dupBar) throw new HttpError(409, 'Código de barras já pertence a outro produto.');
  }

  const margin = calculateProfitMarginPct(data.costCents, data.salePriceCents);
  const now = new Date().toISOString();
  const ip = getClientIp(c);

  await db.transaction(async (tx) => {
    const nextStock = roundQty(data.stockQty);
    const delta = roundQty(nextStock - current.stock_qty);

    await tx.run(
      `UPDATE products SET
        name = ?, internal_code = ?, barcode = ?, description = ?, category_id = ?,
        brand = ?, supplier_id = ?, image_url = ?, unit = ?, cost_cents = ?,
        sale_price_cents = ?, profit_margin_pct = ?, stock_qty = ?,
        min_stock = ?, max_stock = ?, is_perishable = ?, active = ?, updated_at = ?
      WHERE id = ?`,
      data.name,
      data.internalCode,
      cleanBarcode,
      data.description ?? null,
      data.categoryId,
      data.brand ?? null,
      data.supplierId ?? null,
      data.imageUrl ?? null,
      data.unit,
      data.costCents,
      data.salePriceCents,
      margin,
      nextStock,
      roundQty(data.minStock),
      roundQty(data.maxStock),
      data.isPerishable ? 1 : 0,
      data.active ? 1 : 0,
      now,
      id,
    );

    if (delta !== 0) {
      await tx.run(
        `INSERT INTO stock_movements (
          product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
          reason, reference_type, reference_id, user_id, is_demo, created_at
        ) VALUES (?, NULL, 'AJUSTE', ?, ?, ?, ?, 'Ajuste via edição cadastral do produto', 'product', ?, ?, 0, ?)`,
        id,
        delta,
        current.stock_qty,
        nextStock,
        data.costCents,
        id,
        user.id,
        now,
      );
    }

    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'PRODUCT_UPDATED',
      module: 'PRODUTOS',
      entityType: 'product',
      entityId: id,
      details: { name: data.name, salePriceCents: data.salePriceCents, active: data.active },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true });
});

productsRouter.delete('/:id', requirePermission('products.manage'), async (c) => {
  const id = parseIdParam(c.req.param('id'));
  const db = c.get('db');
  const user = c.get('user')!;
  const product = await db.get<{ id: number; name: string }>('SELECT id, name FROM products WHERE id = ?', id);
  if (!product) throw new HttpError(404, 'Produto não encontrado.');

  const hasSales = await db.get('SELECT id FROM sale_items WHERE product_id = ? LIMIT 1', id);
  const hasPurchases = await db.get('SELECT id FROM purchase_order_items WHERE product_id = ? LIMIT 1', id);
  const ip = getClientIp(c);

  if (hasSales || hasPurchases) {
    await db.transaction(async (tx) => {
      await tx.run('UPDATE products SET active = 0, updated_at = ? WHERE id = ?', new Date().toISOString(), id);
      await logAudit(tx, {
        userId: user.id,
        userName: user.name,
        action: 'PRODUCT_DEACTIVATED',
        module: 'PRODUTOS',
        entityType: 'product',
        entityId: id,
        details: { reason: 'Possui histórico de vendas ou compras; desativado com segurança.' },
        ipAddress: ip,
      });
    });
    return c.json({
      ok: true,
      deactivatedOnly: true,
      message:
        'Produto possui histórico de vendas/compras e foi desativado para preservar a integridade dos registros.',
    });
  }

  await db.transaction(async (tx) => {
    await tx.run('DELETE FROM stock_movements WHERE product_id = ?', id);
    await tx.run('DELETE FROM product_batches WHERE product_id = ?', id);
    await tx.run('DELETE FROM products WHERE id = ?', id);
    await logAudit(tx, {
      userId: user.id,
      userName: user.name,
      action: 'PRODUCT_DELETED',
      module: 'PRODUTOS',
      entityType: 'product',
      entityId: id,
      details: { name: product.name },
      ipAddress: ip,
    });
  });

  return c.json({ ok: true, deactivatedOnly: false });
});

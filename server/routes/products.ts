import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { calculateProfitMarginPct, roundQty } from '../../shared/formatters.js';
import { getDb, withTransaction } from '../db/connection.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { logAudit } from '../utils/audit.js';
import { getClientIp, HttpError, parseBody, parseIdParam } from '../utils/http.js';

export const productsRouter = Router();
productsRouter.use(requireAuth);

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
  imageUrl: z.string().trim().optional().nullable(),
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
productsRouter.get('/categories', requirePermission('products.view'), (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        c.id, c.name, c.description, c.color, c.active,
        COUNT(p.id) as productCount
      FROM categories c
      LEFT JOIN products p ON p.category_id = c.id
      GROUP BY c.id
      ORDER BY c.name ASC
    `)
    .all() as Array<{
    id: number;
    name: string;
    description: string | null;
    color: string;
    active: number;
    productCount: number;
  }>;

  res.json({
    categories: rows.map((c) => ({
      ...c,
      active: c.active === 1,
    })),
  });
});

productsRouter.post('/categories', requirePermission('products.manage'), (req, res) => {
  const data = parseBody(categorySchema, req.body);
  const db = getDb();
  const dup = db.prepare('SELECT id FROM categories WHERE name = ?').get(data.name);
  if (dup) {
    throw new HttpError(409, 'Já existe uma categoria com este nome.');
  }

  const now = new Date().toISOString();
  const id = withTransaction((tx) => {
    const result = tx
      .prepare('INSERT INTO categories (name, description, color, active, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(data.name, data.description ?? null, data.color, data.active ? 1 : 0, now);
    const catId = Number(result.lastInsertRowid);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'CATEGORY_CREATED',
      module: 'PRODUTOS',
      entityType: 'category',
      entityId: catId,
      details: { name: data.name },
      ipAddress: getClientIp(req),
    });
    return catId;
  });

  res.status(201).json({ id });
});

productsRouter.put('/categories/:id', requirePermission('products.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = parseBody(categorySchema, req.body);
  const db = getDb();
  const existing = db.prepare('SELECT id FROM categories WHERE id = ?').get(id);
  if (!existing) throw new HttpError(404, 'Categoria não encontrada.');

  const dup = db.prepare('SELECT id FROM categories WHERE name = ? AND id != ?').get(data.name, id);
  if (dup) throw new HttpError(409, 'Já existe outra categoria com este nome.');

  withTransaction((tx) => {
    tx.prepare('UPDATE categories SET name = ?, description = ?, color = ?, active = ? WHERE id = ?').run(
      data.name,
      data.description ?? null,
      data.color,
      data.active ? 1 : 0,
      id,
    );
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'CATEGORY_UPDATED',
      module: 'PRODUTOS',
      entityType: 'category',
      entityId: id,
      details: { name: data.name },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

// ---- IMAGE UPLOAD ----
const uploadImageSchema = z.object({
  filename: z.string().min(1),
  dataUrl: z.string().startsWith('data:image/'),
});

productsRouter.post('/upload-image', requirePermission('products.manage'), (req, res) => {
  const { dataUrl } = parseBody(uploadImageSchema, req.body);
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new HttpError(400, 'Formato de imagem inválido. Use PNG, JPG ou WEBP.');
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) {
    throw new HttpError(400, 'A imagem deve ter no máximo 2 MB.');
  }

  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  const fileName = `prod-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(uploadsDir, fileName), buffer);

  res.json({ url: `/uploads/${fileName}` });
});

// ---- PRODUCTS ----
productsRouter.get('/', requirePermission('products.view'), (req, res) => {
  const db = getDb();
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
  const supplierId = req.query.supplierId ? Number(req.query.supplierId) : null;
  const status = typeof req.query.status === 'string' ? req.query.status : 'ALL';
  const lowProfitOnly = req.query.lowProfit === 'true';
  const lowStockOnly = req.query.lowStock === 'true';

  const alertsRow = db
    .prepare("SELECT value_json FROM system_settings WHERE key = 'alerts_config'")
    .get() as { value_json: string } | undefined;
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
  const rows = db
    .prepare(`
      SELECT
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
      ORDER BY p.name ASC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  res.json({
    lowMarginThreshold,
    products: rows.map((r) => ({
      ...r,
      isPerishable: r.isPerishable === 1,
      active: r.active === 1,
      isDemo: r.isDemo === 1,
    })),
  });
});

productsRouter.post('/', requirePermission('products.manage'), (req, res) => {
  const data = parseBody(productSchema, req.body);
  const db = getDb();

  if (data.maxStock > 0 && data.maxStock < data.minStock) {
    throw new HttpError(400, 'O estoque máximo não pode ser menor que o estoque mínimo.');
  }

  const dupCode = db.prepare('SELECT id FROM products WHERE internal_code = ?').get(data.internalCode);
  if (dupCode) throw new HttpError(409, 'Código interno já cadastrado em outro produto.');

  const cleanBarcode = data.barcode?.trim() || null;
  if (cleanBarcode) {
    const dupBar = db.prepare('SELECT id FROM products WHERE barcode = ?').get(cleanBarcode);
    if (dupBar) throw new HttpError(409, 'Código de barras já cadastrado em outro produto.');
  }

  const margin = calculateProfitMarginPct(data.costCents, data.salePriceCents);
  const stockQty = roundQty(data.stockQty);
  const now = new Date().toISOString();

  const productId = withTransaction((tx) => {
    const result = tx
      .prepare(`
        INSERT INTO products (
          name, internal_code, barcode, description, category_id, brand, supplier_id,
          image_url, unit, cost_cents, sale_price_cents, profit_margin_pct,
          stock_qty, min_stock, max_stock, is_perishable, active, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `)
      .run(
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
    const id = Number(result.lastInsertRowid);

    if (stockQty > 0) {
      tx.prepare(`
        INSERT INTO stock_movements (
          product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
          reason, reference_type, reference_id, user_id, is_demo, created_at
        ) VALUES (?, NULL, 'ENTRADA', ?, 0, ?, ?, 'Saldo inicial no cadastro do produto', 'product', ?, ?, 0, ?)
      `).run(id, stockQty, stockQty, data.costCents, id, req.user!.id, now);
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PRODUCT_CREATED',
      module: 'PRODUTOS',
      entityType: 'product',
      entityId: id,
      details: { name: data.name, internalCode: data.internalCode, salePriceCents: data.salePriceCents },
      ipAddress: getClientIp(req),
    });

    return id;
  });

  res.status(201).json({ id: productId });
});

productsRouter.put('/:id', requirePermission('products.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = parseBody(productSchema, req.body);
  const db = getDb();

  const current = db.prepare('SELECT id, stock_qty FROM products WHERE id = ?').get(id) as
    | { id: number; stock_qty: number }
    | undefined;
  if (!current) throw new HttpError(404, 'Produto não encontrado.');

  if (data.maxStock > 0 && data.maxStock < data.minStock) {
    throw new HttpError(400, 'O estoque máximo não pode ser menor que o estoque mínimo.');
  }

  const dupCode = db
    .prepare('SELECT id FROM products WHERE internal_code = ? AND id != ?')
    .get(data.internalCode, id);
  if (dupCode) throw new HttpError(409, 'Código interno já pertence a outro produto.');

  const cleanBarcode = data.barcode?.trim() || null;
  if (cleanBarcode) {
    const dupBar = db.prepare('SELECT id FROM products WHERE barcode = ? AND id != ?').get(cleanBarcode, id);
    if (dupBar) throw new HttpError(409, 'Código de barras já pertence a outro produto.');
  }

  const margin = calculateProfitMarginPct(data.costCents, data.salePriceCents);
  const now = new Date().toISOString();

  withTransaction((tx) => {
    // Keep stock_qty controlled via stock movements; if user directly changed stockQty in edit form, record AJUSTE!
    const nextStock = roundQty(data.stockQty);
    const delta = roundQty(nextStock - current.stock_qty);

    tx.prepare(`
      UPDATE products SET
        name = ?, internal_code = ?, barcode = ?, description = ?, category_id = ?,
        brand = ?, supplier_id = ?, image_url = ?, unit = ?, cost_cents = ?,
        sale_price_cents = ?, profit_margin_pct = ?, stock_qty = ?,
        min_stock = ?, max_stock = ?, is_perishable = ?, active = ?, updated_at = ?
      WHERE id = ?
    `).run(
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
      tx.prepare(`
        INSERT INTO stock_movements (
          product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
          reason, reference_type, reference_id, user_id, is_demo, created_at
        ) VALUES (?, NULL, 'AJUSTE', ?, ?, ?, ?, 'Ajuste via edição cadastral do produto', 'product', ?, ?, 0, ?)
      `).run(id, delta, current.stock_qty, nextStock, data.costCents, id, req.user!.id, now);
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PRODUCT_UPDATED',
      module: 'PRODUTOS',
      entityType: 'product',
      entityId: id,
      details: { name: data.name, salePriceCents: data.salePriceCents, active: data.active },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true });
});

productsRouter.delete('/:id', requirePermission('products.manage'), (req, res) => {
  const id = parseIdParam(req.params.id);
  const db = getDb();
  const product = db.prepare('SELECT id, name FROM products WHERE id = ?').get(id) as
    | { id: number; name: string }
    | undefined;
  if (!product) throw new HttpError(404, 'Produto não encontrado.');

  const hasSales = db.prepare('SELECT id FROM sale_items WHERE product_id = ? LIMIT 1').get(id);
  const hasPurchases = db.prepare('SELECT id FROM purchase_order_items WHERE product_id = ? LIMIT 1').get(id);

  if (hasSales || hasPurchases) {
    // Preserve relational audit history; deactivate instead of corrupting historical sales/orders
    withTransaction((tx) => {
      tx.prepare('UPDATE products SET active = 0, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        id,
      );
      logAudit(tx, {
        userId: req.user!.id,
        userName: req.user!.name,
        action: 'PRODUCT_DEACTIVATED',
        module: 'PRODUTOS',
        entityType: 'product',
        entityId: id,
        details: { reason: 'Possui histórico de vendas ou compras; desativado com segurança.' },
        ipAddress: getClientIp(req),
      });
    });
    res.json({
      ok: true,
      deactivatedOnly: true,
      message:
        'Produto possui histórico de vendas/compras e foi desativado para preservar a integridade dos registros.',
    });
    return;
  }

  withTransaction((tx) => {
    tx.prepare('DELETE FROM stock_movements WHERE product_id = ?').run(id);
    tx.prepare('DELETE FROM product_batches WHERE product_id = ?').run(id);
    tx.prepare('DELETE FROM products WHERE id = ?').run(id);
    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PRODUCT_DELETED',
      module: 'PRODUTOS',
      entityType: 'product',
      entityId: id,
      details: { name: product.name },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true, deactivatedOnly: false });
});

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

productsRouter.post('/import', requirePermission('products.manage'), (req, res) => {
  const rows = parseBody(z.array(importRowSchema).min(1).max(500), req.body?.items);
  const db = getDb();
  const now = new Date().toISOString();

  const categories = db.prepare('SELECT id, name FROM categories').all() as Array<{ id: number; name: string }>;
  const catByName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
  const fallbackCatId = categories[0]?.id;
  if (!fallbackCatId) {
    throw new HttpError(400, 'Cadastre pelo menos uma categoria antes de importar produtos.');
  }

  let created = 0;
  let updated = 0;

  withTransaction((tx) => {
    for (const r of rows) {
      let categoryId = fallbackCatId;
      if (r.categoryName) {
        const hit = catByName.get(r.categoryName.toLowerCase());
        if (hit) {
          categoryId = hit;
        } else {
          const catRes = tx
            .prepare('INSERT INTO categories (name, color, active, created_at) VALUES (?, ?, 1, ?)')
            .run(r.categoryName, '#71865A', now);
          categoryId = Number(catRes.lastInsertRowid);
          catByName.set(r.categoryName.toLowerCase(), categoryId);
        }
      }

      const margin = calculateProfitMarginPct(r.costCents, r.salePriceCents);
      const existing = tx
        .prepare('SELECT id FROM products WHERE internal_code = ?')
        .get(r.internalCode) as { id: number } | undefined;

      if (existing) {
        tx.prepare(`
          UPDATE products SET
            name = ?, barcode = COALESCE(?, barcode), category_id = ?, brand = ?, unit = ?,
            cost_cents = ?, sale_price_cents = ?, profit_margin_pct = ?,
            min_stock = ?, max_stock = ?, is_perishable = ?, updated_at = ?
          WHERE id = ?
        `).run(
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
        const prodRes = tx
          .prepare(`
            INSERT INTO products (
              name, internal_code, barcode, category_id, brand, unit,
              cost_cents, sale_price_cents, profit_margin_pct,
              stock_qty, min_stock, max_stock, is_perishable, active, is_demo, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
          `)
          .run(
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
        const newId = Number(prodRes.lastInsertRowid);
        if (r.stockQty > 0) {
          tx.prepare(`
            INSERT INTO stock_movements (
              product_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
              reason, reference_type, reference_id, user_id, is_demo, created_at
            ) VALUES (?, 'ENTRADA', ?, 0, ?, ?, 'Importação em lote de produtos', 'import', ?, ?, 0, ?)
          `).run(newId, roundQty(r.stockQty), roundQty(r.stockQty), r.costCents, newId, req.user!.id, now);
        }
        created++;
      }
    }

    logAudit(tx, {
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'PRODUCTS_IMPORTED',
      module: 'PRODUTOS',
      entityType: 'product',
      details: { created, updated, totalRows: rows.length },
      ipAddress: getClientIp(req),
    });
  });

  res.json({ ok: true, created, updated });
});

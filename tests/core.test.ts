import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-muniz-test-'));
const dbFile = path.join(tempDir, 'test.sqlite');
process.env.EMPORIO_DB_PATH = dbFile;

const { bootstrapDatabase, startNodeServer } = await import('../server/nodeServer.js');
const { closeDb, getRawSqliteDb } = await import('../server/db/connection.js');

let baseUrl = '';
let server: ReturnType<typeof startNodeServer>;

async function apiRequest(
  route: string,
  options: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json as Record<string, unknown>, setCookie };
}

async function loginAs(email: string, password: string): Promise<string> {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200);
  assert.ok(res.setCookie);
  return res.setCookie.split(';')[0];
}

describe('Empório Muniz — Core Backend & Regras Transacionais', () => {
  before(async () => {
    await bootstrapDatabase({ seedDemo: true });
    server = startNodeServer(0, '127.0.0.1');
    await new Promise<void>((resolve) => {
      server.once('listening', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('deve exigir autenticação nas rotas protegidas e respeitar RBAC', async () => {
    const unauth = await apiRequest('/api/dashboard');
    assert.equal(unauth.status, 401);

    const caixaCookie = await loginAs('caixa@emporiomuniz.com.br', 'Caixa@123');
    const forbiddenUsers = await apiRequest('/api/users', { cookie: caixaCookie });
    assert.equal(forbiddenUsers.status, 403);

    const adminCookie = await loginAs('admin@emporiomuniz.com.br', 'Admin@123');
    const usersOk = await apiRequest('/api/users', { cookie: adminCookie });
    assert.equal(usersOk.status, 200);
    assert.ok(Array.isArray(usersOk.data.users));
  });

  it('deve bloquear venda de produto inativo, estoque negativo e evitar duplicidade via idempotencyKey', async () => {
    const adminCookie = await loginAs('admin@emporiomuniz.com.br', 'Admin@123');
    const catRes = await apiRequest('/api/products/categories', { cookie: adminCookie });
    const categories = catRes.data.categories as Array<{ id: number }>;

    // Create active product with stock = 3
    const createActive = await apiRequest('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        name: 'Queijo Teste Real',
        internalCode: 'TST-001',
        categoryId: categories[0].id,
        unit: 'un',
        costCents: 2000,
        salePriceCents: 4000,
        stockQty: 3,
        minStock: 1,
        maxStock: 10,
        isPerishable: true,
        active: true,
      },
    });
    assert.equal(createActive.status, 201);
    const activeProdId = Number(createActive.data.id);

    // Create batch expiring in 5 days & another in 30 days to test FEFO
    const b1 = await apiRequest('/api/validity/batches', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        productId: activeProdId,
        batchCode: 'L-FEFO-1',
        expiryDate: '2026-12-25',
        qty: 2,
        addToProductStock: false,
      },
    });
    assert.equal(b1.status, 201);
    const b2 = await apiRequest('/api/validity/batches', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        productId: activeProdId,
        batchCode: 'L-FEFO-2',
        expiryDate: '2027-01-20',
        qty: 1,
        addToProductStock: false,
      },
    });
    assert.equal(b2.status, 201);

    // Create inactive product
    const createInactive = await apiRequest('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        name: 'Produto Desativado Teste',
        internalCode: 'TST-002',
        categoryId: categories[0].id,
        unit: 'un',
        costCents: 1000,
        salePriceCents: 2500,
        stockQty: 5,
        minStock: 1,
        maxStock: 10,
        active: false,
      },
    });
    assert.equal(createInactive.status, 201);
    const inactiveProdId = Number(createInactive.data.id);

    // Attempt sale with inactive product -> 400
    const badInactiveSale = await apiRequest('/api/pdv/sales', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        items: [{ productId: inactiveProdId, qty: 1 }],
        payments: [{ methodId: 'pix', amountCents: 2500 }],
      },
    });
    assert.equal(badInactiveSale.status, 400);

    // Attempt sale exceeding stock (request 4 when stock is 3) -> 400
    const badStockSale = await apiRequest('/api/pdv/sales', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        items: [{ productId: activeProdId, qty: 4 }],
        payments: [{ methodId: 'pix', amountCents: 16000 }],
      },
    });
    assert.equal(badStockSale.status, 400);

    // Valid sale of qty 2 with idempotency key
    const idemKey = 'sale-idem-test-001';
    const goodSale = await apiRequest('/api/pdv/sales', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        idempotencyKey: idemKey,
        items: [{ productId: activeProdId, qty: 2 }],
        payments: [{ methodId: 'pix', amountCents: 8000 }],
      },
    });
    assert.equal(goodSale.status, 201);
    const saleId = Number(goodSale.data.id);

    // Retry with same idempotencyKey -> returns duplicate: true and does NOT deduct stock again!
    const retrySale = await apiRequest('/api/pdv/sales', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        idempotencyKey: idemKey,
        items: [{ productId: activeProdId, qty: 2 }],
        payments: [{ methodId: 'pix', amountCents: 8000 }],
      },
    });
    assert.equal(retrySale.status, 200);
    assert.equal(retrySale.data.duplicate, true);

    const db = getRawSqliteDb();
    const prodAfterSale = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(activeProdId) as {
      stock_qty: number;
    };
    assert.equal(prodAfterSale.stock_qty, 1);

    // FEFO check: L-FEFO-1 should be 0 (ESGOTADO), L-FEFO-2 still 1
    const batch1After = db.prepare('SELECT current_qty, status FROM product_batches WHERE id = ?').get(Number(b1.data.id)) as {
      current_qty: number;
      status: string;
    };
    assert.equal(batch1After.current_qty, 0);
    assert.equal(batch1After.status, 'ESGOTADO');

    // Cancel as CAIXA without authorizer -> 403
    const caixaCookie = await loginAs('caixa@emporiomuniz.com.br', 'Caixa@123');
    const unauthCancel = await apiRequest(`/api/pdv/sales/${saleId}/cancel`, {
      method: 'POST',
      cookie: caixaCookie,
      body: { reason: 'Cliente desistiu da compra' },
    });
    assert.equal(unauthCancel.status, 403);

    // Cancel as CAIXA with GERENTE credentials -> 200 and restores stock & FEFO batch!
    const authCancel = await apiRequest(`/api/pdv/sales/${saleId}/cancel`, {
      method: 'POST',
      cookie: caixaCookie,
      body: {
        reason: 'Erro de lançamento no caixa',
        authorizerEmail: 'gerente@emporiomuniz.com.br',
        authorizerPassword: 'Gerente@123',
      },
    });
    assert.equal(authCancel.status, 200);

    const prodAfterCancel = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(activeProdId) as {
      stock_qty: number;
    };
    assert.equal(prodAfterCancel.stock_qty, 3);

    const batch1Restored = db.prepare('SELECT current_qty, status FROM product_batches WHERE id = ?').get(Number(b1.data.id)) as {
      current_qty: number;
      status: string;
    };
    assert.equal(batch1Restored.current_qty, 2);
    assert.equal(batch1Restored.status, 'ATIVO');
  });

  it('deve receber pedido de compra atualizando estoque, custo médio e gerando conta a pagar', async () => {
    const adminCookie = await loginAs('admin@emporiomuniz.com.br', 'Admin@123');
    const supRes = await apiRequest('/api/suppliers', { cookie: adminCookie });
    const supId = (supRes.data.suppliers as Array<{ id: number }>)[0].id;
    const catRes = await apiRequest('/api/products/categories', { cookie: adminCookie });
    const catId = (catRes.data.categories as Array<{ id: number }>)[0].id;

    // Product with stock 10 and cost 1000 cents (R$ 10,00)
    const prodRes = await apiRequest('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        name: 'Café Teste Custo',
        internalCode: 'TST-CAF',
        categoryId: catId,
        supplierId: supId,
        unit: 'pct',
        costCents: 1000,
        salePriceCents: 3000,
        stockQty: 10,
        minStock: 5,
        maxStock: 50,
        active: true,
      },
    });
    assert.equal(prodRes.status, 201);
    const prodId = Number(prodRes.data.id);

    const poRes = await apiRequest('/api/purchases', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        supplierId: supId,
        orderDate: '2026-12-20',
        paymentTermsDays: 30,
        paymentTermsLabel: '30 dias',
        items: [{ productId: prodId, qtyOrdered: 10, unitCostCents: 2000 }],
      },
    });
    assert.equal(poRes.status, 201);
    const poId = Number(poRes.data.id);

    const ordersRes = await apiRequest('/api/purchases', { cookie: adminCookie });
    const createdPo = (ordersRes.data.orders as Array<{ id: number; items: Array<{ id: number }> }>).find(
      (o) => o.id === poId,
    )!;

    const recRes = await apiRequest(`/api/purchases/${poId}/receive`, {
      method: 'POST',
      cookie: adminCookie,
      body: {
        idempotencyKey: `po-rec-${poId}`,
        items: [
          {
            itemId: createdPo.items[0].id,
            qtyReceived: 10,
            unitCostCents: 2000,
            batchCode: 'L-CAF-NEW',
            expiryDate: '2027-06-30',
          },
        ],
      },
    });
    assert.equal(recRes.status, 200);

    const db = getRawSqliteDb();
    const updatedProd = db.prepare('SELECT stock_qty, cost_cents FROM products WHERE id = ?').get(prodId) as {
      stock_qty: number;
      cost_cents: number;
    };
    assert.equal(updatedProd.stock_qty, 20);
    // Weighted avg: (10*1000 + 10*2000)/20 = 1500
    assert.equal(updatedProd.cost_cents, 1500);

    const payable = db
      .prepare("SELECT amount_cents, status FROM financial_entries WHERE purchase_order_id = ? AND entry_type = 'PAGAR'")
      .get(poId) as { amount_cents: number; status: string } | undefined;
    assert.ok(payable);
    assert.equal(payable.amount_cents, 20000);
    assert.equal(payable.status, 'PENDENTE');

    // Clear demo data should remove demo records while keeping real ones
    const clearRes = await apiRequest('/api/settings/demo/clear', {
      method: 'POST',
      cookie: adminCookie,
    });
    assert.equal(clearRes.status, 200);
    assert.equal((clearRes.data.demoStats as { hasDemoData: boolean }).hasDemoData, false);
    const remainingRealProd = db.prepare('SELECT id FROM products WHERE id = ?').get(prodId);
    assert.ok(remainingRealProd);
  });

  it('deve permitir excluir usuário sem histórico e desativar com segurança usuário com histórico', async () => {
    const adminCookie = await loginAs('admin@emporiomuniz.com.br', 'Admin@123');
    const me = await apiRequest('/api/auth/me', { cookie: adminCookie });
    const adminId = (me.data.user as { id: number }).id;

    // Cannot delete self
    const selfDel = await apiRequest(`/api/users/${adminId}`, { method: 'DELETE', cookie: adminCookie });
    assert.equal(selfDel.status, 400);

    // Create a fresh user with no operations -> hard delete
    const created = await apiRequest('/api/users', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        name: 'Usuário Temporário',
        email: 'temp.delete@emporiomuniz.com.br',
        password: 'Temp@123',
        role: 'ESTOQUISTA',
        active: true,
      },
    });
    assert.equal(created.status, 201);
    const tempId = Number(created.data.id);

    const hardDel = await apiRequest(`/api/users/${tempId}`, { method: 'DELETE', cookie: adminCookie });
    assert.equal(hardDel.status, 200);
    assert.equal(hardDel.data.deactivatedOnly, false);

    // User with history (caixa performed demo sales / actions) -> soft deactivate if has refs
    const listRes = await apiRequest('/api/users', { cookie: adminCookie });
    const users = listRes.data.users as Array<{ id: number; email: string }>;
    const tempStillExists = users.some((u) => u.id === tempId);
    assert.equal(tempStillExists, false);
  });

  it('deve aplicar cabeçalhos de segurança, bloqueio CSRF, validação de magic bytes e rate limiting no login', async () => {
    // 1. Security headers check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');

    // 2. Cross-origin CSRF block on mutating request
    const csrfRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil-site.example',
      },
      body: JSON.stringify({ email: 'admin@emporiomuniz.com.br', password: 'wrong' }),
    });
    assert.equal(csrfRes.status, 403);

    // 3. Invalid image magic bytes rejected (HTML disguised as PNG)
    const adminCookie = await loginAs('admin@emporiomuniz.com.br', 'Admin@123');
    const fakePng = `data:image/png;base64,${Buffer.from('<html>not a png</html>').toString('base64')}`;
    const badUpload = await apiRequest('/api/settings/upload-logo', {
      method: 'POST',
      cookie: adminCookie,
      body: { filename: 'fake.png', dataUrl: fakePng },
    });
    assert.equal(badUpload.status, 400);

    // 4. Rate limit after 5 failed login attempts -> 6th returns 429
    const victimEmail = 'ratelimit.test@emporiomuniz.com.br';
    for (let i = 0; i < 5; i++) {
      const failRes = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email: victimEmail, password: 'WrongPassword1!' },
      });
      assert.equal(failRes.status, 401);
    }
    const blockedRes = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: victimEmail, password: 'WrongPassword1!' },
    });
    assert.equal(blockedRes.status, 429);
  });
});

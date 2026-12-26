import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-muniz-mod-'));
const dbFile = path.join(tempDir, 'modules.sqlite');
process.env.EMPORIO_DB_PATH = dbFile;

const { bootstrapDatabase, startNodeServer } = await import('../server/nodeServer.js');
const { closeDb, getRawSqliteDb } = await import('../server/db/connection.js');
const { todayISODateSP, addDaysISODate } = await import('../shared/formatters.js');

let baseUrl = '';
let server: ReturnType<typeof startNodeServer>;

async function api(route: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.cookie) headers.Cookie = opts.cookie;
  const res = await fetch(`${baseUrl}${route}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as Record<string, unknown>;
    return { status: res.status, data, setCookie, headers: res.headers };
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, data: {} as Record<string, unknown>, buffer: buf, setCookie, headers: res.headers };
}

async function loginAdmin(): Promise<string> {
  const res = await api('/api/auth/login', {
    method: 'POST',
    body: { email: 'admin@emporiomuniz.com.br', password: 'Admin@123' },
  });
  assert.equal(res.status, 200);
  return res.setCookie!.split(';')[0];
}

describe('Empório Muniz — Módulos Integrados (CRM, Fidelidade, Validade, Caixa, Financeiro, Relatórios)', () => {
  let adminCookie = '';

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
    adminCookie = await loginAdmin();
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('deve gerenciar CRM, pontuação de fidelidade no PDV, cupom, exportação e anonimização LGPD', async () => {
    const today = todayISODateSP();

    // Reject invalid CPF
    const badCust = await api('/api/customers', {
      method: 'POST',
      cookie: adminCookie,
      body: { name: 'Cliente CPF Inválido', cpf: '11111111111', lgpdConsent: true },
    });
    assert.equal(badCust.status, 400);

    // Generate a guaranteed unique valid CPF
    const makeValidCpf = (base9: string): string => {
      const nums = base9.split('').map(Number);
      let s1 = 0;
      for (let i = 0; i < 9; i++) s1 += nums[i] * (10 - i);
      const d1 = 11 - (s1 % 11) >= 10 ? 0 : 11 - (s1 % 11);
      nums.push(d1);
      let s2 = 0;
      for (let i = 0; i < 10; i++) s2 += nums[i] * (11 - i);
      const d2 = 11 - (s2 % 11) >= 10 ? 0 : 11 - (s2 % 11);
      nums.push(d2);
      return nums.join('');
    };

    // Create valid customer with birthday in current month
    const custRes = await api('/api/customers', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        name: 'Juliana Campos Real',
        cpf: makeValidCpf('741852963'),
        phone: '(11) 99988-7766',
        birthDate: `1990-${today.slice(5, 7)}-10`,
        lgpdConsent: true,
      },
    });
    assert.equal(custRes.status, 201);
    const custId = Number(custRes.data.id);

    // Create coupon
    const cpRes = await api('/api/loyalty/coupons', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        code: 'TESTE20',
        description: 'Desconto 20%',
        discountType: 'PERCENTUAL',
        discountValue: 2000,
        minPurchaseCents: 1000,
        validFrom: addDaysISODate(today, -1),
        validUntil: addDaysISODate(today, 10),
        maxUses: 5,
        targetSegment: 'TODOS',
        active: true,
      },
    });
    assert.equal(cpRes.status, 201);

    // Pick an active product with stock
    const prodRes = await api('/api/products?status=ACTIVE', { cookie: adminCookie });
    const prod = (prodRes.data.products as Array<{ id: number; salePriceCents: number; stockQty: number }>).find(
      (p) => p.stockQty >= 5,
    )!;

    // Open cash register
    const openReg = await api('/api/pdv/register/open', {
      method: 'POST',
      cookie: adminCookie,
      body: { openingBalanceCents: 10000 },
    });
    assert.equal(openReg.status, 201);

    // Checkout in Dinheiro with coupon
    const gross = prod.salePriceCents * 2;
    const expectedAfterCoupon = gross - Math.round((gross * 2000) / 10000);
    const saleRes = await api('/api/pdv/sales', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        idempotencyKey: 'mod-sale-1',
        customerId: custId,
        items: [{ productId: prod.id, qty: 2 }],
        couponCode: 'TESTE20',
        payments: [{ methodId: 'dinheiro', amountCents: expectedAfterCoupon, receivedCents: expectedAfterCoupon + 1000 }],
      },
    });
    assert.equal(saleRes.status, 201);

    // Verify customer points earned & detail endpoint
    const detail = await api(`/api/customers/${custId}`, { cookie: adminCookie });
    assert.equal(detail.status, 200);
    const custData = detail.data.customer as { loyaltyPoints: number; purchaseCount: number };
    assert.equal(custData.purchaseCount, 1);
    assert.ok(custData.loyaltyPoints > 0);

    // Close register and check expected cash = opening (10000) + sale cash (expectedAfterCoupon)
    const closeReg = await api('/api/pdv/register/close', {
      method: 'POST',
      cookie: adminCookie,
      body: { countedCashCents: 10000 + expectedAfterCoupon },
    });
    assert.equal(closeReg.status, 200);
    assert.equal(closeReg.data.differenceCents, 0);

    // LGPD export & anonymize
    const lgpdExp = await api(`/api/customers/${custId}/lgpd-export`, { cookie: adminCookie });
    assert.equal(lgpdExp.status, 200);
    assert.ok(lgpdExp.data.customer);

    const anon = await api(`/api/customers/${custId}/lgpd-anonymize`, {
      method: 'POST',
      cookie: adminCookie,
    });
    assert.equal(anon.status, 200);

    const db = getRawSqliteDb();
    const anonRow = db.prepare('SELECT name, cpf, anonymized FROM customers WHERE id = ?').get(custId) as {
      name: string;
      cpf: string | null;
      anonymized: number;
    };
    assert.equal(anonRow.anonymized, 1);
    assert.equal(anonRow.cpf, null);
    assert.match(anonRow.name, /Anonimizado/);
  });

  it('deve validar controle de estoque, inventário, descarte de validade e módulo financeiro', async () => {
    const today = todayISODateSP();
    const catRes = await api('/api/products/categories', { cookie: adminCookie });
    const catId = (catRes.data.categories as Array<{ id: number }>)[0].id;

    // Create product with stock 5
    const pRes = await api('/api/products', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        name: 'Queijo Validade Teste',
        internalCode: 'VAL-001',
        categoryId: catId,
        unit: 'un',
        costCents: 2500,
        salePriceCents: 5000,
        stockQty: 5,
        minStock: 2,
        maxStock: 10,
        isPerishable: true,
        active: true,
      },
    });
    const prodId = Number(pRes.data.id);

    // Negative stock rejection on manual SAIDA of 6
    const badExit = await api('/api/stock/movements', {
      method: 'POST',
      cookie: adminCookie,
      body: { productId: prodId, type: 'SAIDA', qty: 6, reason: 'Teste bloqueio negativo' },
    });
    assert.equal(badExit.status, 400);

    // Create expired batch linked to existing stock (addToProductStock: false) and discard 2 units
    const batchRes = await api('/api/validity/batches', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        productId: prodId,
        batchCode: 'L-VENC-01',
        expiryDate: addDaysISODate(today, -1),
        qty: 2,
        addToProductStock: false,
      },
    });
    assert.equal(batchRes.status, 201);
    const batchId = Number(batchRes.data.id);

    const discardRes = await api(`/api/validity/batches/${batchId}/discard`, {
      method: 'POST',
      cookie: adminCookie,
      body: { qty: 2, reason: 'Vencido na câmara fria', recordFinancialLoss: true },
    });
    assert.equal(discardRes.status, 200);

    const db = getRawSqliteDb();
    const afterDiscard = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(prodId) as {
      stock_qty: number;
    };
    assert.equal(afterDiscard.stock_qty, 3);

    // Financial summary separation check
    const finSum = await api(`/api/financial/summary?startDate=${addDaysISODate(today, -30)}&endDate=${today}`, {
      cookie: adminCookie,
    });
    assert.equal(finSum.status, 200);
    const ind = finSum.data.indicators as Record<string, number>;
    assert.ok('faturamentoCents' in ind);
    assert.ok('lucroBrutoEstimadoCents' in ind);
    assert.ok('fluxoCaixaSaldoCents' in ind);
  });

  it('deve gerar todos os 11 relatórios gerenciais, exportar Excel (.xlsx) válido e registrar auditoria', async () => {
    const reportTypes = [
      'vendas_periodo',
      'mais_vendidos',
      'menos_vendidos',
      'mais_lucrativos',
      'baixa_margem',
      'estoque_atual',
      'proximos_vencimento',
      'perdas_avarias',
      'compras_fornecedor',
      'desempenho_clientes',
      'fluxo_caixa',
    ];

    for (const type of reportTypes) {
      const r = await api(`/api/reports/${type}`, { cookie: adminCookie });
      assert.equal(r.status, 200, `Falha no relatório ${type}`);
      assert.ok(Array.isArray(r.data.columns));
      assert.ok(Array.isArray(r.data.rows));
    }

    const xlsx = await api('/api/reports/vendas_periodo/excel', { cookie: adminCookie });
    assert.equal(xlsx.status, 200);
    assert.ok(
      xlsx.headers.get('content-type')?.includes('spreadsheetml.sheet'),
      'Content-Type deve ser .xlsx',
    );
    assert.ok(xlsx.buffer && xlsx.buffer.length > 500);
    // .xlsx is a ZIP archive starting with 'PK'
    assert.equal(xlsx.buffer!.subarray(0, 2).toString('utf8'), 'PK');

    const audit = await api('/api/users/audit/logs', { cookie: adminCookie });
    assert.equal(audit.status, 200);
    assert.ok((audit.data.logs as unknown[]).length > 0);
  });

  it('deve permitir customização white-label (logo, nome, cores) exposta publicamente e aplicada no Excel', async () => {
    // Public branding works without authentication
    const pubBefore = await api('/api/settings/public-branding');
    assert.equal(pubBefore.status, 200);
    const beforeBrand = pubBefore.data.branding as { appName: string; primaryColor: string };
    assert.equal(beforeBrand.appName, 'Empório Muniz');

    // Update branding as admin
    const upd = await api('/api/settings', {
      method: 'PUT',
      cookie: adminCookie,
      body: {
        branding: {
          appName: 'Casa do Sabor',
          tagline: 'Mercado Artesanal',
          loginDescription: 'Gestão completa para empórios e mercados.',
          logoUrl: null,
          primaryColor: '#5C1D2E',
          secondaryColor: '#9C6B4E',
          backgroundColor: '#FAF5F0',
          surfaceColor: '#FFFFFF',
          mutedColor: '#F3ECE6',
          textColor: '#2D2426',
        },
      },
    });
    assert.equal(upd.status, 200);

    // Public endpoint reflects updated white-label brand
    const pubAfter = await api('/api/settings/public-branding');
    assert.equal(pubAfter.status, 200);
    const afterBrand = pubAfter.data.branding as { appName: string; primaryColor: string };
    assert.equal(afterBrand.appName, 'Casa do Sabor');
    assert.equal(afterBrand.primaryColor, '#5C1D2E');

    // Excel export uses custom brand slug in filename
    const xlsx = await api('/api/reports/vendas_periodo/excel', { cookie: adminCookie });
    assert.equal(xlsx.status, 200);
    assert.match(xlsx.headers.get('content-disposition') || '', /casa-do-sabor-vendas_periodo/);
  });
});

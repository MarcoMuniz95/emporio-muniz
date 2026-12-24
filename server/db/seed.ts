import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_BRANDING,
  DEFAULT_PAYMENT_METHODS,
  DEFAULT_ROLE_PERMISSIONS,
  USER_ROLES,
  type UserRole,
} from '../../shared/constants.js';
import {
  addDaysISODate,
  calculateProfitMarginPct,
  todayISODateSP,
} from '../../shared/formatters.js';
import { hashPassword } from '../utils/crypto.js';
import { logAudit } from '../utils/audit.js';

export function ensureSystemDefaults(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // 1. Role permissions
  const insertPerm = db.prepare(`
    INSERT OR IGNORE INTO role_permissions (role, permission_key, allowed)
    VALUES (?, ?, ?)
  `);
  for (const role of USER_ROLES) {
    const allowedSet = new Set(DEFAULT_ROLE_PERMISSIONS[role]);
    for (const perm of DEFAULT_ROLE_PERMISSIONS.ADMIN) {
      insertPerm.run(role, perm, allowedSet.has(perm) ? 1 : 0);
    }
  }

  // 2. Default system settings
  const insertSetting = db.prepare(`
    INSERT OR IGNORE INTO system_settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
  `);
  insertSetting.run('branding', JSON.stringify(DEFAULT_BRANDING), now);
  insertSetting.run(
    'store_profile',
    JSON.stringify({
      name: 'Empório Muniz',
      tradeName: 'Empório Muniz — Sabores & Seleção Artesanal',
      cnpj: '12.345.678/0001-90',
      phone: '(11) 3456-7890',
      email: 'contato@emporiomuniz.com.br',
      address: 'Rua das Oliveiras, 420 — Jardins',
      cityState: 'São Paulo - SP',
    }),
    now,
  );
  insertSetting.run(
    'alerts_config',
    JSON.stringify({
      validityDays: [30, 15, 7, 3],
      lowMarginPct: 20,
      inactiveCustomerDays: 60,
    }),
    now,
  );
  insertSetting.run('payment_methods', JSON.stringify(DEFAULT_PAYMENT_METHODS), now);
  insertSetting.run(
    'loyalty_config',
    JSON.stringify({
      pointsPerReal: 1,
      pointValueCents: 5,
      minRedeemPoints: 100,
      minPurchaseCents: 2000,
      expirationDays: 365,
      birthdayBonusPoints: 150,
    }),
    now,
  );

  // 3. Default categories
  const defaultCategories = [
    { name: 'Queijos & Laticínios', description: 'Queijos artesanais, manteigas e iogurtes', color: '#D99B26' },
    { name: 'Azeites & Condimentos', description: 'Azeites extravirgens, vinagres e especiarias', color: '#71865A' },
    { name: 'Vinhos & Bebidas', description: 'Vinhos selecionados, cervejas artesanais e sucos', color: '#6E2E3A' },
    { name: 'Cafés & Chás', description: 'Grãos especiais, torras artesanais e infusões', color: '#5E402B' },
    { name: 'Charcutaria & Frios', description: 'Presuntos, salames e embutidos nobres', color: '#9E3E33' },
    { name: 'Doces & Geleias', description: 'Geleias artesanais, méis, chocolates e biscoitos', color: '#B86A38' },
    { name: 'Massas & Grãos', description: 'Massas importadas, arrozes especiais e castanhas', color: '#244B36' },
  ];
  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO categories (name, description, color, active, created_at)
    VALUES (?, ?, ?, 1, ?)
  `);
  for (const cat of defaultCategories) {
    insertCat.run(cat.name, cat.description, cat.color, now);
  }

  // 4. Default financial categories
  const defaultFinCats: Array<{ name: string; type: 'RECEITA' | 'DESPESA'; color: string }> = [
    { name: 'Vendas PDV', type: 'RECEITA', color: '#244B36' },
    { name: 'Receitas Diversas', type: 'RECEITA', color: '#71865A' },
    { name: 'Compra de Mercadorias', type: 'DESPESA', color: '#9E3E33' },
    { name: 'Perdas e Descartes', type: 'DESPESA', color: '#B86A38' },
    { name: 'Aluguel e Condomínio', type: 'DESPESA', color: '#5E402B' },
    { name: 'Energia, Água e Internet', type: 'DESPESA', color: '#4B6478' },
    { name: 'Folha e Encargos', type: 'DESPESA', color: '#6E2E3A' },
    { name: 'Impostos e Taxas', type: 'DESPESA', color: '#303630' },
    { name: 'Embalagens e Insumos', type: 'DESPESA', color: '#71865A' },
  ];
  const insertFinCat = db.prepare(`
    INSERT OR IGNORE INTO financial_categories (name, type, color, active)
    VALUES (?, ?, ?, 1)
  `);
  for (const fc of defaultFinCats) {
    insertFinCat.run(fc.name, fc.type, fc.color);
  }

  // 5. Bootstrap users if none exist
  const userCountRow = db.prepare('SELECT COUNT(*) as total FROM users').get() as { total: number };
  if (userCountRow.total === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, active, must_change_password, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, 0, ?, ?)
    `);
    const bootstrapUsers: Array<{ name: string; email: string; pass: string; role: UserRole }> = [
      { name: 'Marcos Muniz (Admin)', email: 'admin@emporiomuniz.com.br', pass: 'Admin@123', role: 'ADMIN' },
      { name: 'Helena Vasconcelos', email: 'gerente@emporiomuniz.com.br', pass: 'Gerente@123', role: 'GERENTE' },
      { name: 'Lucas Ferreira', email: 'caixa@emporiomuniz.com.br', pass: 'Caixa@123', role: 'CAIXA' },
      { name: 'Rafael Oliveira', email: 'estoque@emporiomuniz.com.br', pass: 'Estoque@123', role: 'ESTOQUISTA' },
    ];
    for (const u of bootstrapUsers) {
      insertUser.run(u.name, u.email, hashPassword(u.pass), u.role, now, now);
    }
  }
}

export function clearDemoData(db: DatabaseSync, actor?: { id: number; name: string }): void {
  db.prepare('DELETE FROM financial_entries WHERE is_demo = 1').run();
  db.prepare('DELETE FROM loyalty_transactions WHERE is_demo = 1').run();
  db.prepare('DELETE FROM stock_movements WHERE is_demo = 1').run();
  db.prepare('DELETE FROM sales WHERE is_demo = 1').run();
  db.prepare('DELETE FROM cash_registers WHERE is_demo = 1').run();
  db.prepare('DELETE FROM purchase_orders WHERE is_demo = 1').run();
  db.prepare('DELETE FROM product_batches WHERE is_demo = 1').run();
  db.prepare('DELETE FROM promotions WHERE is_demo = 1').run();
  db.prepare('DELETE FROM coupons WHERE is_demo = 1').run();

  // Safely unlink optional references from real records before cleaning demo master records
  db.prepare(`
    UPDATE products SET supplier_id = NULL
    WHERE is_demo = 0 AND supplier_id IN (SELECT id FROM suppliers WHERE is_demo = 1)
  `).run();
  db.prepare(`
    UPDATE product_batches SET supplier_id = NULL
    WHERE is_demo = 0 AND supplier_id IN (SELECT id FROM suppliers WHERE is_demo = 1)
  `).run();
  db.prepare(`
    UPDATE financial_entries SET supplier_id = NULL
    WHERE is_demo = 0 AND supplier_id IN (SELECT id FROM suppliers WHERE is_demo = 1)
  `).run();

  // Delete demo products not tied to real sales/purchases/movements
  db.prepare(`
    DELETE FROM products
    WHERE is_demo = 1
      AND id NOT IN (SELECT product_id FROM sale_items)
      AND id NOT IN (SELECT product_id FROM purchase_order_items)
      AND id NOT IN (SELECT product_id FROM stock_movements)
      AND id NOT IN (SELECT product_id FROM inventory_count_items)
  `).run();

  db.prepare(`
    DELETE FROM customers
    WHERE is_demo = 1
      AND id NOT IN (SELECT customer_id FROM sales WHERE customer_id IS NOT NULL)
      AND id NOT IN (SELECT customer_id FROM financial_entries WHERE customer_id IS NOT NULL)
  `).run();

  db.prepare(`
    DELETE FROM suppliers
    WHERE is_demo = 1
      AND id NOT IN (SELECT supplier_id FROM purchase_orders)
      AND id NOT IN (SELECT supplier_id FROM products WHERE supplier_id IS NOT NULL)
  `).run();

  // Any remaining demo master records referenced by real operations become regular records
  db.prepare('UPDATE products SET is_demo = 0 WHERE is_demo = 1').run();
  db.prepare('UPDATE customers SET is_demo = 0 WHERE is_demo = 1').run();
  db.prepare('UPDATE suppliers SET is_demo = 0 WHERE is_demo = 1').run();

  db.prepare(`
    INSERT INTO system_settings (key, value_json, updated_at, updated_by)
    VALUES ('demo_initialized', '"cleared"', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = '"cleared"', updated_at = excluded.updated_at, updated_by = excluded.updated_by
  `).run(new Date().toISOString(), actor?.id ?? null);

  if (actor) {
    logAudit(db, {
      userId: actor.id,
      userName: actor.name,
      action: 'DEMO_DATA_CLEARED',
      module: 'CONFIGURACOES',
      entityType: 'system',
      details: { message: 'Dados de demonstração removidos para operação real.' },
    });
  }
}

export function seedDemoDataIfNeeded(db: DatabaseSync, force = false): boolean {
  const flag = db
    .prepare("SELECT value_json FROM system_settings WHERE key = 'demo_initialized'")
    .get() as { value_json: string } | undefined;

  if (!force && flag) {
    return false;
  }

  const existingProdCount = (db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }).c;
  if (!force && existingProdCount > 0) {
    return false;
  }

  if (force) {
    clearDemoData(db);
  }

  const now = new Date().toISOString();
  const today = todayISODateSP();
  const currentMonth = today.slice(5, 7);

  const adminUser = db.prepare("SELECT id, name FROM users WHERE role = 'ADMIN' ORDER BY id LIMIT 1").get() as {
    id: number;
    name: string;
  };
  const caixaUser = (db.prepare("SELECT id FROM users WHERE role = 'CAIXA' ORDER BY id LIMIT 1").get() as
    | { id: number }
    | undefined) ?? { id: adminUser.id };

  const catRows = db.prepare('SELECT id, name FROM categories').all() as Array<{ id: number; name: string }>;
  const catMap = new Map(catRows.map((c) => [c.name, c.id]));
  const getCatId = (name: string) => catMap.get(name) ?? catRows[0].id;

  const finCatRows = db.prepare('SELECT id, name FROM financial_categories').all() as Array<{ id: number; name: string }>;
  const finCatMap = new Map(finCatRows.map((c) => [c.name, c.id]));

  // Suppliers
  const insertSup = db.prepare(`
    INSERT INTO suppliers (name, document, phone, email, address, commercial_contact, notes, active, is_demo, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
  `);
  const suppliers = [
    ['Laticínios Serra da Canastra Ltda', '23.456.789/0001-12', '(37) 3433-1120', 'pedidos@serracanastra.com.br', 'Estrada da Serra, km 12 - São Roque de Minas/MG', 'Antônio Borges', '[DEMO] Entrega refrigerada às terças e sextas'],
    ['Importadora Mediterrâneo S/A', '34.567.890/0001-23', '(11) 2980-4400', 'comercial@mediterraneo.com.br', 'Av. dos Bandeirantes, 1500 - São Paulo/SP', 'Beatriz Almeida', '[DEMO] Azeites, massas e vinagres importados'],
    ['Vinícola Vale dos Vinhedos', '45.678.901/0001-34', '(54) 3459-2200', 'vendas@valevinhedos.com.br', 'Linha Leopoldina, s/n - Bento Gonçalves/RS', 'Eduardo Michelin', '[DEMO] Pedido mínimo 12 garrafas'],
    ['Torrefação Alta Mogiana', '56.789.012/0001-45', '(16) 3721-8890', 'contato@altamogiana.com.br', 'Rod. Cândido Portinari, km 398 - Franca/SP', 'Camila Prado', '[DEMO] Cafés especiais em grãos e moídos'],
    ['Charcutaria Artesanal Mantiqueira', '67.890.123/0001-56', '(12) 3662-5510', 'comercial@charcutariamantiqueira.com.br', 'Rua das Araucárias, 88 - Campos do Jordão/SP', 'Henrique Costa', '[DEMO] Frios curados sob encomenda'],
  ];
  const supplierIds: number[] = [];
  for (const s of suppliers) {
    const res = insertSup.run(...s, now, now);
    supplierIds.push(Number(res.lastInsertRowid));
  }

  // Products
  const insertProd = db.prepare(`
    INSERT INTO products (
      name, internal_code, barcode, description, category_id, brand, supplier_id,
      image_url, unit, cost_cents, sale_price_cents, profit_margin_pct,
      stock_qty, min_stock, max_stock, is_perishable, active, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
  `);

  const demoProducts = [
    { name: 'Queijo Canastra Curado Artesanal', code: 'EMP-001', barcode: '7898000000011', desc: 'Maturação 21 dias, leite cru artesanal (peça aprox. 1kg)', cat: 'Queijos & Laticínios', brand: 'Serra Dourada', supIdx: 0, unit: 'kg', cost: 5200, sale: 9490, stock: 14.5, min: 5, max: 25, perishable: 1 },
    { name: 'Queijo Brie Francês Fracionado', code: 'EMP-002', barcode: '7898000000028', desc: 'Queijo cremoso de casca branca maturada', cat: 'Queijos & Laticínios', brand: 'Président Selection', supIdx: 0, unit: 'kg', cost: 8800, sale: 14900, stock: 2.2, min: 4, max: 12, perishable: 1 },
    { name: 'Azeite Extravirgem Português Douro 500ml', code: 'EMP-003', barcode: '7898000000035', desc: 'Acidez máxima 0,2%, prensado a frio', cat: 'Azeites & Condimentos', brand: 'Quinta da Serra', supIdx: 1, unit: 'gf', cost: 4200, sale: 7890, stock: 28, min: 10, max: 50, perishable: 1 },
    { name: 'Azeite Trufado Branco Italiano 250ml', code: 'EMP-004', barcode: '7898000000042', desc: 'Finalizador gastronômico com aroma de trufa branca', cat: 'Azeites & Condimentos', brand: 'Tartufi Alba', supIdx: 1, unit: 'gf', cost: 6900, sale: 8200, stock: 9, min: 4, max: 18, perishable: 1 }, // low margin ~15.8%
    { name: 'Vinho Tinto Reserva Malbec 750ml', code: 'EMP-005', barcode: '7898000000059', desc: '12 meses em barrica de carvalho francês', cat: 'Vinhos & Bebidas', brand: 'Monte Real', supIdx: 2, unit: 'gf', cost: 5800, sale: 11900, stock: 34, min: 12, max: 60, perishable: 0 },
    { name: 'Espumante Brut Método Tradicional 750ml', code: 'EMP-006', barcode: '7898000000066', desc: 'Chardonnay e Pinot Noir, perlage fina', cat: 'Vinhos & Bebidas', brand: 'Vale dos Vinhedos', supIdx: 2, unit: 'gf', cost: 4800, sale: 9600, stock: 5, min: 8, max: 30, perishable: 0 }, // low stock
    { name: 'Café Especial Bourbon Amarelo Torrado 250g', code: 'EMP-007', barcode: '7898000000073', desc: 'Notas de caramelo e chocolate ao leite, 86 pontos SCA', cat: 'Cafés & Chás', brand: 'Alta Mogiana', supIdx: 3, unit: 'pct', cost: 2150, sale: 4490, stock: 42, min: 15, max: 80, perishable: 1 },
    { name: 'Chá Verde Matcha Cerimonial Lata 50g', code: 'EMP-008', barcode: '7898000000080', desc: 'Folhas jovens moídas em pedra', cat: 'Cafés & Chás', brand: 'Koto Tea', supIdx: 3, unit: 'un', cost: 4600, sale: 8900, stock: 11, min: 5, max: 20, perishable: 1 },
    { name: 'Presunto Tipo Parma Fatiado 100g', code: 'EMP-009', barcode: '7898000000097', desc: 'Cura natural de 14 meses em bandeja a vácuo', cat: 'Charcutaria & Frios', brand: 'Mantiqueira', supIdx: 4, unit: 'bdj', cost: 2490, sale: 4690, stock: 18, min: 8, max: 35, perishable: 1 },
    { name: 'Salame Italiano Artesanal Defumado', code: 'EMP-010', barcode: '7898000000103', desc: 'Tempero clássico com pimenta-do-reino em grãos', cat: 'Charcutaria & Frios', brand: 'Mantiqueira', supIdx: 4, unit: 'pc', cost: 2700, sale: 5200, stock: 16, min: 6, max: 30, perishable: 1 },
    { name: 'Geleia de Jabuticaba com Pimenta 240g', code: 'EMP-011', barcode: '7898000000110', desc: 'Produção artesanal sem conservantes', cat: 'Doces & Geleias', brand: 'Fazenda Muniz', supIdx: 0, unit: 'un', cost: 1450, sale: 3290, stock: 26, min: 8, max: 40, perishable: 1 },
    { name: 'Mel Silvestre Orgânico Florada Laranjeira 500g', code: 'EMP-012', barcode: '7898000000127', desc: 'Puro e não pasteurizado', cat: 'Doces & Geleias', brand: 'Apiário Real', supIdx: 3, unit: 'un', cost: 2200, sale: 4590, stock: 21, min: 8, max: 35, perishable: 0 },
    { name: 'Massa Grano Duro Pappardelle 500g', code: 'EMP-013', barcode: '7898000000134', desc: 'Trefilada ao bronze, cozimento al dente', cat: 'Massas & Grãos', brand: 'De Cecco Artisan', supIdx: 1, unit: 'pct', cost: 1890, sale: 2250, stock: 30, min: 10, max: 50, perishable: 0 }, // low margin ~16%
    { name: 'Castanha de Caju Torrada com Sal Marinho', code: 'EMP-014', barcode: '7898000000141', desc: 'Venda a granel selecionada tipo W1', cat: 'Massas & Grãos', brand: 'Empório Seleção', supIdx: 1, unit: 'kg', cost: 6400, sale: 12400, stock: 3.5, min: 5, max: 20, perishable: 1 }, // low stock
    { name: 'Vinagre Balsâmico de Modena IGP 250ml', code: 'EMP-015', barcode: '7898000000158', desc: 'Envelhecido em tonéis de madeira', cat: 'Azeites & Condimentos', brand: 'Acetaia Modena', supIdx: 1, unit: 'gf', cost: 3400, sale: 6990, stock: 19, min: 6, max: 30, perishable: 0 },
    { name: 'Chocolate 70% Cacau Origem Sul da Bahia 90g', code: 'EMP-016', barcode: '7898000000165', desc: 'Bean to bar premiado com nibs de cacau', cat: 'Doces & Geleias', brand: 'Cacau Nobre', supIdx: 3, unit: 'un', cost: 1350, sale: 2890, stock: 38, min: 12, max: 60, perishable: 1 },
  ];

  const productIds: number[] = [];
  for (const p of demoProducts) {
    const margin = calculateProfitMarginPct(p.cost, p.sale);
    const res = insertProd.run(
      p.name,
      p.code,
      p.barcode,
      p.desc,
      getCatId(p.cat),
      p.brand,
      supplierIds[p.supIdx],
      p.unit,
      p.cost,
      p.sale,
      margin,
      p.stock,
      p.min,
      p.max,
      p.perishable,
      now,
      now,
    );
    productIds.push(Number(res.lastInsertRowid));
  }

  // Batches (including expired, 2d, 6d, 12d, 25d, and 120d for realistic validity alerts)
  const insertBatch = db.prepare(`
    INSERT INTO product_batches (
      product_id, supplier_id, batch_code, manufacture_date, expiry_date,
      initial_qty, current_qty, status, notes, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ATIVO', ?, 1, ?, ?)
  `);
  const batchesData = [
    { prodIdx: 0, supIdx: 0, code: 'L-CAN-2601', mfg: addDaysISODate(today, -28), exp: addDaysISODate(today, 12), init: 8, curr: 6.5, note: '[DEMO] Lote em atenção (12 dias)' },
    { prodIdx: 0, supIdx: 0, code: 'L-CAN-2602', mfg: addDaysISODate(today, -10), exp: addDaysISODate(today, 45), init: 8, curr: 8, note: '[DEMO] Lote novo câmara fria' },
    { prodIdx: 1, supIdx: 0, code: 'L-BRI-2609', mfg: addDaysISODate(today, -32), exp: addDaysISODate(today, -2), init: 2, curr: 0.7, note: '[DEMO] Lote vencido — requer descarte' },
    { prodIdx: 1, supIdx: 0, code: 'L-BRI-2610', mfg: addDaysISODate(today, -15), exp: addDaysISODate(today, 25), init: 2, curr: 1.5, note: '[DEMO] Lote preventivo (25 dias)' },
    { prodIdx: 8, supIdx: 4, code: 'L-PAR-881', mfg: addDaysISODate(today, -25), exp: addDaysISODate(today, 2), init: 6, curr: 4, note: '[DEMO] Vencimento crítico (2 dias)' },
    { prodIdx: 8, supIdx: 4, code: 'L-PAR-882', mfg: addDaysISODate(today, -5), exp: addDaysISODate(today, 55), init: 14, curr: 14, note: '[DEMO] Lote vigente' },
    { prodIdx: 9, supIdx: 4, code: 'L-SAL-410', mfg: addDaysISODate(today, -20), exp: addDaysISODate(today, 6), init: 6, curr: 5, note: '[DEMO] Vencimento urgente (6 dias)' },
    { prodIdx: 9, supIdx: 4, code: 'L-SAL-411', mfg: addDaysISODate(today, -4), exp: addDaysISODate(today, 75), init: 11, curr: 11, note: '[DEMO] Lote vigente' },
    { prodIdx: 6, supIdx: 3, code: 'L-CAF-901', mfg: addDaysISODate(today, -18), exp: addDaysISODate(today, 160), init: 42, curr: 42, note: '[DEMO] Torra recente' },
    { prodIdx: 10, supIdx: 0, code: 'L-GEL-112', mfg: addDaysISODate(today, -40), exp: addDaysISODate(today, 140), init: 26, curr: 26, note: '[DEMO] Conserva fechada' },
  ];
  for (const b of batchesData) {
    insertBatch.run(
      productIds[b.prodIdx],
      supplierIds[b.supIdx],
      b.code,
      b.mfg,
      b.exp,
      b.init,
      b.curr,
      b.note,
      now,
      now,
    );
  }

  // Customers (with valid check digits & 2 birthdays in current month!)
  const insertCust = db.prepare(`
    INSERT INTO customers (
      name, cpf, phone, email, birth_date, address, notes,
      loyalty_points, lgpd_consent, lgpd_consent_at, anonymized, active, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 0, 1, 1, ?, ?)
  `);
  const demoCustomers = [
    { name: 'Ana Carolina Ribeiro', cpf: '11144477735', phone: '(11) 99123-4501', email: 'ana.ribeiro@exemplo.com', birth: `1988-${currentMonth}-14`, addr: 'Alameda Lorena, 810 - São Paulo/SP', notes: '[DEMO] Aprecia vinhos tintos e queijos curados', pts: 640 },
    { name: 'Bruno Henrique Martins', cpf: '52998224725', phone: '(11) 98234-5602', email: 'bruno.martins@exemplo.com', birth: '1984-05-22', addr: 'Rua Oscar Freire, 1200 - São Paulo/SP', notes: '[DEMO] Compra cafés especiais semanalmente', pts: 420 },
    { name: 'Clara Monteiro Duarte', cpf: '39053344705', phone: '(11) 97345-6703', email: 'clara.duarte@exemplo.com', birth: `1992-${currentMonth}-24`, addr: 'Rua Haddock Lobo, 340 - São Paulo/SP', notes: '[DEMO] Aniversariante do mês — prefere produtos orgânicos', pts: 290 },
    { name: 'Diego Almeida Souza', cpf: '98765432100', phone: '(11) 96456-7804', email: 'diego.souza@exemplo.com', birth: '1979-08-11', addr: 'Av. Paulista, 2100 - São Paulo/SP', notes: '[DEMO] Cliente corporativo para cestas gourmet', pts: 980 },
    { name: 'Fernanda Costa Lima', cpf: null, phone: '(11) 95567-8905', email: 'fernanda.lima@exemplo.com', birth: '1995-03-09', addr: 'Rua Augusta, 1520 - São Paulo/SP', notes: '[DEMO] Cadastro simplificado sem CPF', pts: 110 },
    { name: 'Gustavo Nogueira Pires', cpf: null, phone: '(11) 94678-9006', email: 'gustavo.pires@exemplo.com', birth: '1981-11-30', addr: 'Rua Bela Cintra, 640 - São Paulo/SP', notes: '[DEMO] Cliente sem compras recentes (inativo)', pts: 150 },
  ];
  const customerIds: number[] = [];
  for (const c of demoCustomers) {
    const res = insertCust.run(
      c.name,
      c.cpf,
      c.phone,
      c.email,
      c.birth,
      c.addr,
      c.notes,
      c.pts,
      now,
      now,
      now,
    );
    customerIds.push(Number(res.lastInsertRowid));
  }

  // Coupons & Promotions
  db.prepare(`
    INSERT INTO coupons (code, description, discount_type, discount_value, min_purchase_cents, valid_from, valid_until, max_uses, used_count, target_segment, active, is_demo, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
  `).run(
    'EMPORIO10',
    '[DEMO] 10% de boas-vindas para compras acima de R$ 100,00',
    'PERCENTUAL',
    1000,
    10000,
    addDaysISODate(today, -30),
    addDaysISODate(today, 90),
    200,
    4,
    'TODOS',
    now,
  );
  db.prepare(`
    INSERT INTO coupons (code, description, discount_type, discount_value, min_purchase_cents, valid_from, valid_until, max_uses, used_count, target_segment, active, is_demo, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
  `).run(
    'ANIVER25',
    '[DEMO] R$ 25,00 de presente para aniversariantes do mês',
    'FIXO',
    2500,
    12000,
    addDaysISODate(today, -15),
    addDaysISODate(today, 45),
    100,
    1,
    'ANIVERSARIANTES',
    now,
  );

  db.prepare(`
    INSERT INTO promotions (name, description, discount_type, discount_value, category_id, product_id, start_date, end_date, active, is_demo, created_at)
    VALUES (?, ?, 'PERCENTUAL', 1200, ?, NULL, ?, ?, 1, 1, ?)
  `).run(
    'Semana dos Queijos Mineiros',
    '[DEMO] 12% OFF em Queijos & Laticínios selecionados',
    getCatId('Queijos & Laticínios'),
    addDaysISODate(today, -3),
    addDaysISODate(today, 14),
    now,
  );

  // Historical Sales (past 35 days + today) for real charts & CRM stats
  const insertSale = db.prepare(`
    INSERT INTO sales (
      sale_number, customer_id, user_id, cash_register_id, subtotal_cents, item_discount_cents,
      sale_discount_cents, coupon_id, coupon_discount_cents, loyalty_points_redeemed,
      loyalty_discount_cents, loyalty_points_earned, total_cents, total_cost_cents,
      payment_method, status, notes, is_demo, created_at
    ) VALUES (?, ?, ?, NULL, ?, 0, ?, NULL, 0, 0, 0, ?, ?, ?, ?, 'CONCLUIDA', '[DEMO] Venda demonstrativa', 1, ?)
  `);
  const insertSaleItem = db.prepare(`
    INSERT INTO sale_items (sale_id, product_id, product_name, unit, qty, unit_price_cents, unit_cost_cents, discount_cents, total_cents, batch_allocations_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
  `);
  const insertSalePay = db.prepare(`
    INSERT INTO sale_payments (sale_id, method_id, method_name, amount_cents, received_cents, change_cents)
    VALUES (?, ?, ?, ?, ?, 0)
  `);
  const insertFin = db.prepare(`
    INSERT INTO financial_entries (
      entry_type, title, description, category_id, supplier_id, customer_id, sale_id, purchase_order_id,
      cash_register_id, amount_cents, due_date, paid_at, payment_method, status, user_id, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);

  const vendasCatId = finCatMap.get('Vendas PDV') ?? finCatRows[0].id;
  const compraCatId = finCatMap.get('Compra de Mercadorias') ?? finCatRows[0].id;
  const aluguelCatId = finCatMap.get('Aluguel e Condomínio') ?? finCatRows[0].id;
  const energiaCatId = finCatMap.get('Energia, Água e Internet') ?? finCatRows[0].id;

  const sampleSalesSpec = [
    { daysAgo: 85, custIdx: 5, items: [[4, 1], [0, 0.6]], method: ['pix', 'PIX'], discount: 0 }, // inactive customer!
    { daysAgo: 28, custIdx: 0, items: [[4, 2], [0, 1.2], [2, 1]], method: ['credito', 'Cartão de Crédito'], discount: 0 },
    { daysAgo: 24, custIdx: 3, items: [[4, 4], [2, 2], [11, 3]], method: ['pix', 'PIX'], discount: 2000 },
    { daysAgo: 19, custIdx: 1, items: [[6, 3], [15, 4]], method: ['debito', 'Cartão de Débito'], discount: 0 },
    { daysAgo: 15, custIdx: 0, items: [[0, 1], [8, 2], [10, 2]], method: ['credito', 'Cartão de Crédito'], discount: 0 },
    { daysAgo: 11, custIdx: 2, items: [[7, 1], [11, 2], [13, 0.5]], method: ['pix', 'PIX'], discount: 0 },
    { daysAgo: 8, custIdx: 1, items: [[6, 2], [14, 1]], method: ['dinheiro', 'Dinheiro'], discount: 0 },
    { daysAgo: 5, custIdx: 3, items: [[4, 3], [5, 2], [8, 3]], method: ['credito', 'Cartão de Crédito'], discount: 1500 },
    { daysAgo: 3, custIdx: 0, items: [[2, 2], [12, 3], [15, 2]], method: ['pix', 'PIX'], discount: 0 },
    { daysAgo: 2, custIdx: 4, items: [[6, 1], [10, 1]], method: ['debito', 'Cartão de Débito'], discount: 0 },
    { daysAgo: 1, custIdx: 1, items: [[0, 0.8], [6, 2], [9, 1]], method: ['pix', 'PIX'], discount: 0 },
    { daysAgo: 0, custIdx: 0, items: [[4, 1], [0, 0.5], [10, 1]], method: ['pix', 'PIX'], discount: 0 },
    { daysAgo: 0, custIdx: 2, items: [[2, 1], [6, 2], [15, 2]], method: ['credito', 'Cartão de Crédito'], discount: 500 },
  ];

  sampleSalesSpec.forEach((spec, idx) => {
    const saleDate = addDaysISODate(today, -spec.daysAgo);
    const saleTimestamp = `${saleDate}T14:${String(10 + idx).padStart(2, '0')}:00.000Z`;
    let subtotal = 0;
    let totalCost = 0;
    for (const [pIdx, qty] of spec.items) {
      const p = demoProducts[pIdx];
      subtotal += Math.round(p.sale * qty);
      totalCost += Math.round(p.cost * qty);
    }
    const total = Math.max(0, subtotal - spec.discount);
    const ptsEarned = Math.floor(total / 100);
    const saleNumber = `VND-DEMO-${String(idx + 1).padStart(4, '0')}`;
    const custId = customerIds[spec.custIdx];

    const res = insertSale.run(
      saleNumber,
      custId,
      caixaUser.id,
      subtotal,
      spec.discount,
      ptsEarned,
      total,
      totalCost,
      spec.method[1],
      saleTimestamp,
    );
    const saleId = Number(res.lastInsertRowid);

    for (const [pIdx, qty] of spec.items) {
      const p = demoProducts[pIdx];
      const lineTotal = Math.round(p.sale * qty);
      insertSaleItem.run(saleId, productIds[pIdx], p.name, p.unit, qty, p.sale, p.cost, lineTotal);
    }
    insertSalePay.run(saleId, spec.method[0], spec.method[1], total, total);

    insertFin.run(
      'RECEBER',
      `Venda ${saleNumber}`,
      '[DEMO] Receita gerada pelo PDV',
      vendasCatId,
      null,
      custId,
      saleId,
      null,
      total,
      saleDate,
      saleTimestamp,
      spec.method[1],
      'RECEBIDO',
      caixaUser.id,
      saleTimestamp,
      saleTimestamp,
    );
  });

  // Purchase Orders (1 received, 1 pending)
  const poRes1 = db.prepare(`
    INSERT INTO purchase_orders (
      order_number, supplier_id, status, order_date, expected_date, payment_terms_days,
      payment_terms_label, subtotal_cents, discount_cents, total_cents, notes,
      created_by, received_by, received_at, is_demo, created_at, updated_at
    ) VALUES (?, ?, 'RECEBIDO', ?, ?, 30, '30 dias', 184000, 0, 184000, '[DEMO] Reposição mensal de azeites e massas', ?, ?, ?, 1, ?, ?)
  `).run(
    'OC-DEMO-0001',
    supplierIds[1],
    addDaysISODate(today, -12),
    addDaysISODate(today, -8),
    adminUser.id,
    adminUser.id,
    `${addDaysISODate(today, -8)}T10:30:00.000Z`,
    now,
    now,
  );
  const po1Id = Number(poRes1.lastInsertRowid);
  db.prepare(`
    INSERT INTO purchase_order_items (purchase_order_id, product_id, qty_ordered, qty_received, unit_cost_cents, total_cents)
    VALUES (?, ?, 20, 20, 4200, 84000), (?, ?, 20, 20, 5000, 100000)
  `).run(po1Id, productIds[2], po1Id, productIds[4]);

  const poRes2 = db.prepare(`
    INSERT INTO purchase_orders (
      order_number, supplier_id, status, order_date, expected_date, payment_terms_days,
      payment_terms_label, subtotal_cents, discount_cents, total_cents, notes,
      created_by, is_demo, created_at, updated_at
    ) VALUES (?, ?, 'PENDENTE', ?, ?, 15, '15 dias', 95600, 0, 95600, '[DEMO] Pedido aguardando recebimento para reposição', ?, 1, ?, ?)
  `).run(
    'OC-DEMO-0002',
    supplierIds[0],
    addDaysISODate(today, -2),
    addDaysISODate(today, 2),
    adminUser.id,
    now,
    now,
  );
  const po2Id = Number(poRes2.lastInsertRowid);
  db.prepare(`
    INSERT INTO purchase_order_items (purchase_order_id, product_id, qty_ordered, qty_received, unit_cost_cents, total_cents)
    VALUES (?, ?, 8, 0, 8800, 70400), (?, ?, 6, 0, 4200, 25200)
  `).run(po2Id, productIds[1], po2Id, productIds[2]);

  // Payables & Receivables (paid, pending, overdue)
  insertFin.run(
    'PAGAR',
    'Fornecedor Importadora Mediterrâneo — OC-DEMO-0001',
    '[DEMO] Boleto 30 dias',
    compraCatId,
    supplierIds[1],
    null,
    null,
    po1Id,
    184000,
    addDaysISODate(today, 18),
    null,
    'Boleto',
    'PENDENTE',
    adminUser.id,
    now,
    now,
  );
  insertFin.run(
    'PAGAR',
    'Aluguel Loja Jardins',
    '[DEMO] Aluguel mensal do ponto comercial',
    aluguelCatId,
    null,
    null,
    null,
    null,
    420000,
    addDaysISODate(today, 5),
    null,
    'Transferência',
    'PENDENTE',
    adminUser.id,
    now,
    now,
  );
  insertFin.run(
    'PAGAR',
    'Energia Elétrica e Refrigeração',
    '[DEMO] Conta de energia mês anterior',
    energiaCatId,
    null,
    null,
    null,
    null,
    118500,
    addDaysISODate(today, -5),
    `${addDaysISODate(today, -5)}T11:00:00.000Z`,
    'Débito Automático',
    'PAGO',
    adminUser.id,
    now,
    now,
  );
  insertFin.run(
    'RECEBER',
    'Encomenda Cesta Corporativa — Diego Souza',
    '[DEMO] Parcela única faturada a prazo',
    vendasCatId,
    null,
    customerIds[3],
    null,
    null,
    89000,
    addDaysISODate(today, 7),
    null,
    'PIX / Boleto',
    'PENDENTE',
    adminUser.id,
    now,
    now,
  );

  // Stock movement audit trail sample
  db.prepare(`
    INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents, reason, reference_type, reference_id, user_id, is_demo, created_at)
    VALUES (?, NULL, 'COMPRA', 20, 8, 28, 4200, '[DEMO] Recebimento pedido OC-DEMO-0001', 'purchase_order', ?, ?, 1, ?)
  `).run(productIds[2], po1Id, adminUser.id, `${addDaysISODate(today, -8)}T10:30:00.000Z`);

  db.prepare(`
    INSERT INTO system_settings (key, value_json, updated_at, updated_by)
    VALUES ('demo_initialized', '"seeded"', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = '"seeded"', updated_at = excluded.updated_at
  `).run(now, adminUser.id);

  return true;
}

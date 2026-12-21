import type { DatabaseSync } from 'node:sqlite';

export function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('ADMIN', 'GERENTE', 'CAIXA', 'ESTOQUISTA')),
      active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role TEXT NOT NULL CHECK(role IN ('ADMIN', 'GERENTE', 'CAIXA', 'ESTOQUISTA')),
      permission_key TEXT NOT NULL,
      allowed INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (role, permission_key)
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by INTEGER REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT,
      color TEXT NOT NULL DEFAULT '#244B36',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      document TEXT,
      phone TEXT,
      email TEXT,
      address TEXT,
      commercial_contact TEXT,
      notes TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      internal_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      barcode TEXT UNIQUE,
      description TEXT,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      brand TEXT,
      supplier_id INTEGER REFERENCES suppliers(id),
      image_url TEXT,
      unit TEXT NOT NULL DEFAULT 'un',
      cost_cents INTEGER NOT NULL DEFAULT 0 CHECK(cost_cents >= 0),
      sale_price_cents INTEGER NOT NULL DEFAULT 0 CHECK(sale_price_cents >= 0),
      profit_margin_pct REAL NOT NULL DEFAULT 0,
      stock_qty REAL NOT NULL DEFAULT 0 CHECK(stock_qty >= 0),
      min_stock REAL NOT NULL DEFAULT 0 CHECK(min_stock >= 0),
      max_stock REAL NOT NULL DEFAULT 0 CHECK(max_stock >= 0),
      is_perishable INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_supplier ON products(supplier_id);
    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);

    CREATE TABLE IF NOT EXISTS product_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      supplier_id INTEGER REFERENCES suppliers(id),
      batch_code TEXT NOT NULL,
      manufacture_date TEXT,
      expiry_date TEXT NOT NULL,
      initial_qty REAL NOT NULL CHECK(initial_qty >= 0),
      current_qty REAL NOT NULL CHECK(current_qty >= 0),
      status TEXT NOT NULL DEFAULT 'ATIVO' CHECK(status IN ('ATIVO', 'ESGOTADO', 'DESCARTADO')),
      notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_batches_product ON product_batches(product_id);
    CREATE INDEX IF NOT EXISTS idx_batches_expiry ON product_batches(expiry_date);

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_id INTEGER REFERENCES product_batches(id),
      type TEXT NOT NULL CHECK(type IN ('ENTRADA', 'SAIDA', 'AJUSTE', 'VENDA', 'CANCELAMENTO_VENDA', 'PERDA', 'COMPRA', 'INVENTARIO')),
      qty_delta REAL NOT NULL,
      qty_before REAL NOT NULL,
      qty_after REAL NOT NULL CHECK(qty_after >= 0),
      unit_cost_cents INTEGER,
      reason TEXT NOT NULL,
      reference_type TEXT,
      reference_id INTEGER,
      idempotency_key TEXT UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id);
    CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at);

    CREATE TABLE IF NOT EXISTS inventory_counts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ABERTO' CHECK(status IN ('ABERTO', 'FINALIZADO', 'CANCELADO')),
      notes TEXT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      finalized_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      finalized_at TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory_count_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_id INTEGER NOT NULL REFERENCES inventory_counts(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      expected_qty REAL NOT NULL,
      counted_qty REAL NOT NULL,
      difference_qty REAL NOT NULL,
      applied INTEGER NOT NULL DEFAULT 0,
      UNIQUE(inventory_id, product_id)
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cpf TEXT UNIQUE,
      phone TEXT,
      email TEXT,
      birth_date TEXT,
      address TEXT,
      notes TEXT,
      loyalty_points INTEGER NOT NULL DEFAULT 0 CHECK(loyalty_points >= 0),
      lgpd_consent INTEGER NOT NULL DEFAULT 0,
      lgpd_consent_at TEXT,
      anonymized INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT NOT NULL,
      discount_type TEXT NOT NULL CHECK(discount_type IN ('PERCENTUAL', 'FIXO')),
      discount_value INTEGER NOT NULL CHECK(discount_value >= 0),
      min_purchase_cents INTEGER NOT NULL DEFAULT 0,
      valid_from TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      max_uses INTEGER,
      used_count INTEGER NOT NULL DEFAULT 0,
      target_segment TEXT NOT NULL DEFAULT 'TODOS' CHECK(target_segment IN ('TODOS', 'RECORRENTES', 'ANIVERSARIANTES', 'NOVOS')),
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS promotions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      discount_type TEXT NOT NULL CHECK(discount_type IN ('PERCENTUAL', 'FIXO')),
      discount_value INTEGER NOT NULL CHECK(discount_value >= 0),
      category_id INTEGER REFERENCES categories(id),
      product_id INTEGER REFERENCES products(id),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cash_registers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opened_by INTEGER NOT NULL REFERENCES users(id),
      closed_by INTEGER REFERENCES users(id),
      opening_balance_cents INTEGER NOT NULL DEFAULT 0,
      expected_cash_cents INTEGER NOT NULL DEFAULT 0,
      counted_cash_cents INTEGER,
      difference_cents INTEGER,
      status TEXT NOT NULL DEFAULT 'ABERTO' CHECK(status IN ('ABERTO', 'FECHADO')),
      notes TEXT,
      opened_at TEXT NOT NULL,
      closed_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_number TEXT NOT NULL UNIQUE,
      customer_id INTEGER REFERENCES customers(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      cash_register_id INTEGER REFERENCES cash_registers(id),
      subtotal_cents INTEGER NOT NULL,
      item_discount_cents INTEGER NOT NULL DEFAULT 0,
      sale_discount_cents INTEGER NOT NULL DEFAULT 0,
      coupon_id INTEGER REFERENCES coupons(id),
      coupon_discount_cents INTEGER NOT NULL DEFAULT 0,
      loyalty_points_redeemed INTEGER NOT NULL DEFAULT 0,
      loyalty_discount_cents INTEGER NOT NULL DEFAULT 0,
      loyalty_points_earned INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL CHECK(total_cents >= 0),
      total_cost_cents INTEGER NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'CONCLUIDA' CHECK(status IN ('CONCLUIDA', 'CANCELADA')),
      cancelled_at TEXT,
      cancelled_by INTEGER REFERENCES users(id),
      cancel_reason TEXT,
      idempotency_key TEXT UNIQUE,
      notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
    CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
    CREATE INDEX IF NOT EXISTS idx_sales_status ON sales(status);

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      qty REAL NOT NULL CHECK(qty > 0),
      unit_price_cents INTEGER NOT NULL,
      unit_cost_cents INTEGER NOT NULL,
      discount_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL,
      batch_allocations_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
    CREATE INDEX IF NOT EXISTS idx_sale_items_product ON sale_items(product_id);

    CREATE TABLE IF NOT EXISTS sale_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      method_id TEXT NOT NULL,
      method_name TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      received_cents INTEGER NOT NULL,
      change_cents INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS loyalty_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      sale_id INTEGER REFERENCES sales(id),
      type TEXT NOT NULL CHECK(type IN ('GANHO', 'RESGATE', 'BONUS', 'AJUSTE', 'ESTORNO')),
      points_delta INTEGER NOT NULL,
      balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
      description TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      status TEXT NOT NULL DEFAULT 'PENDENTE' CHECK(status IN ('RASCUNHO', 'PENDENTE', 'RECEBIDO', 'CANCELADO')),
      order_date TEXT NOT NULL,
      expected_date TEXT,
      payment_terms_days INTEGER NOT NULL DEFAULT 30,
      payment_terms_label TEXT NOT NULL DEFAULT '30 dias',
      subtotal_cents INTEGER NOT NULL DEFAULT 0,
      discount_cents INTEGER NOT NULL DEFAULT 0,
      total_cents INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      received_by INTEGER REFERENCES users(id),
      received_at TEXT,
      receive_idempotency_key TEXT UNIQUE,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty_ordered REAL NOT NULL CHECK(qty_ordered > 0),
      qty_received REAL NOT NULL DEFAULT 0 CHECK(qty_received >= 0),
      unit_cost_cents INTEGER NOT NULL CHECK(unit_cost_cents >= 0),
      total_cents INTEGER NOT NULL CHECK(total_cents >= 0),
      batch_code TEXT,
      manufacture_date TEXT,
      expiry_date TEXT
    );

    CREATE TABLE IF NOT EXISTS financial_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      type TEXT NOT NULL CHECK(type IN ('RECEITA', 'DESPESA')),
      color TEXT NOT NULL DEFAULT '#71865A',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS financial_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('PAGAR', 'RECEBER')),
      title TEXT NOT NULL,
      description TEXT,
      category_id INTEGER NOT NULL REFERENCES financial_categories(id),
      supplier_id INTEGER REFERENCES suppliers(id),
      customer_id INTEGER REFERENCES customers(id),
      sale_id INTEGER REFERENCES sales(id),
      purchase_order_id INTEGER REFERENCES purchase_orders(id),
      cash_register_id INTEGER REFERENCES cash_registers(id),
      amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
      due_date TEXT NOT NULL,
      paid_at TEXT,
      payment_method TEXT,
      status TEXT NOT NULL DEFAULT 'PENDENTE' CHECK(status IN ('PENDENTE', 'PAGO', 'RECEBIDO', 'CANCELADO')),
      user_id INTEGER NOT NULL REFERENCES users(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_financial_due ON financial_entries(due_date);
    CREATE INDEX IF NOT EXISTS idx_financial_status ON financial_entries(status);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      user_name TEXT NOT NULL,
      action TEXT NOT NULL,
      module TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      details_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
  `);
}

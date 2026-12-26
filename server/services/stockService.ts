import { roundQty } from '../../shared/formatters.js';
import type { DbClient } from '../db/client.js';
import { HttpError } from '../utils/http.js';

export type StockMovementType =
  | 'ENTRADA'
  | 'SAIDA'
  | 'AJUSTE'
  | 'VENDA'
  | 'CANCELAMENTO_VENDA'
  | 'PERDA'
  | 'COMPRA'
  | 'INVENTARIO';

export interface BatchAllocation {
  batchId: number;
  batchCode: string;
  qty: number;
}

export interface AdjustStockInput {
  productId: number;
  batchId?: number | null;
  type: StockMovementType;
  qtyDelta: number;
  unitCostCents?: number | null;
  reason: string;
  referenceType?: string | null;
  referenceId?: number | null;
  idempotencyKey?: string | null;
  userId: number;
  isDemo?: boolean;
  validateActive?: boolean;
}

export async function adjustProductStock(
  tx: DbClient,
  input: AdjustStockInput,
): Promise<{
  duplicate: boolean;
  qtyBefore: number;
  qtyAfter: number;
}> {
  if (input.idempotencyKey) {
    const dup = await tx.get<{ qty_before: number; qty_after: number }>(
      'SELECT qty_before, qty_after FROM stock_movements WHERE idempotency_key = ?',
      input.idempotencyKey,
    );
    if (dup) {
      return { duplicate: true, qtyBefore: dup.qty_before, qtyAfter: dup.qty_after };
    }
  }

  const product = await tx.get<{ id: number; name: string; stock_qty: number; cost_cents: number; active: number }>(
    'SELECT id, name, stock_qty, cost_cents, active FROM products WHERE id = ?',
    input.productId,
  );

  if (!product) {
    throw new HttpError(404, 'Produto não encontrado.');
  }
  if (input.validateActive && product.active !== 1) {
    throw new HttpError(400, `O produto "${product.name}" está inativo e não pode ser movimentado.`);
  }

  const delta = roundQty(input.qtyDelta);
  const qtyBefore = roundQty(product.stock_qty);
  const qtyAfter = roundQty(qtyBefore + delta);

  if (qtyAfter < 0) {
    throw new HttpError(
      400,
      `Estoque insuficiente para "${product.name}". Disponível: ${qtyBefore}, solicitado: ${Math.abs(delta)}.`,
    );
  }

  const now = new Date().toISOString();

  if (input.batchId) {
    const batch = await tx.get<{ id: number; product_id: number; current_qty: number; status: string }>(
      'SELECT id, product_id, current_qty, status FROM product_batches WHERE id = ?',
      input.batchId,
    );
    if (!batch || batch.product_id !== input.productId) {
      throw new HttpError(400, 'Lote inválido para o produto selecionado.');
    }
    if (batch.status === 'DESCARTADO' && delta > 0) {
      throw new HttpError(400, 'Não é possível adicionar estoque em um lote descartado.');
    }
    const nextBatchQty = roundQty(batch.current_qty + delta);
    if (nextBatchQty < 0) {
      throw new HttpError(400, `Quantidade insuficiente no lote (disponível: ${batch.current_qty}).`);
    }
    const nextStatus = nextBatchQty === 0 ? 'ESGOTADO' : 'ATIVO';
    await tx.run(
      'UPDATE product_batches SET current_qty = ?, status = ?, updated_at = ? WHERE id = ?',
      nextBatchQty,
      nextStatus,
      now,
      batch.id,
    );
  }

  await tx.run('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?', qtyAfter, now, product.id);

  await tx.run(
    `INSERT INTO stock_movements (
      product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
      reason, reference_type, reference_id, idempotency_key, user_id, is_demo, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    product.id,
    input.batchId ?? null,
    input.type,
    delta,
    qtyBefore,
    qtyAfter,
    input.unitCostCents ?? product.cost_cents,
    input.reason,
    input.referenceType ?? null,
    input.referenceId ?? null,
    input.idempotencyKey ?? null,
    input.userId,
    input.isDemo ? 1 : 0,
    now,
  );

  return { duplicate: false, qtyBefore, qtyAfter };
}

export async function deductStockFEFO(
  tx: DbClient,
  params: {
    productId: number;
    qtyToDeduct: number;
    reason: string;
    referenceType: string;
    referenceId: number;
    userId: number;
    isDemo?: boolean;
  },
): Promise<{
  qtyBefore: number;
  qtyAfter: number;
  unitCostCents: number;
  productName: string;
  unit: string;
  batchAllocations: BatchAllocation[];
}> {
  const product = await tx.get<{
    id: number;
    name: string;
    unit: string;
    stock_qty: number;
    cost_cents: number;
    active: number;
  }>('SELECT id, name, unit, stock_qty, cost_cents, active FROM products WHERE id = ?', params.productId);

  if (!product) {
    throw new HttpError(404, 'Produto não encontrado.');
  }
  if (product.active !== 1) {
    throw new HttpError(400, `Venda bloqueada: o produto "${product.name}" está inativo.`);
  }

  const needed = roundQty(params.qtyToDeduct);
  if (needed <= 0) {
    throw new HttpError(400, 'A quantidade deve ser maior que zero.');
  }
  const qtyBefore = roundQty(product.stock_qty);
  const qtyAfter = roundQty(qtyBefore - needed);

  if (qtyAfter < 0) {
    throw new HttpError(
      400,
      `Estoque insuficiente para "${product.name}". Disponível: ${qtyBefore} ${product.unit}, solicitado: ${needed} ${product.unit}.`,
    );
  }

  const now = new Date().toISOString();
  const activeBatches = await tx.all<{ id: number; batch_code: string; current_qty: number }>(
    `SELECT id, batch_code, current_qty
     FROM product_batches
     WHERE product_id = ? AND status = 'ATIVO' AND current_qty > 0
     ORDER BY expiry_date ASC, id ASC`,
    product.id,
  );

  let remaining = needed;
  const batchAllocations: BatchAllocation[] = [];

  for (const b of activeBatches) {
    if (remaining <= 0) break;
    const take = roundQty(Math.min(remaining, b.current_qty));
    if (take <= 0) continue;

    const nextBatchQty = roundQty(b.current_qty - take);
    await tx.run(
      'UPDATE product_batches SET current_qty = ?, status = ?, updated_at = ? WHERE id = ?',
      nextBatchQty,
      nextBatchQty === 0 ? 'ESGOTADO' : 'ATIVO',
      now,
      b.id,
    );
    batchAllocations.push({ batchId: b.id, batchCode: b.batch_code, qty: take });
    remaining = roundQty(remaining - take);
  }

  await tx.run('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?', qtyAfter, now, product.id);

  await tx.run(
    `INSERT INTO stock_movements (
      product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
      reason, reference_type, reference_id, user_id, is_demo, created_at
    ) VALUES (?, ?, 'VENDA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    product.id,
    batchAllocations[0]?.batchId ?? null,
    -needed,
    qtyBefore,
    qtyAfter,
    product.cost_cents,
    params.reason,
    params.referenceType,
    params.referenceId,
    params.userId,
    params.isDemo ? 1 : 0,
    now,
  );

  return {
    qtyBefore,
    qtyAfter,
    unitCostCents: product.cost_cents,
    productName: product.name,
    unit: product.unit,
    batchAllocations,
  };
}

export async function restoreStockFromAllocations(
  tx: DbClient,
  params: {
    productId: number;
    qtyToRestore: number;
    batchAllocations: BatchAllocation[];
    unitCostCents: number;
    reason: string;
    referenceType: string;
    referenceId: number;
    userId: number;
    isDemo?: boolean;
  },
): Promise<void> {
  const product = await tx.get<{ id: number; stock_qty: number }>(
    'SELECT id, stock_qty FROM products WHERE id = ?',
    params.productId,
  );
  if (!product) return;

  const now = new Date().toISOString();
  const restoreQty = roundQty(params.qtyToRestore);
  const qtyBefore = roundQty(product.stock_qty);
  const qtyAfter = roundQty(qtyBefore + restoreQty);

  for (const alloc of params.batchAllocations) {
    const batch = await tx.get<{ id: number; current_qty: number; status: string }>(
      'SELECT id, current_qty, status FROM product_batches WHERE id = ?',
      alloc.batchId,
    );
    if (batch && batch.status !== 'DESCARTADO') {
      const nextBatchQty = roundQty(batch.current_qty + alloc.qty);
      await tx.run(
        'UPDATE product_batches SET current_qty = ?, status = ?, updated_at = ? WHERE id = ?',
        nextBatchQty,
        nextBatchQty > 0 ? 'ATIVO' : 'ESGOTADO',
        now,
        batch.id,
      );
    }
  }

  await tx.run('UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?', qtyAfter, now, product.id);

  await tx.run(
    `INSERT INTO stock_movements (
      product_id, batch_id, type, qty_delta, qty_before, qty_after, unit_cost_cents,
      reason, reference_type, reference_id, user_id, is_demo, created_at
    ) VALUES (?, ?, 'CANCELAMENTO_VENDA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    product.id,
    params.batchAllocations[0]?.batchId ?? null,
    restoreQty,
    qtyBefore,
    qtyAfter,
    params.unitCostCents,
    params.reason,
    params.referenceType,
    params.referenceId,
    params.userId,
    params.isDemo ? 1 : 0,
    now,
  );
}

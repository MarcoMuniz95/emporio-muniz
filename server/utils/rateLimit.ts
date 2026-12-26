import type { DbClient } from '../db/client.js';
import { HttpError } from './http.js';

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_BLOCK_MS = 15 * 60 * 1000; // 15 minutes

export async function checkRateLimit(db: DbClient, key: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const row = await db.get<{ blocked_until: string | null }>(
    'SELECT blocked_until FROM auth_rate_limits WHERE key = ?',
    key,
  );
  if (row?.blocked_until && row.blocked_until > nowIso) {
    throw new HttpError(
      429,
      'Muitas tentativas inválidas consecutivas. Aguarde alguns minutos antes de tentar novamente.',
    );
  }
}

export async function recordFailedAttempt(
  db: DbClient,
  key: string,
  options?: { maxAttempts?: number; windowMs?: number; blockMs?: number },
): Promise<void> {
  const maxAttempts = options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS;
  const blockMs = options?.blockMs ?? DEFAULT_BLOCK_MS;

  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const existing = await db.get<{ attempts: number; first_attempt_at: string }>(
    'SELECT attempts, first_attempt_at FROM auth_rate_limits WHERE key = ?',
    key,
  );

  let nextAttempts = 1;
  let firstAttemptAt = nowIso;

  if (existing) {
    const firstMs = Date.parse(existing.first_attempt_at);
    if (!Number.isNaN(firstMs) && now - firstMs <= windowMs) {
      nextAttempts = existing.attempts + 1;
      firstAttemptAt = existing.first_attempt_at;
    }
  }

  const blockedUntil = nextAttempts >= maxAttempts ? new Date(now + blockMs).toISOString() : null;

  await db.run(
    `INSERT INTO auth_rate_limits (key, attempts, first_attempt_at, blocked_until)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       attempts = excluded.attempts,
       first_attempt_at = excluded.first_attempt_at,
       blocked_until = excluded.blocked_until`,
    key,
    nextAttempts,
    firstAttemptAt,
    blockedUntil,
  );
}

export async function clearRateLimit(db: DbClient, key: string): Promise<void> {
  await db.run('DELETE FROM auth_rate_limits WHERE key = ?', key);
}

import type { D1Database } from '@cloudflare/workers-types';
import { normalizeSqlParams, type DbClient, type RunResult } from './client.js';

export function createD1Client(d1: D1Database): DbClient {
  const client: DbClient = {
    dialect: 'd1',

    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const stmt = d1.prepare(sql);
      const bound = params.length > 0 ? stmt.bind(...normalizeSqlParams(params)) : stmt;
      const row = await bound.first<T>();
      return row === null ? undefined : row;
    },

    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const stmt = d1.prepare(sql);
      const bound = params.length > 0 ? stmt.bind(...normalizeSqlParams(params)) : stmt;
      const result = await bound.all<T>();
      return result.results ?? [];
    },

    async run(sql: string, ...params: unknown[]): Promise<RunResult> {
      const stmt = d1.prepare(sql);
      const bound = params.length > 0 ? stmt.bind(...normalizeSqlParams(params)) : stmt;
      const result = await bound.run();
      return {
        changes: Number(result.meta?.changes ?? 0),
        lastInsertRowid: Number(result.meta?.last_row_id ?? 0),
      };
    },

    async exec(sql: string): Promise<void> {
      // Split statements safely for D1 batch execution (D1 exec has quirks with multi-line DDL comments)
      const statements = sql
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith('--'));
      if (statements.length === 0) return;
      const prepared = statements.map((stmt) => d1.prepare(stmt));
      await d1.batch(prepared);
    },

    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      // Cloudflare D1 runs against a serialized SQLite primary and does not support interactive BEGIN/COMMIT across async awaits.
      // Atomicity and duplicate prevention are enforced via idempotency keys, CHECK constraints, and strict ordering.
      return fn(client);
    },
  };

  return client;
}

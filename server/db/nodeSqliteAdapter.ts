import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { normalizeSqlParams, type DbClient, type RunResult } from './client.js';

export function createNodeSqliteClient(db: DatabaseSync): DbClient {
  let txDepth = 0;

  const client: DbClient = {
    dialect: 'sqlite',

    async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
      const bound = normalizeSqlParams(params) as SQLInputValue[];
      return db.prepare(sql).get(...bound) as T | undefined;
    },

    async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
      const bound = normalizeSqlParams(params) as SQLInputValue[];
      return db.prepare(sql).all(...bound) as T[];
    },

    async run(sql: string, ...params: unknown[]): Promise<RunResult> {
      const bound = normalizeSqlParams(params) as SQLInputValue[];
      const res = db.prepare(sql).run(...bound);
      return {
        changes: Number(res.changes ?? 0),
        lastInsertRowid: Number(res.lastInsertRowid ?? 0),
      };
    },

    async exec(sql: string): Promise<void> {
      db.exec(sql);
    },

    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      const isOuter = txDepth === 0;
      const savepointName = `sp_${txDepth}`;
      if (isOuter) {
        db.exec('BEGIN IMMEDIATE;');
      } else {
        db.exec(`SAVEPOINT ${savepointName};`);
      }
      txDepth++;

      try {
        const result = await fn(client);
        txDepth--;
        if (isOuter) {
          db.exec('COMMIT;');
        } else {
          db.exec(`RELEASE SAVEPOINT ${savepointName};`);
        }
        return result;
      } catch (err) {
        txDepth--;
        try {
          if (isOuter) {
            db.exec('ROLLBACK;');
          } else {
            db.exec(`ROLLBACK TO SAVEPOINT ${savepointName};`);
            db.exec(`RELEASE SAVEPOINT ${savepointName};`);
          }
        } catch {
          // ignore secondary rollback failure
        }
        throw err;
      }
    },
  };

  return client;
}

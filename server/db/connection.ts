import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DbClient } from './client.js';
import { createNodeSqliteClient } from './nodeSqliteAdapter.js';

let dbInstance: DatabaseSync | null = null;
let clientInstance: DbClient | null = null;
let currentDbPath: string | null = null;

export function resolveDbPath(): string {
  if (process.env.EMPORIO_DB_PATH) {
    return process.env.EMPORIO_DB_PATH;
  }
  return path.resolve(process.cwd(), 'data', 'emporio-muniz.sqlite');
}

export function getRawSqliteDb(): DatabaseSync {
  const targetPath = resolveDbPath();
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
    clientInstance = null;
  }

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  dbInstance = db;
  currentDbPath = targetPath;
  clientInstance = createNodeSqliteClient(db);
  return db;
}

export function getDb(): DbClient {
  getRawSqliteDb();
  return clientInstance!;
}

export function closeDb(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    clientInstance = null;
    currentDbPath = null;
  }
}

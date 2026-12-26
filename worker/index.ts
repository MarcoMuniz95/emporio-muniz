import { createApiApp } from '../server/app.js';
import type { DbClient } from '../server/db/client.js';
import { createD1Client } from '../server/db/d1Adapter.js';
import { initializeSchema } from '../server/db/schema.js';
import { ensureSystemDefaults, seedDemoDataIfNeeded } from '../server/db/seed.js';

let isolateBootstrapped = false;
let bootstrapPromise: Promise<void> | null = null;

async function ensureBootstrapped(db: DbClient): Promise<void> {
  if (isolateBootstrapped) return;
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      try {
        // Fast path: check if users table already exists and has at least one row
        const row = await db.get<{ c: number }>('SELECT COUNT(*) as c FROM users');
        if (row && row.c > 0) {
          isolateBootstrapped = true;
          return;
        }
      } catch {
        // Schema not initialized yet — create tables first
        await initializeSchema(db);
      }

      await ensureSystemDefaults(db);
      await seedDemoDataIfNeeded(db, false);
      isolateBootstrapped = true;
    })().finally(() => {
      bootstrapPromise = null;
    });
  }
  await bootstrapPromise;
}

const app = createApiApp(async (c) => {
  if (!c.env?.DB) {
    throw new Error('Binding D1 "DB" não configurado neste Cloudflare Worker.');
  }
  const db = createD1Client(c.env.DB);
  await ensureBootstrapped(db);
  return db;
});

export default app;

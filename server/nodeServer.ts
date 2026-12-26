import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApiApp } from './app.js';
import { getDb } from './db/connection.js';
import { initializeSchema } from './db/schema.js';
import { ensureSystemDefaults, seedDemoDataIfNeeded } from './db/seed.js';

export async function bootstrapDatabase(options?: { seedDemo?: boolean }): Promise<void> {
  const db = getDb();
  await initializeSchema(db);
  await ensureSystemDefaults(db);
  if (options?.seedDemo !== false) {
    await seedDemoDataIfNeeded(db, false);
  }
}

export function createNodeApp() {
  const app = createApiApp(() => getDb());

  // Serve built Vite SPA in local production mode
  const distDir = path.resolve(process.cwd(), 'dist', 'client');
  const legacyDistDir = path.resolve(process.cwd(), 'dist');
  const spaDir = fs.existsSync(path.join(distDir, 'index.html'))
    ? distDir
    : fs.existsSync(path.join(legacyDistDir, 'index.html'))
      ? legacyDistDir
      : null;

  if (spaDir) {
    const relRoot = path.relative(process.cwd(), spaDir).replace(/\\/g, '/');
    app.use('/*', serveStatic({ root: `./${relRoot}` }));
    app.get('*', (c) => {
      const html = fs.readFileSync(path.join(spaDir, 'index.html'), 'utf8');
      return c.html(html);
    });
  }

  return app;
}

export function startNodeServer(port: number, hostname = '0.0.0.0') {
  const app = createNodeApp();
  return serve({
    fetch: app.fetch,
    port,
    hostname,
  });
}

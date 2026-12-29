import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApiApp } from './app.js';
import { getDb } from './db/connection.js';
import { initializeSchema } from './db/schema.js';
import { ensureSystemDefaults, seedDemoDataIfNeeded } from './db/seed.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export interface NodeServerOptions {
  spaDir?: string;
}

export async function bootstrapDatabase(options?: { seedDemo?: boolean }): Promise<void> {
  const db = getDb();
  await initializeSchema(db);
  await ensureSystemDefaults(db);
  if (options?.seedDemo !== false) {
    await seedDemoDataIfNeeded(db, false);
  }
}

function resolveSpaDir(overrideDir?: string): string | null {
  if (overrideDir && fs.existsSync(path.join(overrideDir, 'index.html'))) {
    return path.resolve(overrideDir);
  }
  const distClient = path.resolve(process.cwd(), 'dist', 'client');
  if (fs.existsSync(path.join(distClient, 'index.html'))) {
    return distClient;
  }
  const legacyDist = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(path.join(legacyDist, 'index.html'))) {
    return legacyDist;
  }
  return null;
}

export function createNodeApp(options?: NodeServerOptions) {
  const app = createApiApp(() => getDb());
  const spaDir = resolveSpaDir(options?.spaDir);

  if (spaDir) {
    const indexPath = path.join(spaDir, 'index.html');
    const cachedIndexHtml = fs.readFileSync(indexPath);

    app.get('*', (c) => {
      let reqPath = '/';
      try {
        reqPath = decodeURIComponent(new URL(c.req.url).pathname);
      } catch {
        return c.text('Caminho inválido.', 400);
      }

      if (reqPath.startsWith('/api/') || reqPath.startsWith('/uploads/')) {
        return c.json({ error: 'Endpoint não encontrado.' }, 404);
      }

      const relPath = reqPath.replace(/^\/+/, '');
      if (relPath && !relPath.includes('\0')) {
        const candidate = path.resolve(spaDir, relPath);
        const insideSpa = candidate === spaDir || candidate.startsWith(spaDir + path.sep);
        if (insideSpa && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          const ext = path.extname(candidate).toLowerCase();
          const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
          const isImmutable = relPath.startsWith('assets/');
          const content = fs.readFileSync(candidate);
          return new Response(content, {
            status: 200,
            headers: {
              'Content-Type': contentType,
              'Cache-Control': isImmutable
                ? 'public, max-age=31536000, immutable'
                : 'public, max-age=0, must-revalidate',
            },
          });
        }
      }

      return new Response(cachedIndexHtml, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=0, must-revalidate',
        },
      });
    });
  }

  return app;
}

export function startNodeServer(port: number, hostname = '0.0.0.0', options?: NodeServerOptions) {
  const app = createNodeApp(options);
  return serve({
    fetch: app.fetch,
    port,
    hostname,
  });
}

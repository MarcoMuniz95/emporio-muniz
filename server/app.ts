import { Hono, type Context } from 'hono';
import type { DbClient } from './db/client.js';
import { authRouter } from './routes/auth.js';
import { customersRouter } from './routes/customers.js';
import { dashboardRouter } from './routes/dashboard.js';
import { financialRouter } from './routes/financial.js';
import { loyaltyRouter } from './routes/loyalty.js';
import { pdvRouter } from './routes/pdv.js';
import { productsRouter } from './routes/products.js';
import { purchasesRouter } from './routes/purchases.js';
import { reportsRouter } from './routes/reports.js';
import { settingsRouter } from './routes/settings.js';
import { stockRouter } from './routes/stock.js';
import { suppliersRouter } from './routes/suppliers.js';
import { usersRouter } from './routes/users.js';
import { validityRouter } from './routes/validity.js';
import type { AppEnv } from './types.js';
import { base64ToBytes } from './utils/crypto.js';
import { HttpError, isSecureRequest } from './utils/http.js';

export type DbResolver = (c: Context<AppEnv>) => Promise<DbClient> | DbClient;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_UPLOAD_BODY_BYTES = 2.5 * 1024 * 1024;
const MAX_API_BODY_BYTES = 512 * 1024;

export function createApiApp(resolveDb: DbResolver) {
  const app = new Hono<AppEnv>();

  // Global security headers + payload size guard + CSRF protection for mutating API routes
  app.use('*', async (c, next) => {
    const method = c.req.method.toUpperCase();
    const pathname = new URL(c.req.url).pathname;

    // 1. CSRF check on state-changing API requests
    if (pathname.startsWith('/api/') && MUTATING_METHODS.has(method)) {
      const secFetchSite = c.req.header('sec-fetch-site');
      if (secFetchSite === 'cross-site') {
        return c.json({ error: 'Requisição bloqueada pela política de segurança (CSRF).' }, 403);
      }
      const origin = c.req.header('origin');
      if (origin) {
        try {
          const originHost = new URL(origin).host.toLowerCase();
          const reqHost = (c.req.header('host') || new URL(c.req.url).host).toLowerCase();
          if (originHost !== reqHost) {
            return c.json({ error: 'Origem da requisição não autorizada.' }, 403);
          }
        } catch {
          return c.json({ error: 'Cabeçalho Origin inválido.' }, 403);
        }
      }

      // 2. Request payload size limit
      const contentLengthHeader = c.req.header('content-length');
      if (contentLengthHeader) {
        const len = Number(contentLengthHeader);
        const isUploadRoute = pathname.endsWith('/upload-logo') || pathname.endsWith('/upload-image');
        const limit = isUploadRoute ? MAX_UPLOAD_BODY_BYTES : MAX_API_BODY_BYTES;
        if (Number.isFinite(len) && len > limit) {
          return c.json({ error: 'Payload excede o tamanho máximo permitido.' }, 413);
        }
      }
    }

    const db = await resolveDb(c);
    c.set('db', db);
    await next();

    // 3. Apply defensive security headers
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    c.res.headers.set('X-Frame-Options', 'DENY');
    c.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isSecureRequest(c)) {
      c.res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (pathname.startsWith('/api/') && !c.res.headers.has('Cache-Control')) {
      c.res.headers.set('Cache-Control', 'no-store');
    }
  });

  // Serve uploaded logos and product images stored in D1 / SQLite media_assets
  app.get('/uploads/:filename', async (c) => {
    const filename = c.req.param('filename');
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      return c.text('Arquivo inválido.', 400);
    }
    const db = c.get('db');
    const asset = await db.get<{ content_type: string; data_base64: string }>(
      'SELECT content_type, data_base64 FROM media_assets WHERE filename = ?',
      filename,
    );
    if (!asset) {
      return c.text('Imagem não encontrada.', 404);
    }
    const bytes = base64ToBytes(asset.data_base64);
    return new Response(bytes as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': asset.content_type,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  });

  app.get('/api/health', (c) => {
    return c.json({
      status: 'ok',
      service: 'emporio-muniz-erp-crm',
      timezone: 'America/Sao_Paulo',
      runtime: c.get('db').dialect,
    });
  });

  app.route('/api/auth', authRouter);
  app.route('/api/users', usersRouter);
  app.route('/api/settings', settingsRouter);
  app.route('/api/dashboard', dashboardRouter);
  app.route('/api/products', productsRouter);
  app.route('/api/suppliers', suppliersRouter);
  app.route('/api/stock', stockRouter);
  app.route('/api/validity', validityRouter);
  app.route('/api/pdv', pdvRouter);
  app.route('/api/customers', customersRouter);
  app.route('/api/purchases', purchasesRouter);
  app.route('/api/financial', financialRouter);
  app.route('/api/loyalty', loyaltyRouter);
  app.route('/api/reports', reportsRouter);

  // Unknown API routes return 404 JSON
  app.all('/api/*', (c) => {
    return c.json({ error: 'Endpoint não encontrado.' }, 404);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ error: err.message, details: err.details }, err.status as 400);
    }
    console.error('[API Error]', err);
    return c.json({ error: 'Erro interno do servidor. Tente novamente.' }, 500);
  });

  return app;
}

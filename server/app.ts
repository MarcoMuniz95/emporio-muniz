import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getDb } from './db/connection.js';
import { initializeSchema } from './db/schema.js';
import { ensureSystemDefaults, seedDemoDataIfNeeded } from './db/seed.js';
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
import { HttpError } from './utils/http.js';

export function bootstrapDatabase(options?: { seedDemo?: boolean }): void {
  const db = getDb();
  initializeSchema(db);
  ensureSystemDefaults(db);
  if (options?.seedDemo !== false) {
    seedDemoDataIfNeeded(db, false);
  }
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  const uploadsDir = path.resolve(process.cwd(), 'uploads');
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  app.use('/uploads', express.static(uploadsDir));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'emporio-muniz-erp-crm', timezone: 'America/Sao_Paulo' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/suppliers', suppliersRouter);
  app.use('/api/stock', stockRouter);
  app.use('/api/validity', validityRouter);
  app.use('/api/pdv', pdvRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/purchases', purchasesRouter);
  app.use('/api/financial', financialRouter);
  app.use('/api/loyalty', loyaltyRouter);
  app.use('/api/reports', reportsRouter);

  // Unknown API routes return 404 JSON
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint não encontrado.' });
  });

  // In production, serve built Vite SPA
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Centralized error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
      return;
    }
    const message = err instanceof Error ? err.message : 'Erro interno do servidor.';
    console.error('[API Error]', err);
    res.status(500).json({ error: message });
  });

  return app;
}

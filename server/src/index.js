import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pool } from './db.js';
import authRoutes from './routes/auth.js';
import supplierRoutes from './routes/suppliers.js';
import productRoutes from './routes/products.js';
import stockRoutes from './routes/stock.js';
import billingRoutes from './routes/billing.js';
import invoiceRoutes from './routes/invoices.js';
import analyticsRoutes from './routes/analytics.js';
import { checkLowStock, startLowStockCron } from './services/alerts.js';
import { HttpError } from './utils/validate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());

  const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim());

  app.use(
    cors({
      origin: (origin, cb) => {
        // Allow requests with no origin (mobile, curl, Vercel same-origin)
        if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
        cb(null, false);
      },
      credentials: false,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res, next) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', phase: 'day1' });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/cron/low-stock', async (req, res, next) => {
    try {
      const secret = req.headers['authorization'];
      if (!process.env.CRON_SECRET || secret !== `Bearer ${process.env.CRON_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const lowStockItems = await checkLowStock();
      return res.json({
        ok: true,
        lowStockCount: lowStockItems.length,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      return next(err);
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/suppliers', supplierRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/stock', stockRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/invoices', invoiceRoutes);
  app.use('/api/analytics', analyticsRoutes);

  // 404 handler for unknown API routes
  app.use((_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));

  // Centralized error handler with consistent JSON + safe PG error mapping
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({
        error: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'A record with this unique value already exists' });
    }
    if (err?.code === '23503') {
      return res.status(400).json({ error: 'Referenced record does not exist' });
    }
    if (err?.code === '23514' || err?.code === '22P02') {
      return res.status(400).json({ error: 'Invalid value for database constraint' });
    }
    console.error('[server error]', err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const app = createApp();
  const port = Number(process.env.PORT) || 4000;
  startLowStockCron();
  app.listen(port, () => {
    console.log(`StockPulse API listening on http://localhost:${port}`);
  });
}

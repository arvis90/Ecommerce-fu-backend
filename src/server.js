import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { config, assertConfig } from './config.js';
import { connectDb, isDbUp } from './lib/db.js';
import { uploadDir } from './middleware/upload.js';
import { notFoundHandler, errorHandler } from './middleware/error.js';
import catalogRoutes from './routes/catalog.js';
import authRoutes from './routes/auth.js';
import orderRoutes from './routes/orders.js';
import adminRoutes from './routes/admin.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
      cb(new Error(`Origine non autorisée par CORS : ${origin}`));
    },
  }));
  app.use(express.json({ limit: '1mb' }));
  if (config.nodeEnv !== 'test') app.use(morgan(config.nodeEnv === 'production' ? 'combined' : 'dev'));

  // Images uploadées depuis l'admin
  app.use('/uploads', express.static(uploadDir, { maxAge: '30d' }));

  app.get('/api/health', (_req, res) => {
    const up = isDbUp();
    res.status(up ? 200 : 503).json({ status: up ? 'ok' : 'degraded', database: up ? 'ok' : 'unreachable' });
  });

  app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
  app.use('/api', catalogRoutes);
  app.use('/api', authRoutes);
  app.use('/api', orderRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export async function start() {
  assertConfig();
  await connectDb(config.mongoUri);
  console.log('✅ MongoDB connecté');
  const server = createApp().listen(config.port, () => {
    console.log(`✅ API démarrée sur http://localhost:${config.port}/api`);
  });
  const shutdown = async () => {
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

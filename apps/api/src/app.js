import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { env, isTest } from './config/env.js';
import { logger } from './config/logger.js';
import { openApiSpec } from './config/swagger.js';
import { isDatabaseReady } from './config/database.js';
import { isRedisReady } from './infrastructure/redis/client.js';
import { requestId } from './middleware/requestId.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { userRoutes } from './modules/users/user.routes.js';
import { customerRoutes } from './modules/customers/customer.routes.js';
import { restaurantRoutes } from './modules/restaurants/restaurant.routes.js';
import { orderRoutes } from './modules/orders/order.routes.js';
import { paymentRoutes } from './modules/payments/payment.routes.js';
import { riderRoutes } from './modules/riders/rider.routes.js';
import { analyticsRoutes } from './modules/analytics/analytics.routes.js';
import { supportRoutes } from './modules/support/support.routes.js';
import { evalRoutes } from './modules/eval/eval.routes.js';

function resolveTrustProxy(val) {
  if (val === 'false' || val === '0') return false;
  if (val === 'true') return true;
  if (/^\d+$/.test(val)) return Number(val);
  return val.includes(',') ? val.split(',').map((s) => s.trim()) : val;
}

export function createApp() {
  const app = express();

  app.set('trust proxy', resolveTrustProxy(env.TRUST_PROXY));
  app.use(requestId);
  app.use(helmet({ contentSecurityPolicy: false }));

  const corsOrigin = env.CORS_ORIGINS === '*' ? '*' : env.CORS_ORIGINS.split(',').map((s) => s.trim());
  // Never combine wildcard origin ('*') with credentials: true.
  app.use(cors({ origin: corsOrigin, credentials: corsOrigin !== '*' }));

  if (!isTest) {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => req.id,
        customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      }),
    );
  }

  app.use(
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      limit: env.RATE_LIMIT_MAX,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      skip: () => isTest,
    }),
  );

  // Preserve exact raw body for HMAC-SHA256 webhook verification.
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'tomato-live-api', uptime_sec: Math.round(process.uptime()) });
  });

  app.get('/ready', async (_req, res) => {
    const [mongo, redis] = await Promise.all([Promise.resolve(isDatabaseReady()), isRedisReady()]);
    const ready = mongo && redis;
    res.status(ready ? 200 : 503).json({ ready, checks: { mongodb: mongo, redis } });
  });

  app.get('/docs.json', (_req, res) => res.json(openApiSpec));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, { explorer: true }));

  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/restaurants', restaurantRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/riders', riderRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/support', supportRoutes);
  app.use('/api/eval', evalRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

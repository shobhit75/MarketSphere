import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../database/types.js';
import { DomainError } from '../inventory/reservations.js';
import { createProcessingClient, ProcessingServiceError, type ProcessingClient } from '../processing/client.js';
import { assertAuthenticationConfiguration, authenticate, bootstrapClerkCustomer, requireRoles } from './middleware/auth.js';
import { catalogRouter } from './routes/catalog.js';
import { cartRouter } from './routes/cart.js';
import { checkoutRouter } from './routes/checkout.js';
import { ordersRouter } from './routes/orders.js';
import { sellerRouter } from './routes/seller.js';
import { paymentRouter } from './routes/payments.js';
import { processSandboxPaymentWebhook } from '../payments/payment-service.js';

export function createApp(db: Kysely<Database>, processing: ProcessingClient = createProcessingClient()) {
  if (process.env.NODE_ENV === 'production') assertAuthenticationConfiguration();
  const app = express();
  const allowedOrigins = (process.env.FRONTEND_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: allowedOrigins, credentials: true }));

  app.use((req, res, next) => {
    const suppliedId = req.header('x-request-id');
    const requestId =
      suppliedId && /^[A-Za-z0-9._-]{1,100}$/.test(suppliedId) ? suppliedId : randomUUID();

    res.locals.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    const startedAt = Date.now();

    res.on('finish', () => {
      console.log(JSON.stringify({
        level: 'info',
        event: 'http_request',
        requestId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
      }));
    });

    next();
  });

  // Signed callbacks must be checked against the exact raw request bytes.
  app.post(
    '/api/v1/webhooks/sandbox-payments',
    express.raw({ type: 'application/json', limit: '64kb' }),
    async (req, res) => {
      const result = await processSandboxPaymentWebhook(
        db,
        req.body as Buffer,
        req.header('x-payment-signature'),
        process.env.PAYMENT_WEBHOOK_SECRET ?? '',
      );
      res.status(200).json({ data: result });
    },
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/v1/health/live', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'marketsphere-api',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/health/ready', async (_req, res) => {
    try {
      await sql`select 1`.execute(db);
      res.status(200).json({
        status: 'ok',
        service: 'marketsphere-api',
        dependencies: { postgres: 'ok' },
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'not_ready',
        service: 'marketsphere-api',
        dependencies: { postgres: 'unavailable' },
        requestId: res.locals.requestId,
      });
    }
  });

  app.post('/api/v1/auth/bootstrap', bootstrapClerkCustomer(db));

  app.get('/api/v1/auth/me', authenticate(db), (_req, res) => {
    const principal = res.locals.authPrincipal;
    res.status(200).json({
      data: {
        subject: principal.subject,
        role: principal.role,
        customerId: principal.customerId,
        sellerId: principal.sellerId,
        authMethod: principal.authMethod,
      },
    });
  });

  app.get('/api/v1', (_req, res) => {
    res.status(200).json({
      name: 'MarketSphere API',
      version: 'v1',
      status: 'active',
    });
  });

  app.use('/api/v1/catalog', catalogRouter(db, processing));
  app.use('/api/v1/cart', authenticate(db), requireRoles('customer'), cartRouter(db));
  app.use('/api/v1/checkout', authenticate(db), requireRoles('customer'), checkoutRouter(db, processing));
  app.use('/api/v1/orders', authenticate(db), requireRoles('customer'), ordersRouter(db));
  app.use('/api/v1', paymentRouter(db));
  app.use('/api/v1/seller', authenticate(db), requireRoles('seller'), sellerRouter(db));

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
        requestId: res.locals.requestId,
      },
    });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const isInvalidJson = error instanceof SyntaxError && 'body' in error;
    const domainError = error instanceof DomainError ? error : undefined;
    const processingError = error instanceof ProcessingServiceError ? error : undefined;
    const conflictCodes = new Set([
      'INSUFFICIENT_STOCK',
      'IDEMPOTENCY_CONFLICT',
      'CART_NOT_ACTIVE',
      'CART_EMPTY',
      'ITEM_NOT_SELLABLE',
      'MIXED_CURRENCY',
      'CART_ALREADY_CHECKED_OUT',
      'SKU_CODE_TAKEN',
      'INVENTORY_LIMIT_REACHED',
      'PAYMENT_STATE_CONFLICT',
      'RETURN_STATE_CONFLICT',
      'RETURN_QUANTITY_EXCEEDED',
      'RETURN_SELLER_OWNERSHIP',
      'RESERVATION_EXPIRED',
      'INVENTORY_INVARIANT_FAILED',
    ]);
    const statusCode = isInvalidJson
      ? 400
      : processingError
        ? processingError.statusCode
        : domainError
          ? (conflictCodes.has(domainError.code) ? 409 : ['RESERVATION_NOT_FOUND', 'SELLER_RESOURCE_NOT_FOUND', 'WAREHOUSE_NOT_FOUND', 'PAYMENT_NOT_FOUND', 'ORDER_NOT_FOUND', 'RETURN_NOT_FOUND'].includes(domainError.code) ? 404
            : domainError.code === 'INVALID_WEBHOOK_SIGNATURE' ? 401
            : domainError.code === 'PAYMENT_WEBHOOK_NOT_CONFIGURED' ? 503
            : 400)
          : 500;

    if (!isInvalidJson && !domainError && !processingError) {
      console.error(JSON.stringify({
        level: 'error',
        event: 'request_failed',
        requestId: res.locals.requestId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      }));
    }

    res.status(statusCode).json({
      error: {
        code: isInvalidJson ? 'INVALID_JSON' : processingError?.code ?? domainError?.code ?? 'INTERNAL_SERVER_ERROR',
        message: isInvalidJson
          ? 'Request body must contain valid JSON.'
          : processingError?.message ?? domainError?.message ?? 'An unexpected error occurred.',
        requestId: res.locals.requestId,
      },
    });
  };

  app.use(errorHandler);
  return app;
}

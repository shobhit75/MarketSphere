import { Router, type Response } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { InvalidRequestError } from '../../inventory/reservations.js';
import { authenticate, requireRoles } from '../middleware/auth.js';
import {
  createSandboxPaymentIntent,
  createSandboxRefundIntent,
  simulateSandboxPayment,
  type SandboxPaymentOutcome,
} from '../../payments/payment-service.js';

function positiveId(value: string, label: string): string {
  if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9_223_372_036_854_775_807n) {
    throw new InvalidRequestError(label + ' must be a positive database ID');
  }
  return value;
}

function sandboxEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.PAYMENT_SANDBOX_ENABLED === 'true';
}

function notEnabled(res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Sandbox payment simulation is not enabled.',
      requestId: res.locals.requestId,
    },
  });
}

export function paymentRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.post('/orders/:orderId/payment-intents', authenticate(db), requireRoles('customer'), async (req, res) => {
    if (!sandboxEnabled()) {
      notEnabled(res);
      return;
    }

    const orderId = positiveId(String(req.params.orderId ?? ''), 'orderId');
    const idempotencyKey = req.header('idempotency-key');
    if (!idempotencyKey) throw new InvalidRequestError('Idempotency-Key header is required');

    const result = await createSandboxPaymentIntent(
      db,
      String(res.locals.customerId),
      orderId,
      idempotencyKey,
    );
    res.status(result.replayed ? 200 : 201).json({ data: result });
  });

  router.post('/returns/:returnId/refund-intents', authenticate(db), requireRoles('customer'), async (req, res) => {
    if (!sandboxEnabled()) {
      notEnabled(res);
      return;
    }
    const returnId = positiveId(String(req.params.returnId ?? ''), 'returnId');
    const idempotencyKey = req.header('idempotency-key');
    if (!idempotencyKey) throw new InvalidRequestError('Idempotency-Key header is required');
    const result = await createSandboxRefundIntent(
      db,
      String(res.locals.customerId),
      returnId,
      idempotencyKey,
    );
    res.status(result.replayed ? 200 : 201).json({ data: result });
  });

  router.post('/payments/:paymentId/sandbox-complete', authenticate(db), requireRoles('customer'), async (req, res) => {
    if (!sandboxEnabled()) {
      notEnabled(res);
      return;
    }

    const paymentId = positiveId(String(req.params.paymentId ?? ''), 'paymentId');
    const status = (req.body as { status?: unknown } | undefined)?.status;
    if (status !== 'succeeded' && status !== 'failed') {
      throw new InvalidRequestError('status must be succeeded or failed');
    }

    const result = await simulateSandboxPayment(
      db,
      String(res.locals.customerId),
      paymentId,
      status as SandboxPaymentOutcome,
      process.env.PAYMENT_WEBHOOK_SECRET ?? '',
    );
    res.status(200).json({ data: result });
  });

  return router;
}

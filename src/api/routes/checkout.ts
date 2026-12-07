import { Router } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { checkoutCart } from '../../checkout/checkout.js';
import { InvalidRequestError } from '../../inventory/reservations.js';

export function checkoutRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.post('/', async (req, res) => {
    const idempotencyKey = req.header('idempotency-key');
    const cartId = (req.body as { cartId?: unknown } | undefined)?.cartId;

    if (typeof cartId !== 'string' || !/^[1-9]\d{0,18}$/.test(cartId)) {
      throw new InvalidRequestError('cartId must be a positive database ID');
    }
    if (!idempotencyKey) {
      throw new InvalidRequestError('Idempotency-Key header is required');
    }

    const result = await checkoutCart(db, {
      customerId: String(res.locals.customerId),
      cartId,
      idempotencyKey,
    });

    res.status(result.replayed ? 200 : 201).json({ data: result });
  });

  return router;
}

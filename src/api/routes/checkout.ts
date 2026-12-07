import { Router } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { checkoutCart } from '../../checkout/checkout.js';
import { getActiveCart } from '../../cart/cart.js';
import { InvalidRequestError } from '../../inventory/reservations.js';
import {
  ProcessingServiceError,
  type ProcessingClient,
} from '../../processing/client.js';

function safeMinor(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new ProcessingServiceError(
      'PROCESSING_INPUT_OUT_OF_RANGE',
      422,
      'A cart price is outside the supported processing range.',
    );
  }
  return parsed;
}

export function checkoutRouter(db: Kysely<Database>, processing: ProcessingClient): Router {
  const router = Router();

  router.post('/quote', async (_req, res) => {
    const cart = await getActiveCart(db, String(res.locals.customerId));
    if (!cart || cart.items.length === 0) {
      throw new InvalidRequestError('Add at least one item to the active cart before requesting a quote');
    }

    const currency = cart.items[0]!.currency.trim();
    if (cart.items.some((item) => item.currency.trim() !== currency)) {
      throw new InvalidRequestError('All cart items must use the same currency to calculate a quote');
    }

    const quote = await processing.quote({
      currency,
      lines: cart.items.map((item) => ({
        sku_id: item.skuId,
        unit_price_minor: safeMinor(item.unitPriceMinor),
        quantity: item.quantity,
      })),
      // No client-controlled discount or shipping amount is accepted here.
      discount_bps: 0,
      shipping_minor: 0,
    });

    res.status(200).json({ data: quote });
  });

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

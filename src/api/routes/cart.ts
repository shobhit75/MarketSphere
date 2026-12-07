import { Router, type Response } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { getActiveCart, putCartItem, removeCartItem } from '../../cart/cart.js';
import { InvalidRequestError } from '../../inventory/reservations.js';

function customerId(res: Response): string {
  return String(res.locals.customerId);
}

export function cartRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const cart = await getActiveCart(db, customerId(res));
    res.status(200).json({ data: cart ?? { id: null, status: 'empty', items: [] } });
  });

  router.put('/items', async (req, res) => {
    const body = req.body as { skuId?: unknown; quantity?: unknown };
    if (typeof body?.skuId !== 'string' || !/^[1-9]\d{0,18}$/.test(body.skuId)) {
      throw new InvalidRequestError('skuId must be a positive database ID');
    }
    if (!Number.isSafeInteger(body.quantity) || Number(body.quantity) < 1 || Number(body.quantity) > 1000) {
      throw new InvalidRequestError('quantity must be a whole number between 1 and 1000');
    }

    const cart = await putCartItem(db, customerId(res), body.skuId, Number(body.quantity));
    res.status(200).json({ data: cart });
  });

  router.delete('/items/:skuId', async (req, res) => {
    if (!/^[1-9]\d{0,18}$/.test(req.params.skuId)) {
      throw new InvalidRequestError('skuId must be a positive database ID');
    }
    const cart = await removeCartItem(db, customerId(res), req.params.skuId);
    res.status(200).json({ data: cart ?? { id: null, status: 'empty', items: [] } });
  });

  return router;
}

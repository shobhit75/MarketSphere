import type { RequestHandler } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/types.js';

export function requireSeller(db: Kysely<Database>): RequestHandler {
  return async (req, res, next) => {
    const demoEnabled =
      process.env.NODE_ENV !== 'production' && process.env.DEMO_AUTH_ENABLED === 'true';

    if (!demoEnabled) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Seller authentication is required.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }

    const sellerId = req.header('x-demo-seller-id');
    if (!sellerId || !/^[1-9]\d{0,18}$/.test(sellerId) || BigInt(sellerId) > 9_223_372_036_854_775_807n) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Supply a valid X-Demo-Seller-ID for local development.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }

    const seller = await db
      .selectFrom('sellers')
      .select(['id', 'status'])
      .where('id', '=', sellerId)
      .executeTakeFirst();

    if (!seller) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Seller identity was not found.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }

    if (seller.status !== 'active') {
      res.status(403).json({
        error: {
          code: 'SELLER_NOT_ACTIVE',
          message: 'This seller account is not active.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }

    res.locals.sellerId = seller.id;
    next();
  };
}

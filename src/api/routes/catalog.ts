import { Router } from 'express';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { InvalidRequestError } from '../../inventory/reservations.js';

function parsePositiveInt(value: unknown, fallback: number, maximum: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new InvalidRequestError('Pagination values must be positive integers within the allowed range');
  }
  return parsed;
}

const productQuery = (db: Kysely<Database>) =>
  db
    .selectFrom('products')
    .innerJoin('sellers', 'sellers.id', 'products.seller_id')
    .innerJoin('skus', 'skus.product_id', 'products.id')
    .leftJoin('inventory', 'inventory.sku_id', 'skus.id')
    .select([
      'products.id as productId',
      'products.name as productName',
      'products.description as description',
      'products.category as category',
      'products.seller_id as sellerId',
      'skus.id as skuId',
      'skus.sku_code as skuCode',
      'skus.attributes as attributes',
      'skus.price_minor as priceMinor',
      'skus.currency as currency',
      sql<number>`coalesce(sum(inventory.on_hand - inventory.reserved), 0)::integer`.as('availableQuantity'),
    ])
    .where('products.status', '=', 'active')
    .where('sellers.status', '=', 'active')
    .where('skus.status', '=', 'active')
    .groupBy([
      'products.id',
      'products.name',
      'products.description',
      'products.category',
      'products.seller_id',
      'skus.id',
      'skus.sku_code',
      'skus.attributes',
      'skus.price_minor',
      'skus.currency',
    ]);

export function catalogRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.get('/products', async (req, res) => {
    const limit = parsePositiveInt(req.query.limit, 20, 100);
    const page = parsePositiveInt(req.query.page, 1, 1_000_000);
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 80) : '';

    let query = productQuery(db);
    if (search) query = query.where('products.name', 'ilike', '%' + search + '%');
    if (category) query = query.where('products.category', '=', category);

    const rows = await query
      .orderBy('products.id')
      .orderBy('skus.id')
      .limit(limit)
      .offset((page - 1) * limit)
      .execute();

    res.status(200).json({
      data: rows,
      pagination: { page, limit, returned: rows.length },
    });
  });

  router.get('/products/:productId', async (req, res) => {
    if (!/^[1-9]\d{0,18}$/.test(req.params.productId)) {
      throw new InvalidRequestError('productId must be a positive database ID');
    }
    const rows = await productQuery(db)
      .where('products.id', '=', req.params.productId)
      .orderBy('skus.id')
      .execute();

    if (rows.length === 0) {
      res.status(404).json({
        error: {
          code: 'PRODUCT_NOT_FOUND',
          message: 'Product was not found.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }
    res.status(200).json({ data: rows });
  });

  return router;
}

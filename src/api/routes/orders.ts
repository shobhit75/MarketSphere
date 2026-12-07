import { Router } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { InvalidRequestError } from '../../inventory/reservations.js';

export function ordersRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.get('/:orderId', async (req, res) => {
    if (!/^[1-9]\d{0,18}$/.test(req.params.orderId)) {
      throw new InvalidRequestError('orderId must be a positive database ID');
    }

    const order = await db
      .selectFrom('orders')
      .select(['id', 'status', 'currency', 'total_minor', 'created_at'])
      .where('id', '=', req.params.orderId)
      .where('customer_id', '=', String(res.locals.customerId))
      .executeTakeFirst();

    if (!order) {
      res.status(404).json({
        error: {
          code: 'ORDER_NOT_FOUND',
          message: 'Order was not found.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }

    const items = await db
      .selectFrom('order_items')
      .innerJoin('skus', 'skus.id', 'order_items.sku_id')
      .innerJoin('products', 'products.id', 'skus.product_id')
      .select([
        'order_items.sku_id as skuId',
        'order_items.seller_id as sellerId',
        'order_items.warehouse_id as warehouseId',
        'order_items.quantity as quantity',
        'order_items.unit_price_minor as unitPriceMinor',
        'order_items.line_total_minor as lineTotalMinor',
        'products.name as productName',
        'skus.sku_code as skuCode',
      ])
      .where('order_items.order_id', '=', order.id)
      .execute();

    res.status(200).json({ data: { ...order, items } });
  });

  return router;
}

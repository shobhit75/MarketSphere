import { Router } from 'express';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import { InvalidRequestError } from '../../inventory/reservations.js';
import {
  listCustomerReturns,
  requestCustomerReturn,
} from '../../returns/return-service.js';

function parsePage(value: unknown, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new InvalidRequestError('Pagination values must be positive integers within the allowed range');
  }
  return parsed;
}

export function ordersRouter(db: Kysely<Database>): Router {
  const router = Router();

  // Customer-scoped order history. Ownership is part of the SQL predicate,
  // not a frontend filter, so one customer cannot enumerate another's orders.
  router.get('/', async (req, res) => {
    const limit = parsePage(req.query.limit, 20, 100);
    const page = parsePage(req.query.page, 1, 1_000_000);
    const customerId = String(res.locals.customerId);

    const rows = await db
      .selectFrom('orders')
      .leftJoin('order_items', 'order_items.order_id', 'orders.id')
      .select([
        'orders.id as id',
        'orders.status as status',
        'orders.currency as currency',
        'orders.total_minor as totalMinor',
        'orders.created_at as createdAt',
        sql<number>`count(order_items.id)::integer`.as('itemCount'),
      ])
      .where('orders.customer_id', '=', customerId)
      .groupBy([
        'orders.id',
        'orders.status',
        'orders.currency',
        'orders.total_minor',
        'orders.created_at',
      ])
      .orderBy('orders.created_at', 'desc')
      .orderBy('orders.id', 'desc')
      .limit(limit)
      .offset((page - 1) * limit)
      .execute();

    res.status(200).json({
      data: rows,
      pagination: { page, limit, returned: rows.length },
    });
  });

  router.get('/:orderId/returns', async (req, res) => {
    const orderId = String(req.params.orderId ?? '');
    const returns = await listCustomerReturns(db, String(res.locals.customerId), orderId);
    res.status(200).json({ data: returns });
  });

  router.post('/:orderId/returns', async (req, res) => {
    const orderId = String(req.params.orderId ?? '');
    const result = await requestCustomerReturn(
      db,
      String(res.locals.customerId),
      orderId,
      req.body,
    );
    res.status(result.replayed ? 200 : 201).json({ data: result.data, replayed: result.replayed });
  });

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
        'order_items.id as orderItemId',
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

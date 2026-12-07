import { Router } from 'express';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/types.js';
import {
  addSellerSku,
  createSellerProduct,
  listSellerProducts,
  receiveSellerStock,
  updateSellerProduct,
} from '../../seller/catalog.js';
import { InvalidRequestError } from '../../inventory/reservations.js';
import {
  listSellerReturns,
  receiveSellerReturn,
  reviewSellerReturn,
} from '../../returns/return-service.js';

function positiveId(value: string, label: string): string {
  if (!/^[1-9]\d{0,18}$/.test(value)) {
    throw new InvalidRequestError(label + ' must be a positive database ID');
  }
  return value;
}

export function sellerRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.get('/returns', async (_req, res) => {
    const returns = await listSellerReturns(db, String(res.locals.sellerId));
    res.status(200).json({ data: returns });
  });

  router.post('/returns/:returnId/review', async (req, res) => {
    const returnId = String(req.params.returnId ?? '');
    positiveId(returnId, 'returnId');
    const result = await reviewSellerReturn(
      db,
      String(res.locals.sellerId),
      returnId,
      (req.body as { decision?: unknown } | undefined)?.decision,
    );
    res.status(200).json({ data: result.data, replayed: result.replayed });
  });

  router.post('/returns/:returnId/receive', async (req, res) => {
    const returnId = String(req.params.returnId ?? '');
    positiveId(returnId, 'returnId');
    const result = await receiveSellerReturn(
      db,
      String(res.locals.sellerId),
      returnId,
      (req.body as { restock?: unknown } | undefined)?.restock,
    );
    res.status(200).json({ data: result.data, replayed: result.replayed });
  });

  router.get('/warehouses', async (_req, res) => {
    const warehouses = await db
      .selectFrom('warehouses')
      .select(['id', 'code', 'name', 'city'])
      .orderBy('name')
      .execute();
    res.status(200).json({ data: warehouses });
  });

  router.get('/products', async (_req, res) => {
    const products = await listSellerProducts(db, String(res.locals.sellerId));
    res.status(200).json({ data: products });
  });

  router.post('/products', async (req, res) => {
    const product = await createSellerProduct(db, String(res.locals.sellerId), req.body);
    res.status(201).json({ data: product });
  });

  router.patch('/products/:productId', async (req, res) => {
    const productId = positiveId(req.params.productId, 'productId');
    const product = await updateSellerProduct(db, String(res.locals.sellerId), productId, req.body);
    res.status(200).json({ data: product });
  });

  router.post('/products/:productId/skus', async (req, res) => {
    const productId = positiveId(req.params.productId, 'productId');
    const product = await addSellerSku(db, String(res.locals.sellerId), productId, req.body);
    res.status(201).json({ data: product });
  });

  router.post('/skus/:skuId/stock-receipts', async (req, res) => {
    const skuId = positiveId(req.params.skuId, 'skuId');
    const result = await receiveSellerStock(
      db,
      String(res.locals.sellerId),
      skuId,
      req.body,
      req.header('idempotency-key'),
    );
    res.status(result.replayed ? 200 : 201).json({ data: result });
  });

  return router;
}

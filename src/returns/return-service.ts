import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database, ReturnStatus } from '../database/types.js';
import { DomainError, InvalidRequestError } from '../inventory/reservations.js';

const MAX_BIGINT = 9_223_372_036_854_775_807n;
const MAX_RETURN_QUANTITY = 10_000;

type DbExecutor = Kysely<Database> | Transaction<Database>;

export class ReturnNotFoundError extends DomainError {
  constructor() {
    super('Return was not found.', 'RETURN_NOT_FOUND');
  }
}

export class ReturnStateConflictError extends DomainError {
  constructor(message = 'The return is no longer in a state that allows this action.') {
    super(message, 'RETURN_STATE_CONFLICT');
  }
}

export class ReturnQuantityExceededError extends DomainError {
  constructor() {
    super('The requested return quantity exceeds the remaining returnable quantity.', 'RETURN_QUANTITY_EXCEEDED');
  }
}

export class ReturnSellerOwnershipError extends DomainError {
  constructor() {
    super('The return contains items that do not belong to this seller.', 'RETURN_SELLER_OWNERSHIP');
  }
}

export class ReturnOrderNotFoundError extends DomainError {
  constructor() {
    super('Order was not found.', 'ORDER_NOT_FOUND');
  }
}

export interface ReturnRequestLine {
  orderItemId: string;
  quantity: number;
}

export interface ReturnItemView {
  id: string;
  orderItemId: string;
  skuId: string;
  skuCode: string;
  productName: string;
  sellerId: string;
  warehouseId: string;
  quantity: number;
  restock: boolean;
  unitPriceMinor: string;
  lineTotalMinor: string;
}

export interface ReturnView {
  id: string;
  orderId: string;
  status: ReturnStatus;
  reason: string | null;
  createdAt: Date;
  sellerId: string;
  items: ReturnItemView[];
}

export interface ReturnMutationResult {
  data: ReturnView;
  replayed: boolean;
}

function asObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidRequestError('Request body must be a JSON object');
  }
  return value as Record<string, unknown>;
}

function positiveId(value: unknown, label: string): string {
  const id = String(value ?? '');
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > MAX_BIGINT) {
    throw new InvalidRequestError(label + ' must be a positive database ID');
  }
  return id;
}

function parseRequest(input: unknown): { reason: string | null; items: ReturnRequestLine[] } {
  const body = asObject(input);
  let reason: string | null = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== 'string' || body.reason.trim().length > 500) {
      throw new InvalidRequestError('reason must be text containing at most 500 characters');
    }
    reason = body.reason.trim() || null;
  }

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) {
    throw new InvalidRequestError('items must contain between 1 and 20 order lines');
  }

  const seen = new Set<string>();
  const items = body.items.map((entry, index) => {
    const line = asObject(entry);
    const orderItemId = positiveId(line.orderItemId, 'items[' + index + '].orderItemId');
    if (seen.has(orderItemId)) {
      throw new InvalidRequestError('Each order item may appear only once in a return request');
    }
    seen.add(orderItemId);

    if (
      !Number.isSafeInteger(line.quantity) ||
      Number(line.quantity) < 1 ||
      Number(line.quantity) > MAX_RETURN_QUANTITY
    ) {
      throw new InvalidRequestError('return quantity must be a whole number between 1 and 10000');
    }
    return { orderItemId, quantity: Number(line.quantity) };
  });

  return { reason, items };
}

async function getReturnView(db: DbExecutor, returnId: string): Promise<ReturnView | null> {
  const rows = await db
    .selectFrom('returns')
    .innerJoin('return_items', 'return_items.return_id', 'returns.id')
    .innerJoin('order_items', 'order_items.id', 'return_items.order_item_id')
    .innerJoin('skus', 'skus.id', 'order_items.sku_id')
    .innerJoin('products', 'products.id', 'skus.product_id')
    .select([
      'returns.id as id',
      'returns.order_id as orderId',
      'returns.status as status',
      'returns.reason as reason',
      'returns.created_at as createdAt',
      'return_items.id as returnItemId',
      'return_items.order_item_id as orderItemId',
      'return_items.quantity as quantity',
      'return_items.restock as restock',
      'order_items.sku_id as skuId',
      'order_items.seller_id as sellerId',
      'order_items.warehouse_id as warehouseId',
      'order_items.unit_price_minor as unitPriceMinor',
      'order_items.line_total_minor as lineTotalMinor',
      'skus.sku_code as skuCode',
      'products.name as productName',
    ])
    .where('returns.id', '=', returnId)
    .orderBy('return_items.id')
    .execute();

  if (!rows.length) return null;
  const sellerIds = new Set(rows.map((row) => row.sellerId));
  return {
    id: rows[0]!.id,
    orderId: rows[0]!.orderId,
    status: rows[0]!.status,
    reason: rows[0]!.reason,
    createdAt: rows[0]!.createdAt,
    sellerId: sellerIds.size === 1 ? rows[0]!.sellerId : '',
    items: rows.map((row) => ({
      id: row.returnItemId,
      orderItemId: row.orderItemId,
      skuId: row.skuId,
      skuCode: row.skuCode,
      productName: row.productName,
      sellerId: row.sellerId,
      warehouseId: row.warehouseId,
      quantity: row.quantity,
      restock: row.restock,
      unitPriceMinor: row.unitPriceMinor,
      lineTotalMinor: row.lineTotalMinor,
    })),
  };
}

async function assertSellerOwnsReturn(
  db: DbExecutor,
  returnId: string,
  sellerId: string,
): Promise<void> {
  const allItems = await db
    .selectFrom('return_items')
    .select('id')
    .where('return_id', '=', returnId)
    .execute();
  if (!allItems.length) throw new ReturnNotFoundError();

  const sellerItems = await db
    .selectFrom('return_items')
    .innerJoin('order_items', 'order_items.id', 'return_items.order_item_id')
    .select('return_items.id')
    .where('return_items.return_id', '=', returnId)
    .where('order_items.seller_id', '=', sellerId)
    .execute();

  if (sellerItems.length !== allItems.length) throw new ReturnSellerOwnershipError();
}

function translateReturnQuantityConstraint(error: unknown): never {
  const pgError = error as { code?: string; message?: string; constraint?: string };
  if (
    pgError.code === '23514' &&
    (pgError.message?.includes('return quantity') || pgError.constraint === 'return_items_quantity_guard')
  ) {
    throw new ReturnQuantityExceededError();
  }
  throw error;
}

export async function requestCustomerReturn(
  db: Kysely<Database>,
  customerIdInput: string,
  orderIdInput: string,
  input: unknown,
): Promise<ReturnMutationResult> {
  const customerId = positiveId(customerIdInput, 'customerId');
  const orderId = positiveId(orderIdInput, 'orderId');
  const parsed = parseRequest(input);

  try {
    return await db.transaction().execute(async (trx) => {
      const order = await trx
        .selectFrom('orders')
        .select(['id', 'status'])
        .where('id', '=', orderId)
        .where('customer_id', '=', customerId)
        .forUpdate()
        .executeTakeFirst();

      if (!order) throw new ReturnOrderNotFoundError();
      if (order.status !== 'paid' && order.status !== 'fulfilled') {
        throw new ReturnStateConflictError('Only paid or fulfilled orders can be returned.');
      }

      const itemIds = parsed.items.map((item) => item.orderItemId);
      const orderLines = await trx
        .selectFrom('order_items')
        .select(['id', 'seller_id'])
        .where('order_id', '=', orderId)
        .where('id', 'in', itemIds)
        .forUpdate()
        .execute();

      if (orderLines.length !== itemIds.length) throw new InvalidRequestError('Every orderItemId must belong to this order');

      // A return has one shared review/receipt state. Keep each request with a
      // single seller so one seller cannot approve another seller's goods.
      if (new Set(orderLines.map((line) => line.seller_id)).size !== 1) {
        throw new InvalidRequestError('Create separate return requests for items from different sellers');
      }

      const created = await trx
        .insertInto('returns')
        .values({ order_id: orderId, status: 'requested', reason: parsed.reason })
        .returning('id')
        .executeTakeFirstOrThrow();

      for (const item of parsed.items) {
        await trx
          .insertInto('return_items')
          .values({
            return_id: created.id,
            order_item_id: item.orderItemId,
            quantity: item.quantity,
            restock: false,
          })
          .execute();
      }

      const data = await getReturnView(trx, created.id);
      if (!data) throw new ReturnNotFoundError();
      return { data, replayed: false };
    });
  } catch (error) {
    translateReturnQuantityConstraint(error);
  }
}

export async function listCustomerReturns(
  db: Kysely<Database>,
  customerIdInput: string,
  orderIdInput: string,
): Promise<ReturnView[]> {
  const customerId = positiveId(customerIdInput, 'customerId');
  const orderId = positiveId(orderIdInput, 'orderId');
  const order = await db
    .selectFrom('orders')
    .select('id')
    .where('id', '=', orderId)
    .where('customer_id', '=', customerId)
    .executeTakeFirst();
  if (!order) throw new ReturnOrderNotFoundError();

  const rows = await db.selectFrom('returns').select('id').where('order_id', '=', orderId).orderBy('created_at', 'desc').execute();
  const results: ReturnView[] = [];
  for (const row of rows) {
    const data = await getReturnView(db, row.id);
    if (data) results.push(data);
  }
  return results;
}

export async function listSellerReturns(
  db: Kysely<Database>,
  sellerIdInput: string,
): Promise<ReturnView[]> {
  const sellerId = positiveId(sellerIdInput, 'sellerId');
  const rows = await db
    .selectFrom('returns')
    .innerJoin('return_items', 'return_items.return_id', 'returns.id')
    .innerJoin('order_items', 'order_items.id', 'return_items.order_item_id')
    .select('returns.id as id')
    .where('order_items.seller_id', '=', sellerId)
    .distinct()
    .orderBy('returns.id', 'desc')
    .execute();

  const results: ReturnView[] = [];
  for (const row of rows) {
    await assertSellerOwnsReturn(db, row.id, sellerId);
    const data = await getReturnView(db, row.id);
    if (data) results.push(data);
  }
  return results;
}

export async function reviewSellerReturn(
  db: Kysely<Database>,
  sellerIdInput: string,
  returnIdInput: string,
  decisionInput: unknown,
): Promise<ReturnMutationResult> {
  const sellerId = positiveId(sellerIdInput, 'sellerId');
  const returnId = positiveId(returnIdInput, 'returnId');
  if (decisionInput !== 'approved' && decisionInput !== 'rejected') {
    throw new InvalidRequestError('decision must be approved or rejected');
  }
  const decision = decisionInput;

  return db.transaction().execute(async (trx) => {
    const current = await trx
      .selectFrom('returns')
      .select(['id', 'status'])
      .where('id', '=', returnId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) throw new ReturnNotFoundError();
    await assertSellerOwnsReturn(trx, returnId, sellerId);

    if (current.status === decision) {
      const data = await getReturnView(trx, returnId);
      if (!data) throw new ReturnNotFoundError();
      return { data, replayed: true };
    }
    if (current.status !== 'requested') throw new ReturnStateConflictError();

    await trx
      .updateTable('returns')
      .set({ status: decision })
      .where('id', '=', returnId)
      .where('status', '=', 'requested')
      .execute();

    const data = await getReturnView(trx, returnId);
    if (!data) throw new ReturnNotFoundError();
    return { data, replayed: false };
  });
}

export async function receiveSellerReturn(
  db: Kysely<Database>,
  sellerIdInput: string,
  returnIdInput: string,
  restockInput: unknown,
): Promise<ReturnMutationResult> {
  const sellerId = positiveId(sellerIdInput, 'sellerId');
  const returnId = positiveId(returnIdInput, 'returnId');
  if (typeof restockInput !== 'boolean') {
    throw new InvalidRequestError('restock must be a boolean');
  }
  const restock = restockInput;

  return db.transaction().execute(async (trx) => {
    const current = await trx
      .selectFrom('returns')
      .select(['id', 'order_id', 'status'])
      .where('id', '=', returnId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) throw new ReturnNotFoundError();
    await assertSellerOwnsReturn(trx, returnId, sellerId);

    const returnItems = await trx
      .selectFrom('return_items')
      .innerJoin('order_items', 'order_items.id', 'return_items.order_item_id')
      .select([
        'return_items.id as returnItemId',
        'return_items.restock as restock',
        'order_items.sku_id as skuId',
        'order_items.warehouse_id as warehouseId',
        'order_items.quantity as orderedQuantity',
        'return_items.quantity as quantity',
      ])
      .where('return_items.return_id', '=', returnId)
      .orderBy('return_items.id')
      .execute();

    if (current.status === 'received') {
      if (returnItems.every((item) => item.restock === restock)) {
        const data = await getReturnView(trx, returnId);
        if (!data) throw new ReturnNotFoundError();
        return { data, replayed: true };
      }
      throw new ReturnStateConflictError('A received return cannot change its restock decision.');
    }
    if (current.status !== 'approved') {
      throw new ReturnStateConflictError('Only approved returns can be marked received.');
    }

    if (restock) {
      for (const item of returnItems) {
        const inventory = await trx
          .updateTable('inventory')
          .set({
            on_hand: sql<number>`on_hand + ${item.quantity}`,
            updated_at: sql<Date>`now()`,
          })
          .where('sku_id', '=', item.skuId)
          .where('warehouse_id', '=', item.warehouseId)
          .returning('sku_id')
          .executeTakeFirst();
        if (!inventory) throw new ReturnStateConflictError('The original warehouse inventory balance no longer exists.');

        await trx
          .insertInto('stock_movements')
          .values({
            sku_id: item.skuId,
            warehouse_id: item.warehouseId,
            kind: 'return_restock',
            delta_on_hand: item.quantity,
            delta_reserved: 0,
            reservation_id: null,
            order_id: current.order_id,
            note: 'seller_return_received',
            idempotency_key: 'return-restock:' + item.returnItemId,
          })
          .execute();
      }
    }

    await trx
      .updateTable('return_items')
      .set({ restock })
      .where('return_id', '=', returnId)
      .execute();

    await trx
      .updateTable('returns')
      .set({ status: 'received' })
      .where('id', '=', returnId)
      .where('status', '=', 'approved')
      .execute();

    const data = await getReturnView(trx, returnId);
    if (!data) throw new ReturnNotFoundError();
    return { data, replayed: false };
  });
}

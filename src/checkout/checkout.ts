import { createHash } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import {
  DomainError,
  IdempotencyConflictError,
  InsufficientStockError,
  InvalidRequestError,
  reserveStockInTransaction,
} from '../inventory/reservations.js';

const MAX_BIGINT = 9_223_372_036_854_775_807n;
const RESERVATION_TTL_SECONDS = 900;

export class CheckoutConflictError extends DomainError {
  constructor(code: string, message: string) {
    super(message, code);
  }
}

export interface CheckoutInput {
  customerId: string;
  cartId: string;
  idempotencyKey: string;
}

export interface CheckoutResult {
  orderId: string;
  customerId: string;
  cartId: string;
  status: string;
  currency: string;
  totalMinor: string;
  replayed: boolean;
  items: Array<{
    skuId: string;
    sellerId: string;
    warehouseId: string;
    quantity: number;
    unitPriceMinor: string;
    reservationId: string;
  }>;
}

type DbExecutor = Kysely<Database> | Transaction<Database>;

function validateInput(input: CheckoutInput): void {
  if (!/^[1-9]\d{0,18}$/.test(input.customerId) || BigInt(input.customerId) > MAX_BIGINT) {
    throw new InvalidRequestError('A valid customer identity is required');
  }
  if (!/^[1-9]\d{0,18}$/.test(input.cartId) || BigInt(input.cartId) > MAX_BIGINT) {
    throw new InvalidRequestError('cartId must be a positive database ID');
  }
  if (
    typeof input.idempotencyKey !== 'string' ||
    input.idempotencyKey.trim().length === 0 ||
    input.idempotencyKey.length > 200
  ) {
    throw new InvalidRequestError('Idempotency-Key must be a non-empty string of at most 200 characters');
  }
}

async function findExistingOrder(db: DbExecutor, input: CheckoutInput) {
  return db
    .selectFrom('orders')
    .select(['id', 'customer_id', 'checkout_cart_id', 'status', 'currency', 'total_minor'])
    .where('idempotency_key', '=', input.idempotencyKey)
    .executeTakeFirst();
}

async function readResult(
  db: DbExecutor,
  orderId: string,
  replayed: boolean,
): Promise<CheckoutResult> {
  const order = await db
    .selectFrom('orders')
    .select(['id', 'customer_id', 'checkout_cart_id', 'status', 'currency', 'total_minor'])
    .where('id', '=', orderId)
    .executeTakeFirstOrThrow();

  const items = await db
    .selectFrom('order_items')
    .innerJoin('reservations', (join) =>
      join
        .onRef('reservations.order_id', '=', 'order_items.order_id')
        .onRef('reservations.sku_id', '=', 'order_items.sku_id')
        .onRef('reservations.warehouse_id', '=', 'order_items.warehouse_id'),
    )
    .select([
      'order_items.sku_id as skuId',
      'order_items.seller_id as sellerId',
      'order_items.warehouse_id as warehouseId',
      'order_items.quantity as quantity',
      'order_items.unit_price_minor as unitPriceMinor',
      'reservations.id as reservationId',
    ])
    .where('order_items.order_id', '=', orderId)
    .orderBy('order_items.sku_id')
    .orderBy('order_items.warehouse_id')
    .execute();

  return {
    orderId: order.id,
    customerId: order.customer_id,
    cartId: order.checkout_cart_id!,
    status: order.status,
    currency: order.currency,
    totalMinor: order.total_minor,
    replayed,
    items,
  };
}

/**
 * Converts one active cart into a pending order and reserves stock.
 * The cart, order, order lines, reservations and stock-ledger movements share
 * one PostgreSQL transaction: any failed line rolls back the entire checkout.
 */
export async function checkoutCart(
  db: Kysely<Database>,
  input: CheckoutInput,
): Promise<CheckoutResult> {
  validateInput(input);

  try {
    return await db.transaction().execute(async (trx) => {
      // Fast idempotency path. Cart ID is part of this operation's identity.
      const earlier = await findExistingOrder(trx, input);
      if (earlier) {
        if (earlier.customer_id !== input.customerId || earlier.checkout_cart_id !== input.cartId) {
          throw new IdempotencyConflictError();
        }
        return readResult(trx, earlier.id, true);
      }

      const cart = await trx
        .selectFrom('carts')
        .select(['id', 'status'])
        .where('id', '=', input.cartId)
        .where('customer_id', '=', input.customerId)
        .where('status', '=', 'active')
        .forUpdate()
        .executeTakeFirst();

      if (!cart) {
        // A concurrent checkout may have converted this cart while this transaction waited.
        const concurrentOrder = await findExistingOrder(trx, input);
        if (
          concurrentOrder &&
          concurrentOrder.customer_id === input.customerId &&
          concurrentOrder.checkout_cart_id === input.cartId
        ) {
          return readResult(trx, concurrentOrder.id, true);
        }
        throw new CheckoutConflictError('CART_NOT_ACTIVE', 'Cart is not active or does not belong to this customer');
      }

      const cartLines = await trx
        .selectFrom('cart_items')
        .innerJoin('skus', 'skus.id', 'cart_items.sku_id')
        .innerJoin('products', 'products.id', 'skus.product_id')
        .innerJoin('sellers', 'sellers.id', 'skus.seller_id')
        .select([
          'skus.id as skuId',
          'skus.seller_id as sellerId',
          'skus.price_minor as unitPriceMinor',
          'skus.currency as currency',
          'skus.status as skuStatus',
          'products.status as productStatus',
          'sellers.status as sellerStatus',
          'cart_items.quantity as quantity',
        ])
        .where('cart_items.cart_id', '=', cart.id)
        .orderBy('skus.id')
        .execute();

      if (cartLines.length === 0) {
        throw new CheckoutConflictError('CART_EMPTY', 'Cart has no items to check out');
      }

      if (
        cartLines.some(
          (line) =>
            line.skuStatus !== 'active' ||
            line.productStatus !== 'active' ||
            line.sellerStatus !== 'active',
        )
      ) {
        throw new CheckoutConflictError('ITEM_NOT_SELLABLE', 'One or more cart items are no longer available');
      }

      const currencies = new Set(cartLines.map((line) => line.currency.trim()));
      if (currencies.size !== 1) {
        throw new CheckoutConflictError('MIXED_CURRENCY', 'All items in one order must use the same currency');
      }

      const currency = [...currencies][0]!;
      const total = cartLines.reduce(
        (sum, line) => sum + BigInt(line.unitPriceMinor) * BigInt(line.quantity),
        0n,
      );
      if (total < 0n || total > MAX_BIGINT) {
        throw new InvalidRequestError('Order total exceeds the supported monetary range');
      }

      const insertedOrder = await trx
        .insertInto('orders')
        .values({
          customer_id: input.customerId,
          status: 'pending',
          currency,
          discount_minor: '0',
          total_minor: total.toString(),
          idempotency_key: input.idempotencyKey,
          checkout_cart_id: cart.id,
        })
        .onConflict((oc) => oc.column('idempotency_key').doNothing())
        .returning('id')
        .executeTakeFirst();

      if (!insertedOrder) {
        const prior = await findExistingOrder(trx, input);
        if (prior && prior.customer_id === input.customerId && prior.checkout_cart_id === input.cartId) {
          return readResult(trx, prior.id, true);
        }
        throw new IdempotencyConflictError();
      }

      for (const line of cartLines) {
        let remaining = line.quantity;

        // Deterministic SKU/warehouse ordering reduces deadlock risk.
        const warehouses = await trx
          .selectFrom('inventory')
          .select(['warehouse_id', 'on_hand', 'reserved'])
          .where('sku_id', '=', line.skuId)
          .orderBy('warehouse_id')
          .execute();

        for (const warehouse of warehouses) {
          const available = warehouse.on_hand - warehouse.reserved;
          if (available <= 0 || remaining <= 0) continue;

          const allocation = Math.min(available, remaining);
          try {
            await reserveStockInTransaction(trx, {
              skuId: line.skuId,
              warehouseId: warehouse.warehouse_id,
              quantity: allocation,
              idempotencyKey: createHash('sha256')
                .update(input.idempotencyKey + ':sku:' + line.skuId + ':warehouse:' + warehouse.warehouse_id)
                .digest('hex'),
              ttlSeconds: RESERVATION_TTL_SECONDS,
              orderId: insertedOrder.id,
            });
          } catch (error) {
            // Another checkout may have depleted this warehouse after the read.
            // Try another warehouse; abort the full transaction if stock is still short.
            if (error instanceof InsufficientStockError) continue;
            throw error;
          }

          await trx
            .insertInto('order_items')
            .values({
              order_id: insertedOrder.id,
              sku_id: line.skuId,
              seller_id: line.sellerId,
              warehouse_id: warehouse.warehouse_id,
              quantity: allocation,
              unit_price_minor: line.unitPriceMinor,
            })
            .execute();

          remaining -= allocation;
        }

        if (remaining > 0) {
          throw new InsufficientStockError();
        }
      }

      await trx
        .updateTable('carts')
        .set({ status: 'converted', updated_at: sql<Date>`now()` })
        .where('id', '=', cart.id)
        .where('status', '=', 'active')
        .execute();

      return readResult(trx, insertedOrder.id, false);
    });
  } catch (error) {
    const pgError = error as { code?: string; constraint?: string };
    if (pgError.code === '23505' && pgError.constraint === 'orders_one_checkout_per_cart_uq') {
      throw new CheckoutConflictError('CART_ALREADY_CHECKED_OUT', 'Cart has already been checked out');
    }
    throw error;
  }
}

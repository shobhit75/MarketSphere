import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../../src/database/connection.js';
import type { Database } from '../../src/database/types.js';
import { checkoutCart } from '../../src/checkout/checkout.js';
import { IdempotencyConflictError, InsufficientStockError } from '../../src/inventory/reservations.js';
import { databaseUrl } from '../env.js';
import { makeCustomer, newPool, resetDatabase, seedBasics } from '../helpers.js';
import type pg from 'pg';
import type { Kysely } from 'kysely';

describe('checkout transaction', () => {
  let pool: pg.Pool;
  let db: Kysely<Database>;

  beforeAll(async () => {
    pool = newPool();
    db = createDb(databaseUrl());
  });

  beforeEach(async () => {
    await resetDatabase(pool);
  });

  afterAll(async () => {
    await db.destroy();
    await pool.end();
  });

  async function createCart(customerId: string, skuId: string, quantity: number): Promise<string> {
    const cart = await pool.query<{ id: string }>(
      `INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id`,
      [customerId],
    );
    const cartId = cart.rows[0]!.id;
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, $3)',
      [cartId, skuId, quantity],
    );
    return cartId;
  }

  it('creates one pending order and one stock reservation for an active cart', async () => {
    const fixture = await seedBasics(pool, 5);
    const cartId = await createCart(fixture.customerId, fixture.skuId, 2);

    const result = await checkoutCart(db, {
      customerId: fixture.customerId,
      cartId,
      idempotencyKey: 'checkout-success-001',
    });

    expect(result.replayed).toBe(false);
    expect(result.status).toBe('pending');
    expect(result.totalMinor).toBe('200000');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.quantity).toBe(2);

    const balance = await pool.query(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]).toMatchObject({ on_hand: 5, reserved: 2 });

    const ledger = await pool.query(
      "SELECT count(*)::int AS count FROM stock_movements WHERE kind = 'reserve' AND order_id = $1",
      [result.orderId],
    );
    expect(ledger.rows[0]!.count).toBe(1);
  });

  it('replays the same idempotency key without creating another order or reservation', async () => {
    const fixture = await seedBasics(pool, 3);
    const cartId = await createCart(fixture.customerId, fixture.skuId, 1);
    const input = {
      customerId: fixture.customerId,
      cartId,
      idempotencyKey: 'checkout-replay-001',
    };

    const first = await checkoutCart(db, input);
    const replay = await checkoutCart(db, input);

    expect(first.orderId).toBe(replay.orderId);
    expect(replay.replayed).toBe(true);

    const counts = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM orders WHERE idempotency_key = $1) AS orders,
         (SELECT count(*)::int FROM reservations WHERE order_id = $2) AS reservations,
         (SELECT count(*)::int FROM stock_movements WHERE order_id = $2 AND kind = 'reserve') AS movements`,
      [input.idempotencyKey, first.orderId],
    );
    expect(counts.rows[0]).toEqual({ orders: 1, reservations: 1, movements: 1 });
  });

  it('rolls back the order and all stock changes when inventory is insufficient', async () => {
    const fixture = await seedBasics(pool, 1);
    const cartId = await createCart(fixture.customerId, fixture.skuId, 2);

    await expect(
      checkoutCart(db, {
        customerId: fixture.customerId,
        cartId,
        idempotencyKey: 'checkout-shortage-001',
      }),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    const state = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM orders) AS orders,
         (SELECT count(*)::int FROM reservations) AS reservations,
         (SELECT reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2) AS reserved`,
      [fixture.skuId, fixture.warehouseId],
    );
    expect(state.rows[0]).toEqual({ orders: 0, reservations: 0, reserved: 0 });
  });

  it('allows only one of two customers to reserve the final unit', async () => {
    const fixture = await seedBasics(pool, 1);
    const secondCustomerId = await makeCustomer(pool, 'second-buyer@example.com');
    const firstCart = await createCart(fixture.customerId, fixture.skuId, 1);
    const secondCart = await createCart(secondCustomerId, fixture.skuId, 1);

    const results = await Promise.allSettled([
      checkoutCart(db, {
        customerId: fixture.customerId,
        cartId: firstCart,
        idempotencyKey: 'checkout-race-customer-a',
      }),
      checkoutCart(db, {
        customerId: secondCustomerId,
        cartId: secondCart,
        idempotencyKey: 'checkout-race-customer-b',
      }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find((result) => result.status === 'rejected');
    expect(failure?.status).toBe('rejected');
    if (failure?.status === 'rejected') {
      expect(failure.reason).toBeInstanceOf(InsufficientStockError);
    }

    const state = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM orders) AS orders,
         (SELECT count(*)::int FROM reservations WHERE status = 'active') AS reservations,
         (SELECT on_hand - reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2) AS available`,
      [fixture.skuId, fixture.warehouseId],
    );
    expect(state.rows[0]).toEqual({ orders: 1, reservations: 1, available: 0 });
  });

  it('rejects reuse of one idempotency key for another customer/cart', async () => {
    const fixture = await seedBasics(pool, 5);
    const otherCustomer = await makeCustomer(pool, 'other-customer@example.com');
    const cartA = await createCart(fixture.customerId, fixture.skuId, 1);
    const cartB = await createCart(otherCustomer, fixture.skuId, 1);
    const key = 'checkout-global-idempotency-key';

    await checkoutCart(db, {
      customerId: fixture.customerId,
      cartId: cartA,
      idempotencyKey: key,
    });

    await expect(
      checkoutCart(db, {
        customerId: otherCustomer,
        cartId: cartB,
        idempotencyKey: key,
      }),
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });
});

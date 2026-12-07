import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Database } from '../../src/database/types.js';
import { createDb } from '../../src/database/connection.js';
import { checkoutCart } from '../../src/checkout/checkout.js';
import {
  createSandboxPaymentIntent,
  processSandboxPaymentWebhook,
  signSandboxWebhook,
} from '../../src/payments/payment-service.js';
import {
  listCustomerReturns,
  listSellerReturns,
  receiveSellerReturn,
  requestCustomerReturn,
  ReturnOrderNotFoundError,
  ReturnQuantityExceededError,
  ReturnSellerOwnershipError,
  ReturnStateConflictError,
  reviewSellerReturn,
} from '../../src/returns/return-service.js';
import { databaseUrl } from '../env.js';
import { makeCustomer, newPool, resetDatabase, seedBasics } from '../helpers.js';

const webhookSecret = 'marketsphere_return_test_webhook_secret_32_chars_minimum';
let fixtureCounter = 0;

describe('customer returns and seller restock lifecycle', () => {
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

  async function createPaidOrder(quantity = 2) {
    fixtureCounter += 1;
    const fixture = await seedBasics(pool, 10);
    const cart = await pool.query<{ id: string }>(
      "INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id",
      [fixture.customerId],
    );
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, $3)',
      [cart.rows[0]!.id, fixture.skuId, quantity],
    );

    const order = await checkoutCart(db, {
      customerId: fixture.customerId,
      cartId: cart.rows[0]!.id,
      idempotencyKey: 'return-checkout-' + Date.now() + '-' + fixtureCounter,
    });
    const intent = await createSandboxPaymentIntent(
      db,
      fixture.customerId,
      order.orderId,
      'return-payment-intent-' + fixtureCounter,
    );

    const event = {
      eventId: 'return-payment-event-' + fixtureCounter,
      paymentId: intent.paymentId,
      providerRef: intent.providerRef,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: 'succeeded' as const,
    };
    const rawBody = Buffer.from(JSON.stringify(event), 'utf8');
    await processSandboxPaymentWebhook(
      db,
      rawBody,
      signSandboxWebhook(rawBody, webhookSecret),
      webhookSecret,
    );

    return { fixture, order };
  }

  async function requestOneReturn(customerId: string, orderId: string, orderItemId: string, quantity = 1) {
    return requestCustomerReturn(db, customerId, orderId, {
      reason: 'Item did not match the product description',
      items: [{ orderItemId, quantity }],
    });
  }

  it('allows only the owning customer to request a return for a paid order', async () => {
    const { fixture, order } = await createPaidOrder(2);
    const anotherCustomer = await makeCustomer(pool, 'returns-other@example.com');
    const item = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );

    await expect(
      requestOneReturn(anotherCustomer, order.orderId, item.rows[0]!.id, 1),
    ).rejects.toBeInstanceOf(ReturnOrderNotFoundError);

    const created = await requestOneReturn(
      fixture.customerId,
      order.orderId,
      item.rows[0]!.id,
      1,
    );

    expect(created.replayed).toBe(false);
    expect(created.data).toMatchObject({
      orderId: order.orderId,
      status: 'requested',
      reason: 'Item did not match the product description',
      sellerId: fixture.sellerId,
    });
    expect(created.data.items).toHaveLength(1);
    expect(created.data.items[0]).toMatchObject({
      orderItemId: item.rows[0]!.id,
      quantity: 1,
      restock: false,
    });

    const listed = await listCustomerReturns(db, fixture.customerId, order.orderId);
    expect(listed.map((entry) => entry.id)).toContain(created.data.id);
  });

  it('uses the database return-quantity guard across separate requests', async () => {
    const { fixture, order } = await createPaidOrder(2);
    const item = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );

    await requestOneReturn(fixture.customerId, order.orderId, item.rows[0]!.id, 2);
    await expect(
      requestOneReturn(fixture.customerId, order.orderId, item.rows[0]!.id, 1),
    ).rejects.toBeInstanceOf(ReturnQuantityExceededError);

    const rows = await pool.query<{ returned: number }>(
      `SELECT coalesce(sum(return_items.quantity), 0)::int AS returned
         FROM return_items
         JOIN returns ON returns.id = return_items.return_id
        WHERE return_items.order_item_id = $1
          AND returns.status <> 'rejected'`,
      [item.rows[0]!.id],
    );
    expect(rows.rows[0]!.returned).toBe(2);
  });

  it('requires the owning seller to approve and prevents approval by another seller', async () => {
    const { fixture, order } = await createPaidOrder(1);
    const item = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );
    const created = await requestOneReturn(
      fixture.customerId,
      order.orderId,
      item.rows[0]!.id,
      1,
    );
    const otherSeller = await pool.query<{ id: string }>(
      "INSERT INTO sellers(legal_name, email, status) VALUES ('Other Seller', 'return-other-seller@example.com', 'active') RETURNING id",
    );

    await expect(
      reviewSellerReturn(db, otherSeller.rows[0]!.id, created.data.id, 'approved'),
    ).rejects.toBeInstanceOf(ReturnSellerOwnershipError);

    const approved = await reviewSellerReturn(db, fixture.sellerId, created.data.id, 'approved');
    expect(approved.data.status).toBe('approved');
    expect(approved.replayed).toBe(false);

    const replay = await reviewSellerReturn(db, fixture.sellerId, created.data.id, 'approved');
    expect(replay.replayed).toBe(true);

    const visibleToSeller = await listSellerReturns(db, fixture.sellerId);
    expect(visibleToSeller.map((entry) => entry.id)).toContain(created.data.id);
    await expect(
      listSellerReturns(db, otherSeller.rows[0]!.id),
    ).resolves.toHaveLength(0);
  });

  it('restocks received goods into the original warehouse exactly once', async () => {
    const { fixture, order } = await createPaidOrder(2);
    const item = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );
    const created = await requestOneReturn(
      fixture.customerId,
      order.orderId,
      item.rows[0]!.id,
      1,
    );
    await reviewSellerReturn(db, fixture.sellerId, created.data.id, 'approved');

    const received = await receiveSellerReturn(db, fixture.sellerId, created.data.id, true);
    expect(received.data.status).toBe('received');
    expect(received.data.items[0]!.restock).toBe(true);
    expect(received.replayed).toBe(false);

    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    // Payment committed 2 of the initial 10; receiving 1 saleable unit restores it.
    expect(balance.rows[0]).toEqual({ on_hand: 9, reserved: 0 });

    const movements = await pool.query<{
      kind: string;
      delta_on_hand: number;
      delta_reserved: number;
      idempotency_key: string;
    }>(
      `SELECT kind, delta_on_hand, delta_reserved, idempotency_key
         FROM stock_movements
        WHERE order_id = $1 AND kind = 'return_restock'`,
      [order.orderId],
    );
    expect(movements.rows).toHaveLength(1);
    expect(movements.rows[0]).toMatchObject({
      kind: 'return_restock',
      delta_on_hand: 1,
      delta_reserved: 0,
    });
    expect(movements.rows[0]!.idempotency_key).toMatch(/^return-restock:/);

    const replay = await receiveSellerReturn(db, fixture.sellerId, created.data.id, true);
    expect(replay.replayed).toBe(true);

    const afterReplay = await pool.query<{ on_hand: number }>(
      'SELECT on_hand FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(afterReplay.rows[0]!.on_hand).toBe(9);

    const ledgerCount = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM stock_movements WHERE order_id = $1 AND kind = 'return_restock'",
      [order.orderId],
    );
    expect(ledgerCount.rows[0]!.count).toBe(1);
  });

  it('can receive without restocking and cannot change the decision afterward', async () => {
    const { fixture, order } = await createPaidOrder(1);
    const item = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );
    const created = await requestOneReturn(
      fixture.customerId,
      order.orderId,
      item.rows[0]!.id,
      1,
    );
    await reviewSellerReturn(db, fixture.sellerId, created.data.id, 'approved');

    const received = await receiveSellerReturn(db, fixture.sellerId, created.data.id, false);
    expect(received.data.status).toBe('received');
    expect(received.data.items[0]!.restock).toBe(false);

    await expect(
      receiveSellerReturn(db, fixture.sellerId, created.data.id, true),
    ).rejects.toBeInstanceOf(ReturnStateConflictError);

    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]).toEqual({ on_hand: 9, reserved: 0 });

    const ledger = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM stock_movements WHERE order_id = $1 AND kind = 'return_restock'",
      [order.orderId],
    );
    expect(ledger.rows[0]!.count).toBe(0);
  });

  it('does not allow a rejected return to be marked received', async () => {
    const { fixture, order } = await createPaidOrder(1);
    const item = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );
    const created = await requestOneReturn(
      fixture.customerId,
      order.orderId,
      item.rows[0]!.id,
      1,
    );
    await reviewSellerReturn(db, fixture.sellerId, created.data.id, 'rejected');

    await expect(
      receiveSellerReturn(db, fixture.sellerId, created.data.id, true),
    ).rejects.toBeInstanceOf(ReturnStateConflictError);

    // Rejected return quantities no longer consume the allowed return amount.
    const retry = await requestOneReturn(
      fixture.customerId,
      order.orderId,
      item.rows[0]!.id,
      1,
    );
    expect(retry.data.status).toBe('requested');
  });

  it('does not permit a return request for an order that is still pending payment', async () => {
    fixtureCounter += 1;
    const fixture = await seedBasics(pool, 3);
    const cart = await pool.query<{ id: string }>(
      "INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id",
      [fixture.customerId],
    );
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, 1)',
      [cart.rows[0]!.id, fixture.skuId],
    );
    const order = await checkoutCart(db, {
      customerId: fixture.customerId,
      cartId: cart.rows[0]!.id,
      idempotencyKey: 'return-pending-order-' + Date.now() + '-' + fixtureCounter,
    });
    const item = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );

    await expect(
      requestOneReturn(fixture.customerId, order.orderId, item.rows[0]!.id, 1),
    ).rejects.toBeInstanceOf(ReturnStateConflictError);
  });
});

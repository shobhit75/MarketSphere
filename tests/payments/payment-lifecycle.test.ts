import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Database } from '../../src/database/types.js';
import { createDb } from '../../src/database/connection.js';
import { checkoutCart } from '../../src/checkout/checkout.js';
import { expireDueReservations } from '../../src/inventory/reservation-expiry.js';
import {
  createSandboxPaymentIntent,
  PaymentSignatureError,
  processSandboxPaymentWebhook,
  signSandboxWebhook,
} from '../../src/payments/payment-service.js';
import {
  IdempotencyConflictError,
  ReservationExpiredError,
} from '../../src/inventory/reservations.js';
import { databaseUrl } from '../env.js';
import { newPool, resetDatabase, seedBasics } from '../helpers.js';

const webhookSecret = 'marketsphere_test_webhook_secret_32_chars_minimum';

describe('sandbox payment lifecycle', () => {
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

  async function createPendingOrder(quantity = 2) {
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
      idempotencyKey: 'payment-checkout-' + Date.now() + '-' + Math.random().toString(16).slice(2),
    });
    return { fixture, order };
  }

  async function createIntent(customerId: string, orderId: string, key = 'payment-intent-001') {
    return createSandboxPaymentIntent(db, customerId, orderId, key);
  }

  function makeEvent(
    intent: Awaited<ReturnType<typeof createIntent>>,
    status: 'succeeded' | 'failed' = 'succeeded',
    eventId = 'sandbox-test-event-001',
    amountMinor = intent.amountMinor,
  ) {
    const payload = {
      eventId,
      paymentId: intent.paymentId,
      providerRef: intent.providerRef,
      amountMinor,
      currency: intent.currency,
      status,
    };
    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    return { rawBody, signature: signSandboxWebhook(rawBody, webhookSecret) };
  }

  it('creates a payment intent from server-side order totals', async () => {
    const { fixture, order } = await createPendingOrder(2);
    const intent = await createIntent(fixture.customerId, order.orderId);

    expect(intent).toMatchObject({
      orderId: order.orderId,
      amountMinor: '200000',
      currency: 'INR',
      status: 'pending',
      mode: 'sandbox',
      replayed: false,
    });
    expect(intent.providerRef).toMatch(/^marketsphere_sandbox_/);

    const payment = await pool.query<{ amount_minor: string; status: string; kind: string }>(
      'SELECT amount_minor, status, kind FROM payments WHERE id = $1',
      [intent.paymentId],
    );
    expect(payment.rows[0]).toEqual({
      amount_minor: '200000',
      status: 'pending',
      kind: 'charge',
    });
  });

  it('replays the same payment intent key and rejects reuse across orders', async () => {
    const firstContext = await createPendingOrder(1);
    const first = await createIntent(firstContext.fixture.customerId, firstContext.order.orderId, 'intent-replay-key');
    const replay = await createIntent(firstContext.fixture.customerId, firstContext.order.orderId, 'intent-replay-key');

    expect(replay.paymentId).toBe(first.paymentId);
    expect(replay.replayed).toBe(true);

    const secondCart = await pool.query<{ id: string }>(
      "INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id",
      [firstContext.fixture.customerId],
    );
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, 1)',
      [secondCart.rows[0]!.id, firstContext.fixture.skuId],
    );
    const secondOrder = await checkoutCart(db, {
      customerId: firstContext.fixture.customerId,
      cartId: secondCart.rows[0]!.id,
      idempotencyKey: 'payment-checkout-second-order',
    });

    await expect(
      createIntent(firstContext.fixture.customerId, secondOrder.orderId, 'intent-replay-key'),
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it('marks the order paid and commits on-hand/reserved stock atomically', async () => {
    const { fixture, order } = await createPendingOrder(2);
    const intent = await createIntent(fixture.customerId, order.orderId);
    const event = makeEvent(intent);

    const result = await processSandboxPaymentWebhook(db, event.rawBody, event.signature, webhookSecret);

    expect(result).toMatchObject({
      duplicate: false,
      alreadyProcessed: false,
      paymentId: intent.paymentId,
      orderId: order.orderId,
      paymentStatus: 'succeeded',
      orderStatus: 'paid',
      committedReservations: 1,
      committedQuantity: 2,
    });

    const orderRow = await pool.query<{ status: string }>(
      'SELECT status FROM orders WHERE id = $1',
      [order.orderId],
    );
    expect(orderRow.rows[0]!.status).toBe('paid');

    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]).toEqual({ on_hand: 8, reserved: 0 });

    const reservation = await pool.query<{ id: string; status: string }>(
      'SELECT id, status FROM reservations WHERE order_id = $1',
      [order.orderId],
    );
    expect(reservation.rows[0]!.status).toBe('committed');

    const movements = await pool.query<{
      kind: string;
      delta_on_hand: number;
      delta_reserved: number;
      idempotency_key: string;
    }>(
      "SELECT kind, delta_on_hand, delta_reserved, idempotency_key FROM stock_movements WHERE order_id = $1 AND kind = 'commit'",
      [order.orderId],
    );
    expect(movements.rows).toEqual([{
      kind: 'commit',
      delta_on_hand: -2,
      delta_reserved: -2,
      idempotency_key: 'commit:' + reservation.rows[0]!.id,
    }]);
  });

  it('uses the electronics category commission instead of the platform default', async () => {
    const { fixture, order } = await createPendingOrder(1);
    await pool.query("UPDATE products SET category = 'electronics' WHERE id = $1", [fixture.productId]);
    await pool.query(
      `INSERT INTO commission_rules(seller_id, category, rate_bps, effective_from)
       VALUES (NULL, NULL, 1000, current_date), (NULL, 'electronics', 800, current_date)`,
    );

    const intent = await createIntent(fixture.customerId, order.orderId, 'electronics-commission-intent');
    const event = makeEvent(intent, 'succeeded', 'electronics-commission-event');
    await processSandboxPaymentWebhook(db, event.rawBody, event.signature, webhookSecret);

    const commission = await pool.query<{ rate_bps: number; amount_minor: string }>(
      "SELECT rate_bps, amount_minor FROM commissions WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1) AND kind = 'accrual'",
      [order.orderId],
    );
    expect(commission.rows).toEqual([{ rate_bps: 800, amount_minor: '8000' }]);
  });

  it('deduplicates a repeated webhook event without committing stock twice', async () => {
    const { fixture, order } = await createPendingOrder(2);
    const intent = await createIntent(fixture.customerId, order.orderId);
    const event = makeEvent(intent, 'succeeded', 'same-webhook-event');

    const first = await processSandboxPaymentWebhook(db, event.rawBody, event.signature, webhookSecret);
    const replay = await processSandboxPaymentWebhook(db, event.rawBody, event.signature, webhookSecret);

    expect(first.duplicate).toBe(false);
    expect(replay.duplicate).toBe(true);

    const commits = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM stock_movements WHERE order_id = $1 AND kind = 'commit'",
      [order.orderId],
    );
    expect(commits.rows[0]!.count).toBe(1);

    const events = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM payment_webhook_events WHERE payment_id = $1",
      [intent.paymentId],
    );
    expect(events.rows[0]!.count).toBe(1);
  });

  it('rejects an invalid signature without writing payment or event state', async () => {
    const { fixture, order } = await createPendingOrder(1);
    const intent = await createIntent(fixture.customerId, order.orderId);
    const event = makeEvent(intent);

    await expect(
      processSandboxPaymentWebhook(db, event.rawBody, 'sha256=' + '0'.repeat(64), webhookSecret),
    ).rejects.toBeInstanceOf(PaymentSignatureError);

    const payment = await pool.query<{ status: string }>(
      'SELECT status FROM payments WHERE id = $1',
      [intent.paymentId],
    );
    expect(payment.rows[0]!.status).toBe('pending');

    const eventCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payment_webhook_events WHERE payment_id = $1',
      [intent.paymentId],
    );
    expect(eventCount.rows[0]!.count).toBe(0);
  });

  it('keeps a declined payment pending at order level and leaves the hold for expiry', async () => {
    const { fixture, order } = await createPendingOrder(2);
    const intent = await createIntent(fixture.customerId, order.orderId);
    const event = makeEvent(intent, 'failed', 'payment-declined-event');

    const result = await processSandboxPaymentWebhook(db, event.rawBody, event.signature, webhookSecret);

    expect(result.paymentStatus).toBe('failed');
    expect(result.orderStatus).toBe('pending');

    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]).toEqual({ on_hand: 10, reserved: 2 });
  });

  it('rejects a late successful payment after the reservation has expired', async () => {
    const { fixture, order } = await createPendingOrder(1);
    const intent = await createIntent(fixture.customerId, order.orderId);
    await pool.query(
      "UPDATE reservations SET expires_at = now() - interval '1 second' WHERE order_id = $1",
      [order.orderId],
    );
    await expireDueReservations(db);

    const event = makeEvent(intent, 'succeeded', 'late-payment-event');
    await expect(
      processSandboxPaymentWebhook(db, event.rawBody, event.signature, webhookSecret),
    ).rejects.toBeInstanceOf(ReservationExpiredError);

    const payment = await pool.query<{ status: string }>(
      'SELECT status FROM payments WHERE id = $1',
      [intent.paymentId],
    );
    expect(payment.rows[0]!.status).toBe('pending');

    const orderRow = await pool.query<{ status: string }>(
      'SELECT status FROM orders WHERE id = $1',
      [order.orderId],
    );
    expect(orderRow.rows[0]!.status).toBe('pending');

    const events = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM payment_webhook_events WHERE payment_id = $1',
      [intent.paymentId],
    );
    expect(events.rows[0]!.count).toBe(0);
  });

  it('does not commit twice when distinct success events race for the same payment', async () => {
    const { fixture, order } = await createPendingOrder(2);
    const intent = await createIntent(fixture.customerId, order.orderId);
    const firstEvent = makeEvent(intent, 'succeeded', 'race-event-1');
    const secondEvent = makeEvent(intent, 'succeeded', 'race-event-2');

    const results = await Promise.all([
      processSandboxPaymentWebhook(db, firstEvent.rawBody, firstEvent.signature, webhookSecret),
      processSandboxPaymentWebhook(db, secondEvent.rawBody, secondEvent.signature, webhookSecret),
    ]);

    expect(results.filter((result) => !result.alreadyProcessed)).toHaveLength(1);
    const commits = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM stock_movements WHERE order_id = $1 AND kind = 'commit'",
      [order.orderId],
    );
    expect(commits.rows[0]!.count).toBe(1);
    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]).toEqual({ on_hand: 8, reserved: 0 });
  });

  it('rejects reuse of one provider event ID with a different signed payload', async () => {
    const { fixture, order } = await createPendingOrder(1);
    const intent = await createIntent(fixture.customerId, order.orderId);
    const first = makeEvent(intent, 'failed', 'provider-event-reuse');
    await processSandboxPaymentWebhook(db, first.rawBody, first.signature, webhookSecret);

    const changed = makeEvent(intent, 'succeeded', 'provider-event-reuse');
    await expect(
      processSandboxPaymentWebhook(db, changed.rawBody, changed.signature, webhookSecret),
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });
});

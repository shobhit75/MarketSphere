import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type pg from 'pg';
import { createDb } from '../../src/database/connection.js';
import { createApp } from '../../src/api/app.js';
import { checkoutCart } from '../../src/checkout/checkout.js';
import {
  createSandboxPaymentIntent,
  processSandboxPaymentWebhook,
  signSandboxWebhook,
} from '../../src/payments/payment-service.js';
import { databaseUrl } from '../env.js';
import { newPool, resetDatabase, seedBasics } from '../helpers.js';

const webhookSecret = 'marketsphere_returns_api_test_secret_32_chars_minimum';

describe('returns HTTP routes', () => {
  let pool: pg.Pool;
  let db: ReturnType<typeof createDb>;
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DEMO_AUTH_ENABLED = 'true';
    process.env.PAYMENT_SANDBOX_ENABLED = 'true';
    process.env.PAYMENT_WEBHOOK_SECRET = webhookSecret;
    pool = newPool();
    db = createDb(databaseUrl());
    server = createApp(db).listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address() as AddressInfo;
    baseUrl = 'http://127.0.0.1:' + address.port;
  });

  beforeEach(async () => {
    await resetDatabase(pool);
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await db.destroy();
    await pool.end();
  });

  async function createPaidOrder() {
    const fixture = await seedBasics(pool, 5);
    const cart = await pool.query<{ id: string }>(
      "INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id",
      [fixture.customerId],
    );
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, 2)',
      [cart.rows[0]!.id, fixture.skuId],
    );

    const order = await checkoutCart(db, {
      customerId: fixture.customerId,
      cartId: cart.rows[0]!.id,
      idempotencyKey: 'returns-http-checkout-' + Date.now(),
    });
    const intent = await createSandboxPaymentIntent(
      db,
      fixture.customerId,
      order.orderId,
      'returns-http-intent-' + Date.now(),
    );
    const event = {
      eventId: 'returns-http-event-' + Date.now(),
      paymentId: intent.paymentId,
      providerRef: intent.providerRef,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: 'succeeded' as const,
    };
    const raw = Buffer.from(JSON.stringify(event), 'utf8');
    await processSandboxPaymentWebhook(db, raw, signSandboxWebhook(raw, webhookSecret), webhookSecret);

    const orderItem = await pool.query<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = $1',
      [order.orderId],
    );
    return { fixture, order, orderItemId: orderItem.rows[0]!.id };
  }

  it('creates a customer return, exposes it to its seller, and receives/restocks it', async () => {
    const { fixture, order, orderItemId } = await createPaidOrder();
    const customerHeaders = {
      'X-Demo-Customer-ID': fixture.customerId,
      'content-type': 'application/json',
    };
    const createdResponse = await fetch(baseUrl + '/api/v1/orders/' + order.orderId + '/returns', {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({
        reason: 'Wrong colour',
        items: [{ orderItemId, quantity: 1 }],
      }),
    });

    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json();
    expect(created.data.status).toBe('requested');
    const returnId = created.data.id as string;

    const sellerHeaders = {
      'X-Demo-Seller-ID': fixture.sellerId,
      'content-type': 'application/json',
    };
    const sellerList = await fetch(baseUrl + '/api/v1/seller/returns', {
      headers: { 'X-Demo-Seller-ID': fixture.sellerId },
    });
    expect(sellerList.status).toBe(200);
    expect((await sellerList.json()).data.map((entry: { id: string }) => entry.id)).toContain(returnId);

    const review = await fetch(baseUrl + '/api/v1/seller/returns/' + returnId + '/review', {
      method: 'POST',
      headers: sellerHeaders,
      body: JSON.stringify({ decision: 'approved' }),
    });
    expect(review.status).toBe(200);
    expect((await review.json()).data.status).toBe('approved');

    const receive = await fetch(baseUrl + '/api/v1/seller/returns/' + returnId + '/receive', {
      method: 'POST',
      headers: sellerHeaders,
      body: JSON.stringify({ restock: true }),
    });
    expect(receive.status).toBe(200);
    const received = await receive.json();
    expect(received.data.status).toBe('received');
    expect(received.data.items[0].restock).toBe(true);

    const customerList = await fetch(baseUrl + '/api/v1/orders/' + order.orderId + '/returns', {
      headers: { 'X-Demo-Customer-ID': fixture.customerId },
    });
    expect(customerList.status).toBe(200);
    expect((await customerList.json()).data[0].status).toBe('received');

    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    // Two units were sold; one returned unit is received and restocked.
    expect(balance.rows[0]).toEqual({ on_hand: 4, reserved: 0 });
  });

  it('does not let another customer request a return against this order', async () => {
    const { order, orderItemId } = await createPaidOrder();
    const other = await pool.query<{ id: string }>(
      "INSERT INTO customers(email, full_name) VALUES ('not-owner@example.com', 'Not Owner') RETURNING id",
    );

    const response = await fetch(baseUrl + '/api/v1/orders/' + order.orderId + '/returns', {
      method: 'POST',
      headers: {
        'X-Demo-Customer-ID': other.rows[0]!.id,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ items: [{ orderItemId, quantity: 1 }] }),
    });
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('ORDER_NOT_FOUND');
  });
});

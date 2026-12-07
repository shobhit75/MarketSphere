import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type pg from 'pg';
import { createDb } from '../../src/database/connection.js';
import { createApp } from '../../src/api/app.js';
import { signSandboxWebhook, type SandboxWebhookEvent } from '../../src/payments/payment-service.js';
import { databaseUrl } from '../env.js';
import { newPool, resetDatabase, seedBasics } from '../helpers.js';
import { checkoutCart } from '../../src/checkout/checkout.js';

const webhookSecret = 'marketsphere_api_test_webhook_secret_32_chars_minimum';

describe('sandbox payment HTTP routes', () => {
  let pool: pg.Pool;
  let db: ReturnType<typeof createDb>;
  let server: Server;
  let baseUrl: string;

  const previous = {
    nodeEnv: process.env.NODE_ENV,
    demoAuth: process.env.DEMO_AUTH_ENABLED,
    sandbox: process.env.PAYMENT_SANDBOX_ENABLED,
    secret: process.env.PAYMENT_WEBHOOK_SECRET,
  };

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

    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.demoAuth === undefined) delete process.env.DEMO_AUTH_ENABLED;
    else process.env.DEMO_AUTH_ENABLED = previous.demoAuth;
    if (previous.sandbox === undefined) delete process.env.PAYMENT_SANDBOX_ENABLED;
    else process.env.PAYMENT_SANDBOX_ENABLED = previous.sandbox;
    if (previous.secret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = previous.secret;
  });

  async function createOrder() {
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
      idempotencyKey: 'http-payment-checkout-' + Date.now(),
    });
    return { fixture, order };
  }

  it('creates and completes a customer-scoped sandbox payment intent', async () => {
    const { fixture, order } = await createOrder();
    const headers = {
      'X-Demo-Customer-ID': fixture.customerId,
      'Idempotency-Key': 'http-payment-intent-001',
    };

    const intentResponse = await fetch(
      baseUrl + '/api/v1/orders/' + order.orderId + '/payment-intents',
      { method: 'POST', headers },
    );
    expect(intentResponse.status).toBe(201);
    const intentPayload = await intentResponse.json();
    const paymentId = intentPayload.data.paymentId as string;

    const completeResponse = await fetch(
      baseUrl + '/api/v1/payments/' + paymentId + '/sandbox-complete',
      {
        method: 'POST',
        headers: { 'X-Demo-Customer-ID': fixture.customerId, 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'succeeded' }),
      },
    );
    expect(completeResponse.status).toBe(200);
    const completed = await completeResponse.json();
    expect(completed.data).toMatchObject({
      paymentStatus: 'succeeded',
      orderStatus: 'paid',
      committedQuantity: 1,
    });
  });

  it('accepts a signed raw webhook without applying the JSON parser first', async () => {
    const { fixture, order } = await createOrder();
    const intentResponse = await fetch(
      baseUrl + '/api/v1/orders/' + order.orderId + '/payment-intents',
      {
        method: 'POST',
        headers: {
          'X-Demo-Customer-ID': fixture.customerId,
          'Idempotency-Key': 'http-payment-intent-raw-webhook',
        },
      },
    );
    expect(intentResponse.status).toBe(201);
    const intent = (await intentResponse.json()).data as {
      paymentId: string;
      providerRef: string;
      amountMinor: string;
      currency: string;
    };

    const event: SandboxWebhookEvent = {
      eventId: 'http-raw-webhook-event',
      paymentId: intent.paymentId,
      providerRef: intent.providerRef,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: 'succeeded',
    };
    const rawBody = Buffer.from(JSON.stringify(event), 'utf8');
    const response = await fetch(baseUrl + '/api/v1/webhooks/sandbox-payments', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Payment-Signature': signSandboxWebhook(rawBody, webhookSecret),
      },
      body: rawBody,
    });

    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.data).toMatchObject({
      duplicate: false,
      paymentStatus: 'succeeded',
      orderStatus: 'paid',
      committedQuantity: 1,
    });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Database } from '../../src/database/types.js';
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

const webhookSecret = 'marketsphere_seller_statement_test_secret_32_chars';

describe('seller API identity and ownership boundary', () => {
  let pool: pg.Pool;
  let db: Kysely<Database>;
  let server: Server;
  let baseUrl: string;
  const previousNodeEnv = process.env.NODE_ENV;
  const previousDemoAuth = process.env.DEMO_AUTH_ENABLED;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DEMO_AUTH_ENABLED = 'true';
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
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousDemoAuth === undefined) delete process.env.DEMO_AUTH_ENABLED;
    else process.env.DEMO_AUTH_ENABLED = previousDemoAuth;
  });


  it('shows only this seller commission accruals with currency-safe totals', async () => {
    const fixture = await seedBasics(pool, 5);
    await pool.query(
      "INSERT INTO commission_rules(seller_id, category, rate_bps, effective_from) VALUES ($1, NULL, 350, CURRENT_DATE)",
      [fixture.sellerId],
    );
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
      idempotencyKey: 'seller-statement-checkout-001',
    });
    const intent = await createSandboxPaymentIntent(
      db,
      fixture.customerId,
      order.orderId,
      'seller-statement-payment-001',
    );
    const payload = {
      eventId: 'seller-statement-event-001',
      paymentId: intent.paymentId,
      providerRef: intent.providerRef,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      status: 'succeeded' as const,
    };
    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    await processSandboxPaymentWebhook(
      db,
      rawBody,
      signSandboxWebhook(rawBody, webhookSecret),
      webhookSecret,
    );

    const response = await fetch(baseUrl + '/api/v1/seller/commissions', {
      headers: { 'X-Demo-Seller-ID': fixture.sellerId },
    });
    expect(response.status).toBe(200);
    const statement = (await response.json()).data;
    expect(statement.balances).toEqual([{
      currency: 'INR',
      accruedMinor: '7000',
      reversedMinor: '0',
      netMinor: '7000',
    }]);
    expect(statement.entries).toHaveLength(1);
    expect(statement.entries[0]).toMatchObject({
      kind: 'accrual',
      orderId: order.orderId,
      productName: 'Widget',
      baseMinor: '200000',
      rateBps: 350,
      amountMinor: '7000',
      currency: 'INR',
    });

    const other = await pool.query<{ id: string }>(
      "INSERT INTO sellers(legal_name, email, status) VALUES ('Other Ledger Seller', 'other-ledger@example.com', 'active') RETURNING id",
    );
    const isolated = await fetch(baseUrl + '/api/v1/seller/commissions', {
      headers: { 'X-Demo-Seller-ID': other.rows[0]!.id },
    });
    expect(isolated.status).toBe(200);
    expect((await isolated.json()).data).toEqual({ balances: [], entries: [] });
  });

  it('rejects seller routes without a development seller identity', async () => {
    const response = await fetch(baseUrl + '/api/v1/seller/products');
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHENTICATED');
  });

  it('serves only products belonging to the active seller identity', async () => {
    const fixture = await seedBasics(pool, 1);
    await pool.query(
      "INSERT INTO sellers(legal_name, email, status) VALUES ('Second Seller', 'second@example.com', 'active')",
    );

    const response = await fetch(baseUrl + '/api/v1/seller/products', {
      headers: { 'X-Demo-Seller-ID': fixture.sellerId },
    });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data).toHaveLength(1);
    expect(payload.data[0].name).toBe('Widget');
    expect(payload.data[0].sellerId).toBe(fixture.sellerId);
  });

  it('blocks pending seller accounts', async () => {
    await pool.query(
      "INSERT INTO sellers(legal_name, email, status) VALUES ('Pending Seller', 'pending@example.com', 'pending')",
    );
    const pending = await pool.query<{ id: string }>(
      "SELECT id FROM sellers WHERE email = 'pending@example.com'",
    );

    const response = await fetch(baseUrl + '/api/v1/seller/products', {
      headers: { 'X-Demo-Seller-ID': pending.rows[0]!.id },
    });
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('SELLER_NOT_ACTIVE');
  });

  it('creates a seller product through the Express API', async () => {
    const fixture = await seedBasics(pool, 1);
    const response = await fetch(baseUrl + '/api/v1/seller/products', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Demo-Seller-ID': fixture.sellerId,
      },
      body: JSON.stringify({
        name: 'API-created tote',
        category: 'accessories',
        skuCode: 'API-TOTE-001',
        priceMinor: '49000',
        currency: 'INR',
      }),
    });

    expect(response.status).toBe(201);
    const payload = await response.json();
    expect(payload.data.name).toBe('API-created tote');
    expect(payload.data.sellerId).toBe(fixture.sellerId);
  });
});

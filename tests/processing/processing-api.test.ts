import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Database } from '../../src/database/types.js';
import { createDb } from '../../src/database/connection.js';
import { createApp } from '../../src/api/app.js';
import { createProcessingClient } from '../../src/processing/client.js';
import { databaseUrl } from '../env.js';
import { newPool, resetDatabase, seedBasics } from '../helpers.js';

type UpstreamMode = 'success' | 'error' | 'timeout';

describe('Express processing orchestration', () => {
  let pool: pg.Pool;
  let db: Kysely<Database>;
  let apiServer: Server;
  let processingServer: Server;
  let apiBaseUrl: string;
  let upstreamMode: UpstreamMode;
  let lastPath: string | undefined;
  let lastPayload: Record<string, unknown> | undefined;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DEMO_AUTH_ENABLED = 'true';
    pool = newPool();
    db = createDb(databaseUrl());

    processingServer = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        lastPath = request.url;
        lastPayload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;

        if (upstreamMode === 'timeout') return;
        if (upstreamMode === 'error') {
          response.writeHead(503, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ detail: 'upstream unavailable' }));
          return;
        }

        const payload = lastPayload;
        if (request.url === '/pricing/quote') {
          const lines = payload.lines as Array<Record<string, number | string>>;
          const subtotal = lines.reduce(
            (sum, line) => sum + Number(line.unit_price_minor) * Number(line.quantity),
            0,
          );
          const output = {
            quote_id: 'stub-quote-001',
            currency: payload.currency,
            lines: lines.map((line) => ({
              sku_id: line.sku_id,
              quantity: line.quantity,
              unit_price_minor: line.unit_price_minor,
              subtotal_minor: Number(line.unit_price_minor) * Number(line.quantity),
              discount_minor: 0,
              total_minor: Number(line.unit_price_minor) * Number(line.quantity),
            })),
            subtotal_minor: subtotal,
            discount_minor: 0,
            shipping_minor: 0,
            total_minor: subtotal,
          };
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify(output));
          return;
        }

        if (request.url === '/feed/rank') {
          const candidates = payload.candidates as Array<Record<string, string | number>>;
          const items = candidates
            .filter((candidate) => Number(candidate.available_quantity) > 0)
            .slice(0, Number(payload.limit))
            .map((candidate, index) => ({
              product_id: candidate.product_id,
              category: candidate.category,
              price_minor: candidate.price_minor,
              available_quantity: candidate.available_quantity,
              score_bps: 1000 - index,
              rank: index + 1,
            }));
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({
            returned: items.length,
            ranking_version: 'weighted-v1',
            items,
          }));
          return;
        }

        const candidates = payload.candidates as Array<Record<string, string | number>>;
        const excluded = new Set((payload.excluded_product_ids as string[]) ?? []);
        const items = candidates
          .filter((candidate) =>
            Number(candidate.available_quantity) > 0
            && !excluded.has(String(candidate.product_id))
            && (payload.max_price_minor === undefined
              || Number(candidate.price_minor) <= Number(payload.max_price_minor)),
          )
          .slice(0, Number(payload.limit))
          .map((candidate, index) => ({
            product_id: candidate.product_id,
            category: candidate.category,
            price_minor: candidate.price_minor,
            available_quantity: candidate.available_quantity,
            score_bps: 9000 - index,
            rank: index + 1,
            reason: 'preferred_category+popularity_and_availability',
          }));
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          returned: items.length,
          fallback_used: false,
          ranking_version: 'category-affinity-v1',
          items,
        }));
      });
    });

    await new Promise<void>((resolve) => processingServer.listen(0, '127.0.0.1', resolve));
    const processingAddress = processingServer.address() as AddressInfo;
    const processing = createProcessingClient({
      baseUrl: 'http://127.0.0.1:' + processingAddress.port,
      timeoutMs: 80,
    });

    apiServer = createApp(db, processing).listen(0);
    await new Promise<void>((resolve) => apiServer.once('listening', resolve));
    const apiAddress = apiServer.address() as AddressInfo;
    apiBaseUrl = 'http://127.0.0.1:' + apiAddress.port;
  });

  beforeEach(async () => {
    await resetDatabase(pool);
    upstreamMode = 'success';
    lastPath = undefined;
    lastPayload = undefined;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      apiServer.close((error) => (error ? reject(error) : resolve()));
    });
    await new Promise<void>((resolve, reject) => {
      processingServer.close((error) => (error ? reject(error) : resolve()));
    });
    await db.destroy();
    await pool.end();
  });

  it('builds quote inputs from the authenticated customer cart and database prices', async () => {
    const fixture = await seedBasics(pool, 4);
    const cart = await pool.query<{ id: string }>(
      "INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id",
      [fixture.customerId],
    );
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, 2)',
      [cart.rows[0]!.id, fixture.skuId],
    );

    const response = await fetch(apiBaseUrl + '/api/v1/checkout/quote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Demo-Customer-ID': fixture.customerId,
      },
      // Deliberately spoofed client pricing fields are ignored by this endpoint.
      body: JSON.stringify({ unitPriceMinor: '1', discountBps: 9000, shippingMinor: 1 }),
    });

    expect(response.status).toBe(200);
    const payload = (await response.json()).data;
    expect(payload.quote_id).toBe('stub-quote-001');
    expect(payload.total_minor).toBe(200000);
    expect(lastPath).toBe('/pricing/quote');
    expect(lastPayload).toMatchObject({
      currency: 'INR',
      discount_bps: 0,
      shipping_minor: 0,
      lines: [{
        sku_id: fixture.skuId,
        unit_price_minor: 100000,
        quantity: 2,
      }],
    });
  });

  it('ranks live catalog data through the processing service for the feed', async () => {
    const fixture = await seedBasics(pool, 3);

    const response = await fetch(apiBaseUrl + '/api/v1/catalog/feed?currency=INR&limit=10');
    expect(response.status).toBe(200);
    const payload = (await response.json()).data;

    expect(lastPath).toBe('/feed/rank');
    expect(lastPayload?.candidates).toMatchObject([{
      product_id: fixture.productId,
      category: 'gadgets',
      price_minor: 100000,
      available_quantity: 3,
      popularity_score: 0,
    }]);
    expect(payload).toMatchObject({
      currency: 'INR',
      rankingVersion: 'weighted-v1',
      returned: 1,
    });
    expect(payload.items[0].product).toMatchObject({
      id: fixture.productId,
      name: 'Widget',
      sku: { id: fixture.skuId, priceMinor: '100000', availableQuantity: 3 },
    });
  });

  it('requires a customer identity and passes only bounded preference signals to recommendations', async () => {
    const fixture = await seedBasics(pool, 3);

    const unauthorized = await fetch(apiBaseUrl + '/api/v1/catalog/recommendations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ preferredCategories: ['gadgets'] }),
    });
    expect(unauthorized.status).toBe(401);

    const response = await fetch(apiBaseUrl + '/api/v1/catalog/recommendations', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Demo-Customer-ID': fixture.customerId,
      },
      body: JSON.stringify({
        preferredCategories: ['gadgets'],
        recentlyViewedCategories: ['electronics'],
        excludedProductIds: [],
        maxPriceMinor: '200000',
        limit: 10,
      }),
    });

    expect(response.status).toBe(200);
    const payload = (await response.json()).data;
    expect(lastPath).toBe('/recommendations/rank');
    expect(lastPayload).toMatchObject({
      preferred_categories: ['gadgets'],
      recently_viewed_categories: ['electronics'],
      excluded_product_ids: [],
      max_price_minor: 200000,
    });
    expect(payload).toMatchObject({
      currency: 'INR',
      fallbackUsed: false,
      rankingVersion: 'category-affinity-v1',
      returned: 1,
    });
    expect(payload.items[0].reason).toContain('preferred_category');
  });

  it('maps an unavailable processing service to a safe gateway error', async () => {
    const fixture = await seedBasics(pool, 1);
    const cart = await pool.query<{ id: string }>(
      "INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id",
      [fixture.customerId],
    );
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, 1)',
      [cart.rows[0]!.id, fixture.skuId],
    );
    upstreamMode = 'error';

    const response = await fetch(apiBaseUrl + '/api/v1/checkout/quote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Demo-Customer-ID': fixture.customerId,
      },
      body: '{}',
    });

    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe('PROCESSING_UPSTREAM_ERROR');
  });

  it('maps an upstream timeout to HTTP 504', async () => {
    const fixture = await seedBasics(pool, 1);
    const cart = await pool.query<{ id: string }>(
      "INSERT INTO carts(customer_id, status) VALUES ($1, 'active') RETURNING id",
      [fixture.customerId],
    );
    await pool.query(
      'INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, 1)',
      [cart.rows[0]!.id, fixture.skuId],
    );
    upstreamMode = 'timeout';

    const response = await fetch(apiBaseUrl + '/api/v1/checkout/quote', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Demo-Customer-ID': fixture.customerId,
      },
      body: '{}',
    });

    expect(response.status).toBe(504);
    expect((await response.json()).error.code).toBe('PROCESSING_TIMEOUT');
  });
});

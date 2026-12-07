import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Database } from '../../src/database/types.js';
import { createDb } from '../../src/database/connection.js';
import { createApp } from '../../src/api/app.js';
import { databaseUrl } from '../env.js';
import { makeCustomer, makeOrder, makeOrderItem, newPool, resetDatabase, seedBasics } from '../helpers.js';

describe('customer order history API', () => {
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

  it('lists only the authenticated customer orders with item counts', async () => {
    const fixture = await seedBasics(pool, 2);
    const anotherCustomer = await makeCustomer(pool, 'history-other@example.com');
    const ownOrder = await makeOrder(pool, fixture.customerId);
    const foreignOrder = await makeOrder(pool, anotherCustomer);
    await makeOrderItem(pool, fixture, ownOrder, 2);
    await makeOrderItem(pool, fixture, foreignOrder, 1);
    await pool.query('UPDATE orders SET total_minor = 200000 WHERE id = $1', [ownOrder]);

    const response = await fetch(baseUrl + '/api/v1/orders?page=1&limit=10', {
      headers: { 'X-Demo-Customer-ID': fixture.customerId },
    });

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.data).toHaveLength(1);
    expect(payload.data[0]).toMatchObject({
      id: ownOrder,
      status: 'pending',
      currency: 'INR',
      totalMinor: '200000',
      itemCount: 1,
    });
    expect(payload.pagination).toMatchObject({ page: 1, limit: 10, returned: 1 });
  });

  it('rejects invalid pagination values', async () => {
    const fixture = await seedBasics(pool, 1);
    const response = await fetch(baseUrl + '/api/v1/orders?page=0', {
      headers: { 'X-Demo-Customer-ID': fixture.customerId },
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('INVALID_REQUEST');
  });
});

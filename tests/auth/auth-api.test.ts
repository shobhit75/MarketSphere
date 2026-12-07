import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type pg from 'pg';
import { createDb } from '../../src/database/connection.js';
import { createApp } from '../../src/api/app.js';
import { databaseUrl } from '../env.js';
import { newPool, resetDatabase, seedBasics } from '../helpers.js';

const issuer = 'https://identity.marketsphere.test/';
const authorizedParty = 'http://localhost:3000';
const signingKeys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const wrongKeys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const publicKeyBase64 = Buffer.from(signingKeys.publicKey, 'utf8').toString('base64');

describe('production access-token authentication and RBAC', () => {
  let pool: pg.Pool;
  let db: ReturnType<typeof createDb>;
  let server: Server;
  let baseUrl: string;

  const previous = {
    nodeEnv: process.env.NODE_ENV,
    demoAuth: process.env.DEMO_AUTH_ENABLED,
    issuer: process.env.CLERK_ISSUER,
    authorizedParties: process.env.CLERK_AUTHORIZED_PARTIES,
    jwtKey: process.env.CLERK_JWT_KEY,
    secretKey: process.env.CLERK_SECRET_KEY,
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DEMO_AUTH_ENABLED = 'true';
    process.env.CLERK_ISSUER = issuer;
    process.env.CLERK_AUTHORIZED_PARTIES = authorizedParty;
    process.env.CLERK_JWT_KEY = signingKeys.publicKey;
    process.env.CLERK_SECRET_KEY = 'sk_test_auth_test_key';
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
    if (previous.issuer === undefined) delete process.env.CLERK_ISSUER;
    else process.env.CLERK_ISSUER = previous.issuer;
    if (previous.authorizedParties === undefined) delete process.env.CLERK_AUTHORIZED_PARTIES;
    else process.env.CLERK_AUTHORIZED_PARTIES = previous.authorizedParties;
    if (previous.jwtKey === undefined) delete process.env.CLERK_JWT_KEY;
    else process.env.CLERK_JWT_KEY = previous.jwtKey;
    if (previous.secretKey === undefined) delete process.env.CLERK_SECRET_KEY;
    else process.env.CLERK_SECRET_KEY = previous.secretKey;
  });

  function token(
    subject: string,
    overrides: Record<string, unknown> = {},
    privateKey = signingKeys.privateKey,
  ): string {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      iss: issuer,
      sub: subject,
      sid: 'sess_marketsphere_test',
      azp: authorizedParty,
      iat: now,
      exp: now + 300,
      ...overrides,
    })).toString('base64url');
    const input = header + '.' + payload;
    return input + '.' + sign('RSA-SHA256', Buffer.from(input, 'utf8'), privateKey).toString('base64url');
  }

  it('uses the database role, not role or party claims supplied by the token', async () => {
    const fixture = await seedBasics(pool, 2);
    await pool.query(
      "INSERT INTO auth_identities(subject, role, customer_id) VALUES ('provider|customer-1', 'customer', $1)",
      [fixture.customerId],
    );

    const bearer = token('provider|customer-1', {
      role: 'platform_admin',
      customerId: fixture.customerId,
      sellerId: fixture.sellerId,
    });

    const identityResponse = await fetch(baseUrl + '/api/v1/auth/me', {
      headers: { Authorization: 'Bearer ' + bearer },
    });
    expect(identityResponse.status).toBe(200);
    expect((await identityResponse.json()).data).toMatchObject({
      subject: 'provider|customer-1',
      role: 'customer',
      customerId: fixture.customerId,
      sellerId: null,
      authMethod: 'jwt',
    });

    const customerRoute = await fetch(baseUrl + '/api/v1/cart', {
      headers: { Authorization: 'Bearer ' + bearer },
    });
    expect(customerRoute.status).toBe(200);

    const sellerRoute = await fetch(baseUrl + '/api/v1/seller/products', {
      headers: { Authorization: 'Bearer ' + bearer },
    });
    expect(sellerRoute.status).toBe(403);
    expect((await sellerRoute.json()).error.code).toBe('ROLE_FORBIDDEN');
  });

  it('rejects invalid RS256 signatures and expired tokens', async () => {
    const badSignature = token('not-provisioned', {}, wrongKeys.privateKey);
    const badResponse = await fetch(baseUrl + '/api/v1/auth/me', {
      headers: { Authorization: 'Bearer ' + badSignature },
    });
    expect(badResponse.status).toBe(401);

    const wrongIssuer = token('not-provisioned', { iss: 'https://untrusted.example/' });
    const issuerResponse = await fetch(baseUrl + '/api/v1/auth/me', {
      headers: { Authorization: 'Bearer ' + wrongIssuer },
    });
    expect(issuerResponse.status).toBe(401);

    const now = Math.floor(Date.now() / 1000);
    const expired = token('not-provisioned', { iat: now - 600, exp: now - 300 });
    const expiredResponse = await fetch(baseUrl + '/api/v1/auth/me', {
      headers: { Authorization: 'Bearer ' + expired },
    });
    expect(expiredResponse.status).toBe(401);
  });

  it('rejects identities that are not provisioned or have been disabled', async () => {
    const fixture = await seedBasics(pool, 1);
    await pool.query(
      "INSERT INTO auth_identities(subject, role, customer_id, is_active) VALUES ('provider|disabled-customer', 'customer', $1, false)",
      [fixture.customerId],
    );

    const response = await fetch(baseUrl + '/api/v1/auth/me', {
      headers: { Authorization: 'Bearer ' + token('provider|disabled-customer') },
    });
    expect(response.status).toBe(401);
  });

  it('does not accept demo identity headers in production mode', async () => {
    const fixture = await seedBasics(pool, 1);
    process.env.NODE_ENV = 'production';
    try {
      const response = await fetch(baseUrl + '/api/v1/cart', {
        headers: { 'X-Demo-Customer-ID': fixture.customerId },
      });
      expect(response.status).toBe(401);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  it('requires an active seller mapping and prevents staff roles using seller routes', async () => {
    const fixture = await seedBasics(pool, 1);
    await pool.query(
      "INSERT INTO auth_identities(subject, role, seller_id) VALUES ('provider|seller-1', 'seller', $1)",
      [fixture.sellerId],
    );
    await pool.query(
      "INSERT INTO auth_identities(subject, role) VALUES ('provider|support-1', 'support_agent')",
    );

    const sellerResponse = await fetch(baseUrl + '/api/v1/seller/products', {
      headers: { Authorization: 'Bearer ' + token('provider|seller-1') },
    });
    expect(sellerResponse.status).toBe(200);

    const staffResponse = await fetch(baseUrl + '/api/v1/seller/products', {
      headers: { Authorization: 'Bearer ' + token('provider|support-1') },
    });
    expect(staffResponse.status).toBe(403);
    expect((await staffResponse.json()).error.code).toBe('ROLE_FORBIDDEN');

    const staffCustomerRoute = await fetch(baseUrl + '/api/v1/cart', {
      headers: { Authorization: 'Bearer ' + token('provider|support-1') },
    });
    expect(staffCustomerRoute.status).toBe(403);
  });
});

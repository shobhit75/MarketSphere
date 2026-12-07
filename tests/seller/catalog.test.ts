import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Database } from '../../src/database/types.js';
import { createDb } from '../../src/database/connection.js';
import {
  addSellerSku,
  createSellerProduct,
  listSellerProducts,
  receiveSellerStock,
  updateSellerProduct,
  SellerResourceNotFoundError,
  SkuCodeConflictError,
} from '../../src/seller/catalog.js';
import { IdempotencyConflictError } from '../../src/inventory/reservations.js';
import { databaseUrl } from '../env.js';
import { makeCustomer, newPool, resetDatabase, seedBasics } from '../helpers.js';

describe('seller catalog and stock receipts', () => {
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

  it('creates a product and first SKU for the owning seller', async () => {
    const fixture = await seedBasics(pool, 2);
    const product = await createSellerProduct(db, fixture.sellerId, {
      name: 'Canvas travel bag',
      description: 'Heavy cotton canvas with a zip closure',
      category: 'accessories',
      skuCode: 'CANVAS-BAG-BLK',
      attributes: { colour: 'black', capacityLitres: 18 },
      priceMinor: '159900',
      currency: 'INR',
    });

    expect(product).toMatchObject({
      sellerId: fixture.sellerId,
      name: 'Canvas travel bag',
      category: 'accessories',
      status: 'active',
    });
    expect(product?.skus).toHaveLength(1);
    expect(product?.skus[0]).toMatchObject({
      skuCode: 'CANVAS-BAG-BLK',
      priceMinor: '159900',
      currency: 'INR',
      available: 0,
    });
  });

  it('only returns products owned by the requesting seller', async () => {
    const fixture = await seedBasics(pool, 1);
    const otherSeller = await pool.query<{ id: string }>(
      "INSERT INTO sellers(legal_name, email, status) VALUES ('Other Seller', 'other@example.com', 'active') RETURNING id",
    );
    await createSellerProduct(db, otherSeller.rows[0]!.id, {
      name: 'Other seller product',
      category: 'other',
      skuCode: 'OTHER-SELLER-001',
      priceMinor: '2500',
      currency: 'INR',
    });

    const ownProducts = await listSellerProducts(db, fixture.sellerId);
    expect(ownProducts).toHaveLength(1);
    expect(ownProducts[0]!.name).toBe('Widget');
  });

  it('prevents a seller from editing another seller product', async () => {
    const fixture = await seedBasics(pool, 1);
    const otherSeller = await pool.query<{ id: string }>(
      "INSERT INTO sellers(legal_name, email, status) VALUES ('Other Seller', 'other2@example.com', 'active') RETURNING id",
    );

    await expect(
      updateSellerProduct(db, otherSeller.rows[0]!.id, fixture.productId, { name: 'Hijacked title' }),
    ).rejects.toBeInstanceOf(SellerResourceNotFoundError);
  });

  it('adds a new SKU and rejects a duplicate SKU code', async () => {
    const fixture = await seedBasics(pool, 1);
    const product = await addSellerSku(db, fixture.sellerId, fixture.productId, {
      skuCode: 'WIDGET-BLUE',
      attributes: { colour: 'blue' },
      priceMinor: '120000',
      currency: 'INR',
    });

    expect(product?.skus.map((sku) => sku.skuCode)).toContain('WIDGET-BLUE');

    await expect(
      addSellerSku(db, fixture.sellerId, fixture.productId, {
        skuCode: 'WIDGET-BLUE',
        priceMinor: '120000',
        currency: 'INR',
      }),
    ).rejects.toBeInstanceOf(SkuCodeConflictError);
  });

  it('records a stock receipt and replays the same idempotency key once', async () => {
    const fixture = await seedBasics(pool, 1);
    const first = await receiveSellerStock(
      db,
      fixture.sellerId,
      fixture.skuId,
      { warehouseId: fixture.warehouseId, quantity: 4 },
      'receipt-stock-001',
    );
    const replay = await receiveSellerStock(
      db,
      fixture.sellerId,
      fixture.skuId,
      { warehouseId: fixture.warehouseId, quantity: 4 },
      'receipt-stock-001',
    );

    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);

    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]).toEqual({ on_hand: 5, reserved: 0 });

    const ledger = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM stock_movements WHERE idempotency_key = 'receipt-stock-001'",
    );
    expect(ledger.rows[0]!.count).toBe(1);
  });

  it('applies concurrent duplicate stock receipts only once', async () => {
    const fixture = await seedBasics(pool, 1);
    const input = {
      warehouseId: fixture.warehouseId,
      quantity: 7,
    };

    const results = await Promise.all([
      receiveSellerStock(db, fixture.sellerId, fixture.skuId, input, 'receipt-stock-race'),
      receiveSellerStock(db, fixture.sellerId, fixture.skuId, input, 'receipt-stock-race'),
    ]);

    expect(results.filter((result) => !result.replayed)).toHaveLength(1);
    expect(results.filter((result) => result.replayed)).toHaveLength(1);

    const balance = await pool.query<{ on_hand: number }>(
      'SELECT on_hand FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]!.on_hand).toBe(8);
  });

  it('rejects using one receipt idempotency key for different quantities', async () => {
    const fixture = await seedBasics(pool, 1);
    await receiveSellerStock(
      db,
      fixture.sellerId,
      fixture.skuId,
      { warehouseId: fixture.warehouseId, quantity: 2 },
      'receipt-stock-conflict',
    );

    await expect(
      receiveSellerStock(
        db,
        fixture.sellerId,
        fixture.skuId,
        { warehouseId: fixture.warehouseId, quantity: 3 },
        'receipt-stock-conflict',
      ),
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it('rejects stock receipt requests for a SKU owned by another seller', async () => {
    const fixture = await seedBasics(pool, 1);
    const otherSeller = await pool.query<{ id: string }>(
      "INSERT INTO sellers(legal_name, email, status) VALUES ('Other Seller', 'other3@example.com', 'active') RETURNING id",
    );

    await expect(
      receiveSellerStock(
        db,
        otherSeller.rows[0]!.id,
        fixture.skuId,
        { warehouseId: fixture.warehouseId, quantity: 2 },
        'receipt-wrong-owner',
      ),
    ).rejects.toBeInstanceOf(SellerResourceNotFoundError);
  });

  it('rejects unknown warehouses without creating an inventory row', async () => {
    const fixture = await seedBasics(pool, 1);

    await expect(
      receiveSellerStock(
        db,
        fixture.sellerId,
        fixture.skuId,
        { warehouseId: '999999', quantity: 2 },
        'receipt-unknown-warehouse',
      ),
    ).rejects.toThrow('Warehouse was not found.');

    const inventory = await pool.query(
      'SELECT count(*)::int AS count FROM inventory WHERE sku_id = $1 AND warehouse_id = 999999',
      [fixture.skuId],
    );
    expect(inventory.rows[0]!.count).toBe(0);
  });
});

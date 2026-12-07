import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb } from '../../src/database/connection';
import {
  IdempotencyConflictError,
  InsufficientStockError,
  InvalidRequestError,
  ReservationNotFoundError,
  releaseReservation,
  reserveStock,
} from '../../src/inventory/reservations';
import { databaseUrl } from '../env';
import { newPool, resetDatabase, seedBasics, type Fixture } from '../helpers';

const db = createDb(databaseUrl());
const pool = newPool();
let f: Fixture;

afterAll(async () => {
  await db.destroy();
  await pool.end();
});

async function balance() {
  const r = await pool.query(
    `SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2`,
    [f.skuId, f.warehouseId],
  );
  return r.rows[0] as { on_hand: number; reserved: number };
}

async function ledgerTotals() {
  const r = await pool.query(
    `SELECT COALESCE(SUM(delta_on_hand), 0)::int AS on_hand, COALESCE(SUM(delta_reserved), 0)::int AS reserved
       FROM stock_movements WHERE sku_id = $1 AND warehouse_id = $2`,
    [f.skuId, f.warehouseId],
  );
  return r.rows[0] as { on_hand: number; reserved: number };
}

async function count(sql: string) {
  return (await pool.query(sql)).rows[0].n as number;
}

const req = (key: string, quantity = 1) => ({
  skuId: f.skuId,
  warehouseId: f.warehouseId,
  quantity,
  idempotencyKey: key,
});

describe('reserveStock: concurrency', () => {
  it('gives the last unit to exactly one of many simultaneous buyers', async () => {
    await resetDatabase(pool);
    f = await seedBasics(pool, 1);

    const results = await Promise.allSettled(
      Array.from({ length: 25 }, (_, i) => reserveStock(db, req(`buyer-${i}`))),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(InsufficientStockError);
    }
    expect(await balance()).toEqual({ on_hand: 1, reserved: 1 });
    expect(await count(`SELECT count(*)::int AS n FROM reservations WHERE status = 'active'`)).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM stock_movements WHERE kind = 'reserve'`)).toBe(1);
    expect(await ledgerTotals()).toEqual(await balance());
  });

  it('never reserves more than is on hand under heavy load', async () => {
    await resetDatabase(pool);
    f = await seedBasics(pool, 10);

    const results = await Promise.allSettled(
      Array.from({ length: 40 }, (_, i) => reserveStock(db, req(`load-${i}`))),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect(await balance()).toEqual({ on_hand: 10, reserved: 10 });
    expect(await ledgerTotals()).toEqual(await balance());
  });

  it('applies the same idempotency key once even when requests arrive simultaneously', async () => {
    await resetDatabase(pool);
    f = await seedBasics(pool, 5);

    const results = await Promise.all(Array.from({ length: 6 }, () => reserveStock(db, req('same-key'))));

    expect(new Set(results.map((r) => r.reservationId)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect((await balance()).reserved).toBe(1);
    expect(await count(`SELECT count(*)::int AS n FROM reservations`)).toBe(1);
    expect(await ledgerTotals()).toEqual(await balance());
  });
});

describe('reserveStock: idempotency and validation', () => {
  beforeEach(async () => {
    await resetDatabase(pool);
    f = await seedBasics(pool, 5);
  });

  it('returns the original reservation when a request is retried', async () => {
    const first = await reserveStock(db, req('retry-me'));
    const second = await reserveStock(db, req('retry-me'));
    expect(first.replayed).toBe(false);
    expect(second).toEqual({ reservationId: first.reservationId, replayed: true });
    expect((await balance()).reserved).toBe(1);
  });

  it('rejects a key reused for a different request', async () => {
    await reserveStock(db, req('reused', 1));
    await expect(reserveStock(db, req('reused', 2))).rejects.toBeInstanceOf(IdempotencyConflictError);
    expect((await balance()).reserved).toBe(1);
  });

  it.each([
    ['zero quantity', { quantity: 0 }],
    ['negative quantity', { quantity: -1 }],
    ['fractional quantity', { quantity: 1.5 }],
    ['absurd quantity', { quantity: 1_000_000 }],
    ['blank key', { idempotencyKey: '   ' }],
    ['oversized key', { idempotencyKey: 'x'.repeat(201) }],
    ['zero ttl', { ttlSeconds: 0 }],
  ])('rejects invalid input: %s, without touching stock', async (_label, override) => {
    await expect(reserveStock(db, { ...req('valid-key'), ...override })).rejects.toBeInstanceOf(InvalidRequestError);
    expect(await balance()).toEqual({ on_hand: 5, reserved: 0 });
    expect(await count(`SELECT count(*)::int AS n FROM reservations`)).toBe(0);
  });

  it('fails safely when there is no stock row for the SKU', async () => {
    await expect(reserveStock(db, { ...req('ghost'), skuId: '999999' })).rejects.toBeInstanceOf(
      InsufficientStockError,
    );
  });

  it('rolls back completely when stock is insufficient', async () => {
    await expect(reserveStock(db, req('too-many', 6))).rejects.toBeInstanceOf(InsufficientStockError);
    expect(await balance()).toEqual({ on_hand: 5, reserved: 0 });
    expect(await count(`SELECT count(*)::int AS n FROM stock_movements WHERE kind = 'reserve'`)).toBe(0);
  });
});

describe('releaseReservation', () => {
  beforeEach(async () => {
    await resetDatabase(pool);
    f = await seedBasics(pool, 1);
  });

  it('returns stock to availability so someone else can reserve it', async () => {
    const held = await reserveStock(db, req('first'));
    await expect(reserveStock(db, req('second'))).rejects.toBeInstanceOf(InsufficientStockError);

    expect(await releaseReservation(db, held.reservationId)).toEqual({ released: true });
    expect((await balance()).reserved).toBe(0);

    await expect(reserveStock(db, req('third'))).resolves.toMatchObject({ replayed: false });
  });

  it('is idempotent: releasing twice changes inventory once', async () => {
    const held = await reserveStock(db, req('only'));
    expect(await releaseReservation(db, held.reservationId)).toEqual({ released: true });
    expect(await releaseReservation(db, held.reservationId)).toEqual({ released: false });
    expect(await balance()).toEqual({ on_hand: 1, reserved: 0 });
  });

  it('decrements once when two releases race', async () => {
    const held = await reserveStock(db, req('race'));
    const results = await Promise.all([
      releaseReservation(db, held.reservationId),
      releaseReservation(db, held.reservationId),
      releaseReservation(db, held.reservationId),
    ]);
    expect(results.filter((r) => r.released)).toHaveLength(1);
    expect(await balance()).toEqual({ on_hand: 1, reserved: 0 });
  });

  it('fails clearly for an unknown reservation', async () => {
    await expect(releaseReservation(db, '424242')).rejects.toBeInstanceOf(ReservationNotFoundError);
  });

  it('keeps the ledger and the balance in agreement after mixed activity', async () => {
    await resetDatabase(pool);
    f = await seedBasics(pool, 4);
    const a = await reserveStock(db, req('a', 2));
    await reserveStock(db, req('b', 1));
    await releaseReservation(db, a.reservationId);
    await reserveStock(db, req('c', 2));
    expect(await ledgerTotals()).toEqual(await balance());
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Database } from '../../src/database/types.js';
import { createDb } from '../../src/database/connection.js';
import { expireDueReservations } from '../../src/inventory/reservation-expiry.js';
import { reserveStock } from '../../src/inventory/reservations.js';
import { databaseUrl } from '../env.js';
import { newPool, resetDatabase, seedBasics } from '../helpers.js';

describe('reservation expiry worker service', () => {
  let pool: pg.Pool;
  let db: Kysely<Database>;
  let fixture: Awaited<ReturnType<typeof seedBasics>>;

  beforeAll(async () => {
    pool = newPool();
    db = createDb(databaseUrl());
  });

  beforeEach(async () => {
    await resetDatabase(pool);
    fixture = await seedBasics(pool, 5);
  });

  afterAll(async () => {
    await db.destroy();
    await pool.end();
  });

  async function makeExpiredReservation(quantity = 2): Promise<string> {
    const held = await reserveStock(db, {
      skuId: fixture.skuId,
      warehouseId: fixture.warehouseId,
      quantity,
      idempotencyKey: "expiry-reserve-" + Math.random().toString(16).slice(2),
      ttlSeconds: 60,
    });

    await pool.query(
      "UPDATE reservations SET expires_at = now() - interval '1 second' WHERE id = $1",
      [held.reservationId],
    );
    return held.reservationId;
  }

  it('releases an expired hold and appends one expiry ledger movement', async () => {
    const reservationId = await makeExpiredReservation(2);

    const result = await expireDueReservations(db);

    expect(result).toEqual({ scanned: 1, released: 1, skipped: 0 });

    const reservation = await pool.query<{ status: string }>(
      'SELECT status FROM reservations WHERE id = $1',
      [reservationId],
    );
    expect(reservation.rows[0]!.status).toBe('expired');

    const balance = await pool.query<{ on_hand: number; reserved: number }>(
      'SELECT on_hand, reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]).toEqual({ on_hand: 5, reserved: 0 });

    const movements = await pool.query<{
      kind: string;
      delta_reserved: number;
      note: string;
      idempotency_key: string;
    }>(
      'SELECT kind, delta_reserved, note, idempotency_key FROM stock_movements WHERE reservation_id = $1 AND kind = $2',
      [reservationId, 'release'],
    );
    expect(movements.rows).toHaveLength(1);
    expect(movements.rows[0]).toEqual({
      kind: 'release',
      delta_reserved: -2,
      note: 'expired',
      idempotency_key: 'release:' + reservationId,
    });
  });

  it('does not re-release a reservation on later sweeps', async () => {
    const reservationId = await makeExpiredReservation(1);

    const first = await expireDueReservations(db);
    const second = await expireDueReservations(db);

    expect(first).toEqual({ scanned: 1, released: 1, skipped: 0 });
    expect(second).toEqual({ scanned: 0, released: 0, skipped: 0 });

    const movementCount = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM stock_movements WHERE reservation_id = $1 AND note = 'expired'",
      [reservationId],
    );
    expect(movementCount.rows[0]!.count).toBe(1);
  });

  it('does not release a reservation whose expiry is still in the future', async () => {
    const held = await reserveStock(db, {
      skuId: fixture.skuId,
      warehouseId: fixture.warehouseId,
      quantity: 3,
      idempotencyKey: 'expiry-future-reservation',
      ttlSeconds: 3_600,
    });

    const result = await expireDueReservations(db);

    expect(result).toEqual({ scanned: 0, released: 0, skipped: 0 });

    const reservation = await pool.query<{ status: string }>(
      'SELECT status FROM reservations WHERE id = $1',
      [held.reservationId],
    );
    expect(reservation.rows[0]!.status).toBe('active');

    const balance = await pool.query<{ reserved: number }>(
      'SELECT reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]!.reserved).toBe(3);
  });

  it('is safe when two expiry workers select the same due reservation', async () => {
    const reservationId = await makeExpiredReservation(2);

    const results = await Promise.all([
      expireDueReservations(db),
      expireDueReservations(db),
    ]);

    expect(results.reduce((sum, result) => sum + result.released, 0)).toBe(1);

    const balance = await pool.query<{ reserved: number }>(
      'SELECT reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2',
      [fixture.skuId, fixture.warehouseId],
    );
    expect(balance.rows[0]!.reserved).toBe(0);

    const releases = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM stock_movements WHERE reservation_id = $1 AND kind = 'release'",
      [reservationId],
    );
    expect(releases.rows[0]!.count).toBe(1);
  });

  it('validates the batch size before querying', async () => {
    await expect(expireDueReservations(db, 0)).rejects.toThrow(
      'batchSize must be a whole number between 1 and 1000',
    );
    await expect(expireDueReservations(db, 1001)).rejects.toThrow(
      'batchSize must be a whole number between 1 and 1000',
    );
  });
});

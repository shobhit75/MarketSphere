import { sql, type Kysely } from 'kysely';
import type { Database } from '../database/types';

// Safe, stable errors: callers map `code` to an HTTP status; messages never
// include SQL, table names or stack traces.
export class DomainError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
export class InvalidRequestError extends DomainError {
  constructor(message: string) {
    super(message, 'INVALID_REQUEST');
  }
}
export class InsufficientStockError extends DomainError {
  constructor() {
    super('Not enough stock available', 'INSUFFICIENT_STOCK');
  }
}
export class IdempotencyConflictError extends DomainError {
  constructor() {
    super('Idempotency key was already used for a different request', 'IDEMPOTENCY_CONFLICT');
  }
}
export class ReservationNotFoundError extends DomainError {
  constructor() {
    super('Reservation not found', 'RESERVATION_NOT_FOUND');
  }
}

export interface ReserveInput {
  skuId: string | number;
  warehouseId: string | number;
  quantity: number;
  idempotencyKey: string;
  ttlSeconds?: number;
  orderId?: string | number | null;
}

export interface ReserveResult {
  reservationId: string;
  /** true when this call returned the result of an earlier call with the same key */
  replayed: boolean;
}

const IDEMPOTENCY_CONSTRAINT = 'stock_movements_idempotency_key_uq';
const MAX_QUANTITY = 10_000;

function validate(input: ReserveInput): number {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > MAX_QUANTITY) {
    throw new InvalidRequestError(`quantity must be a whole number between 1 and ${MAX_QUANTITY}`);
  }
  const key = input.idempotencyKey;
  if (typeof key !== 'string' || key.trim().length === 0 || key.length > 200) {
    throw new InvalidRequestError('idempotencyKey must be a non-empty string of at most 200 characters');
  }
  const ttl = input.ttlSeconds ?? 900;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 86_400) {
    throw new InvalidRequestError('ttlSeconds must be a whole number between 1 and 86400');
  }
  return ttl;
}

/** Look up an earlier reserve with this key; reject if the key was used for something different. */
async function findReplay(
  db: Kysely<Database>,
  input: ReserveInput,
): Promise<ReserveResult | undefined> {
  const prior = await db
    .selectFrom('stock_movements')
    .select(['kind', 'sku_id', 'warehouse_id', 'delta_reserved', 'reservation_id'])
    .where('idempotency_key', '=', input.idempotencyKey)
    .executeTakeFirst();
  if (!prior) return undefined;

  const sameRequest =
    prior.kind === 'reserve' &&
    prior.sku_id === String(input.skuId) &&
    prior.warehouse_id === String(input.warehouseId) &&
    prior.delta_reserved === input.quantity &&
    prior.reservation_id !== null;
  if (!sameRequest) throw new IdempotencyConflictError();

  return { reservationId: prior.reservation_id as string, replayed: true };
}

/**
 * Reserve stock atomically.
 *
 * Concurrency control is a single conditional UPDATE: PostgreSQL takes a row
 * lock, re-checks `on_hand - reserved >= quantity` against the latest
 * committed value, and either updates or touches zero rows. There is no
 * read-then-write gap, so two buyers cannot both take the last unit. The
 * inventory CHECK constraint is the backstop.
 *
 * Retries are safe: the idempotency key is unique in the stock ledger, so a
 * repeated request returns the original reservation instead of reserving again.
 */
export async function reserveStock(db: Kysely<Database>, input: ReserveInput): Promise<ReserveResult> {
  const ttl = validate(input);
  const skuId = String(input.skuId);
  const warehouseId = String(input.warehouseId);
  const orderId = input.orderId == null ? null : String(input.orderId);

  try {
    return await db.transaction().execute(async (trx) => {
      const replay = await findReplay(trx, input);
      if (replay) return replay;

      const updated = await trx
        .updateTable('inventory')
        .set({ reserved: sql<number>`reserved + ${input.quantity}`, updated_at: sql<Date>`now()` })
        .where('sku_id', '=', skuId)
        .where('warehouse_id', '=', warehouseId)
        .where(sql<number>`on_hand - reserved`, '>=', input.quantity)
        .returning('sku_id')
        .executeTakeFirst();
      if (!updated) throw new InsufficientStockError();

      const reservation = await trx
        .insertInto('reservations')
        .values({
          order_id: orderId,
          sku_id: skuId,
          warehouse_id: warehouseId,
          quantity: input.quantity,
          status: 'active',
          expires_at: sql<Date>`now() + make_interval(secs => ${ttl})`,
        })
        .returning('id')
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('stock_movements')
        .values({
          sku_id: skuId,
          warehouse_id: warehouseId,
          kind: 'reserve',
          delta_reserved: input.quantity,
          reservation_id: reservation.id,
          order_id: orderId,
          idempotency_key: input.idempotencyKey,
        })
        .execute();

      return { reservationId: reservation.id, replayed: false };
    });
  } catch (err) {
    // Two requests with the same key raced: the loser's whole transaction
    // (including its inventory update) rolled back. Return the winner's result.
    const e = err as { code?: string; constraint?: string };
    if (e.code === '23505' && e.constraint === IDEMPOTENCY_CONSTRAINT) {
      const replay = await findReplay(db, input);
      if (replay) return replay;
    }
    throw err;
  }
}

/**
 * Release (or expire) an active reservation and return its units to
 * availability. Safe to call repeatedly: only the call that flips the status
 * from 'active' changes inventory; later calls are no-ops.
 */
export async function releaseReservation(
  db: Kysely<Database>,
  reservationId: string | number,
  outcome: 'released' | 'expired' = 'released',
): Promise<{ released: boolean }> {
  const id = String(reservationId);
  return db.transaction().execute(async (trx) => {
    const row = await trx
      .updateTable('reservations')
      .set({ status: outcome })
      .where('id', '=', id)
      .where('status', '=', 'active')
      .returning(['sku_id', 'warehouse_id', 'quantity'])
      .executeTakeFirst();

    if (!row) {
      const exists = await trx.selectFrom('reservations').select('id').where('id', '=', id).executeTakeFirst();
      if (!exists) throw new ReservationNotFoundError();
      return { released: false };
    }

    await trx
      .updateTable('inventory')
      .set({ reserved: sql<number>`reserved - ${row.quantity}`, updated_at: sql<Date>`now()` })
      .where('sku_id', '=', row.sku_id)
      .where('warehouse_id', '=', row.warehouse_id)
      .execute();

    await trx
      .insertInto('stock_movements')
      .values({
        sku_id: row.sku_id,
        warehouse_id: row.warehouse_id,
        kind: 'release',
        delta_reserved: -row.quantity,
        reservation_id: id,
        note: outcome,
        idempotency_key: `release:${id}`,
      })
      .execute();

    return { released: true };
  });
}

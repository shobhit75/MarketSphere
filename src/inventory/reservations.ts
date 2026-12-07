import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';

// Safe, stable errors: callers map code to an HTTP status; messages never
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
    throw new InvalidRequestError('quantity must be a whole number between 1 and 10000');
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
  db: Kysely<Database> | Transaction<Database>,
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

/** Core reservation operation for a caller-owned transaction (such as checkout). */
async function reserveInsideTransaction(
  trx: Transaction<Database>,
  input: ReserveInput,
  ttl: number,
): Promise<ReserveResult> {
  const replay = await findReplay(trx, input);
  if (replay) return replay;

  const skuId = String(input.skuId);
  const warehouseId = String(input.warehouseId);
  const orderId = input.orderId == null ? null : String(input.orderId);

  // One conditional UPDATE obtains the row lock and re-checks availability
  // against the latest committed inventory balance. It closes the read/write race.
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
}

/**
 * Reserve stock using an existing transaction. The caller owns commit/rollback.
 * Used by checkout so order, order lines, reservations and ledger movements
 * either all commit or all roll back.
 */
export async function reserveStockInTransaction(
  trx: Transaction<Database>,
  input: ReserveInput,
): Promise<ReserveResult> {
  return reserveInsideTransaction(trx, input, validate(input));
}

/** Reserve stock atomically in its own transaction. */
export async function reserveStock(db: Kysely<Database>, input: ReserveInput): Promise<ReserveResult> {
  const ttl = validate(input);
  try {
    return await db.transaction().execute((trx) => reserveInsideTransaction(trx, input, ttl));
  } catch (err) {
    // Two requests with the same key raced: the loser's transaction rolled back.
    const e = err as { code?: string; constraint?: string };
    if (e.code === '23505' && e.constraint === IDEMPOTENCY_CONSTRAINT) {
      const replay = await findReplay(db, input);
      if (replay) return replay;
    }
    throw err;
  }
}

/**
 * Release an active reservation and return its units to availability.
 * Safe to call repeatedly: only the call that flips active status changes stock.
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
        idempotency_key: 'release:' + id,
      })
      .execute();

    return { released: true };
  });
}


export class ReservationExpiredError extends DomainError {
  constructor() {
    super('The order no longer has all required active stock reservations.', 'RESERVATION_EXPIRED');
  }
}

export class InventoryInvariantError extends DomainError {
  constructor() {
    super('Inventory could not be committed because its reserved balance is inconsistent.', 'INVENTORY_INVARIANT_FAILED');
  }
}

/**
 * Commit every active, unexpired reservation for an order. The caller must run
 * this inside the transaction that changes the payment and order state.
 *
 * Reservation totals are compared per SKU/warehouse to the immutable order
 * lines before any balance is changed. This prevents a late payment from
 * consuming stock that has already been released by the expiry worker.
 */
export async function commitOrderReservations(
  trx: Transaction<Database>,
  orderId: string | number,
): Promise<{ committedReservations: number; committedQuantity: number }> {
  const id = String(orderId);
  if (!/^[1-9]\d{0,18}$/.test(id)) {
    throw new InvalidRequestError('orderId must be a positive database ID');
  }

  const orderLines = await trx
    .selectFrom('order_items')
    .select([
      'sku_id',
      'warehouse_id',
      sql<number>`sum(quantity)::integer`.as('quantity'),
    ])
    .where('order_id', '=', id)
    .groupBy(['sku_id', 'warehouse_id'])
    .orderBy('sku_id')
    .orderBy('warehouse_id')
    .execute();

  if (orderLines.length === 0) throw new ReservationExpiredError();

  const reservations = await trx
    .selectFrom('reservations')
    .select(['id', 'sku_id', 'warehouse_id', 'quantity'])
    .where('order_id', '=', id)
    .where('status', '=', 'active')
    .where('expires_at', '>', sql<Date>`now()`)
    .orderBy('sku_id')
    .orderBy('warehouse_id')
    .orderBy('id')
    .forUpdate()
    .execute();

  const expectedByStock = new Map(
    orderLines.map((line) => [String(line.sku_id) + ':' + String(line.warehouse_id), line.quantity]),
  );
  const reservedByStock = new Map<string, number>();
  for (const reservation of reservations) {
    const key = String(reservation.sku_id) + ':' + String(reservation.warehouse_id);
    reservedByStock.set(key, (reservedByStock.get(key) ?? 0) + reservation.quantity);
  }

  if (expectedByStock.size !== reservedByStock.size) throw new ReservationExpiredError();
  for (const [key, quantity] of expectedByStock) {
    if (reservedByStock.get(key) !== quantity) throw new ReservationExpiredError();
  }

  let committedQuantity = 0;
  for (const reservation of reservations) {
    const transitioned = await trx
      .updateTable('reservations')
      .set({ status: 'committed' })
      .where('id', '=', reservation.id)
      .where('status', '=', 'active')
      .where('expires_at', '>', sql<Date>`now()`)
      .returning('id')
      .executeTakeFirst();

    if (!transitioned) throw new ReservationExpiredError();

    const inventory = await trx
      .updateTable('inventory')
      .set({
        on_hand: sql<number>`on_hand - ${reservation.quantity}`,
        reserved: sql<number>`reserved - ${reservation.quantity}`,
        updated_at: sql<Date>`now()`,
      })
      .where('sku_id', '=', reservation.sku_id)
      .where('warehouse_id', '=', reservation.warehouse_id)
      .where('on_hand', '>=', reservation.quantity)
      .where('reserved', '>=', reservation.quantity)
      .returning('sku_id')
      .executeTakeFirst();

    if (!inventory) throw new InventoryInvariantError();

    await trx
      .insertInto('stock_movements')
      .values({
        sku_id: reservation.sku_id,
        warehouse_id: reservation.warehouse_id,
        kind: 'commit',
        delta_on_hand: -reservation.quantity,
        delta_reserved: -reservation.quantity,
        reservation_id: reservation.id,
        order_id: id,
        note: 'payment_succeeded',
        idempotency_key: 'commit:' + reservation.id,
      })
      .execute();

    committedQuantity += reservation.quantity;
  }

  return { committedReservations: reservations.length, committedQuantity };
}

import { sql, type Kysely } from 'kysely';
import type { Database } from '../database/types.js';
import { InvalidRequestError, releaseReservation } from './reservations.js';

export interface ExpiryBatchResult {
  scanned: number;
  released: number;
  skipped: number;
}

/**
 * Release a bounded batch of active reservations whose hold window has elapsed.
 *
 * This query only discovers candidates. releaseReservation is the concurrency
 * gate: it updates a reservation only while status='active' and writes the
 * inventory decrement plus append-only release movement in the same DB
 * transaction. Multiple workers can safely select the same candidate.
 *
 * A batch is deliberately bounded so one queue job cannot monopolise the
 * worker. If more due reservations remain, the next repeatable job handles
 * another batch.
 */
export async function expireDueReservations(
  db: Kysely<Database>,
  batchSize = 100,
): Promise<ExpiryBatchResult> {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1_000) {
    throw new InvalidRequestError('batchSize must be a whole number between 1 and 1000');
  }

  const due = await db
    .selectFrom('reservations')
    .select('id')
    .where('status', '=', 'active')
    .where('expires_at', '<=', sql<Date>`now()`)
    .orderBy('expires_at')
    .orderBy('id')
    .limit(batchSize)
    .execute();

  let released = 0;
  for (const reservation of due) {
    const result = await releaseReservation(db, reservation.id, 'expired');
    if (result.released) released += 1;
  }

  return {
    scanned: due.length,
    released,
    skipped: due.length - released,
  };
}

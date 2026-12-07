# Reservation expiry worker

## Why it exists

Checkout places a time-limited stock hold while the order is pending. If payment is not completed or the order is not otherwise transitioned, the reservation must stop reducing available stock once its expiry time passes.

The inventory balance is PostgreSQL-authoritative. Redis/BullMQ only schedules processing; a queue job never directly changes stock.

## Schedule and processing

- BullMQ queue: `marketsphere-jobs`
- Job name: `expire-reservations`
- Initial scan: enqueued when the worker starts
- Repeating scan: every 30 seconds
- Batch size: 100 due reservations per job
- Retry policy: 5 attempts with exponential backoff starting at 1 second

A batch selects active reservations with `expires_at <= now()`, ordered by expiry and ID. It then delegates each state transition to the existing `releaseReservation(db, id, 'expired')` function.

## Concurrency and idempotency

The candidate query is not a lock. Two workers may select the same expired row. Correctness comes from the database transaction in `releaseReservation`:

1. Update the reservation only where `status = 'active'`.
2. If no row changed, return `released: false`; do not touch inventory or ledger.
3. If the state transition succeeds, decrement `inventory.reserved`.
4. Append one `stock_movements.kind = 'release'` row with `note = 'expired'` and the unique key `release:<reservation-id>`.

These steps commit atomically. A job retry after a process crash is safe: already-expired reservations are no longer candidates, and a duplicate release call cannot change stock twice.

The worker processes one job at a time per process. Multiple worker replicas remain safe because the conditional status update is the concurrency gate.

## Failure behavior

- If a batch fails partway through, completed reservation releases remain committed. BullMQ retries the job; completed rows are already expired and are skipped on the next scan.
- Unprocessed due reservations remain active and are picked up by the retry or next scheduled scan.
- Redis outage pauses scheduling/processing but does not modify PostgreSQL state.
- The worker closes active jobs before destroying its database connection during SIGTERM/SIGINT shutdown.

## Verification

PostgreSQL integration tests cover:
- expired reservation releases the correct quantity and writes one release movement
- subsequent sweeps do not repeat the release
- future reservations remain active
- two concurrent sweeps can select the same due reservation but only one decrements inventory
- invalid batch sizes are rejected

The worker's queue schedule runs in the worker container; no public HTTP endpoint is added for the expiry mechanism.

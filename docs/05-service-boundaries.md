# Service boundaries and data ownership

## Ownership rule

PostgreSQL is the marketplace system of record. Express is the only service that owns authoritative marketplace writes in this architecture. FastAPI is a computational service: it accepts validated inputs, performs deterministic calculations or recommendation work, and returns results. It does not independently create or update orders, inventory balances, payments, refunds or settlement ledger entries.

| Capability / entity | Owner | Notes |
|---|---|---|
| Customers, sellers and seller status | Express + PostgreSQL | Authentication and resource authorization are enforced by the API |
| Products, variants and SKUs | Express + PostgreSQL | Seller ownership is enforced by database constraints and API checks |
| Warehouses, inventory, reservations and stock ledger | Express + PostgreSQL | Transactional inventory operations; FastAPI cannot reserve stock |
| Carts, orders and order lines | Express + PostgreSQL | Express validates and persists every state transition |
| Payment attempts, refunds and webhook receipts | Express + PostgreSQL | Sandbox callbacks use HMAC verification and an idempotent event ledger; real provider adapters remain follow-up work |
| Commission rules and settlement ledger | Express + PostgreSQL | The computation may be delegated; the financial record is persisted by Express |
| Pricing/commission calculation | FastAPI processing module | Pure calculation from a versioned input; Express validates and persists the result |
| Catalog feed normalization | FastAPI processing module | Input/output processing; no direct catalog writes |
| Recommendation scoring | FastAPI recommendation module | Synthetic or explicitly supplied analytics features; no authoritative commerce writes |
| Background job scheduling/transport | BullMQ + Redis | Redis schedules and transports jobs; it is not an authority for stock or money |
| Reservation expiry processing | BullMQ worker + Express domain service | Worker discovers due holds; PostgreSQL conditional state transitions release stock and append the ledger entry |
| Cache | Redis | Rebuildable/non-authoritative; never the sole record of stock or money |

## Request flow

1. Next.js calls the versioned Express API.
2. Express authenticates the caller, authorizes access to the target resource, validates the request and loads authoritative facts.
3. For a calculation/recommendation, Express sends a bounded request to FastAPI with a request/correlation ID and explicit input version.
4. FastAPI returns a deterministic result and explanation. It does not commit marketplace state.
5. Express validates the returned result against domain limits and persists any accepted state transition in PostgreSQL within the appropriate transaction.
6. BullMQ schedules retry-safe background work. Job handlers call the owning domain service; PostgreSQL transactions and unique constraints remain the final protection against duplicate business effects.

## Reservation expiry workflow

- Checkout creates an active reservation with a 15-minute expiry.
- The worker runs an initial scan on startup and then schedules a scan every 30 seconds.
- Each job reads up to 100 due active reservations.
- For each candidate it calls the existing `releaseReservation(db, id, 'expired')` service.
- That service atomically changes only active reservations, decrements `inventory.reserved`, and appends a release movement. Duplicate/concurrent attempts are no-ops.
- If a job fails partway through, completed transitions remain committed; retry safely processes remaining active reservations.

## Sandbox payment and stock commit

- Express creates a payment intent using the order amount/currency stored in PostgreSQL; the browser cannot choose the charge amount.
- The local simulator creates an HMAC-SHA256-signed event and sends it through the same raw-body verifier as an inbound sandbox webhook.
- Event receipt, payment status, order status and reservation commit share one PostgreSQL transaction.
- On success, every active/unexpired order reservation changes to committed, and both `inventory.on_hand` and `inventory.reserved` decrease by its quantity.
- An append-only stock movement records `kind='commit'`, negative on-hand/reserved deltas and a unique reservation-scoped idempotency key.
- Provider event IDs and the partial one-successful-charge-per-order index protect against duplicate delivery/capture.
- This is a local simulator only: it does not call a real provider and does not charge money.

## Failure behavior

- A FastAPI timeout or unavailable service must not create a partially written order, stock movement or settlement. Express fails the relevant quote/feed/recommendation request safely with a bounded 502/504 response. The recommendation algorithm's popularity fallback applies only when eligible candidates do not match the supplied category signals; it is not an outage fallback.
- A late successful payment after the reservation has expired is rejected and the database transaction rolls back the webhook event and payment/order updates. A real provider integration must design a provider-specific compensating-refund/reconciliation path for this case.
- Redis is not authoritative. A Redis outage may pause background processing, but it must not corrupt inventory/order/payment records. Due reservations remain active in PostgreSQL and are eligible for a later scan after Redis recovers.
- Database transactions and unique constraints remain the final protection against duplicate business effects.

## Current implementation status

The monorepo includes the SQL-first PostgreSQL schema, Express catalog/cart/checkout/order/seller APIs, transactional inventory reservation/commit/release, the BullMQ reservation-expiry worker, a local HMAC-signed sandbox payment lifecycle, FastAPI health/readiness service and Next.js storefront/seller workspace. Real payment/shipping provider integrations, production authentication/RBAC, pricing/feed algorithms, recommendation logic, returns/refunds and seller settlements remain follow-on assessment work.

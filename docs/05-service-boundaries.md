# Service boundaries and data ownership

## Ownership rule

PostgreSQL is the marketplace system of record. Express is the only service that owns authoritative marketplace writes in this architecture. FastAPI is a computational service: it accepts validated inputs, performs deterministic calculations or recommendation work, and returns results. It does not independently create or update orders, inventory balances, payments, refunds or settlement ledger entries.

| Capability / entity | Owner | Notes |
|---|---|---|
| Customers, sellers and seller status | Express + PostgreSQL | Authentication and resource authorization are enforced by the API |
| Products, variants and SKUs | Express + PostgreSQL | Seller ownership is enforced by database constraints and API checks |
| Warehouses, inventory, reservations and stock ledger | Express + PostgreSQL | Transactional inventory operations; FastAPI cannot reserve stock |
| Carts, orders and order lines | Express + PostgreSQL | Express validates and persists every state transition |
| Payment attempts, refunds and webhook receipts | Express + PostgreSQL | Provider callbacks are authenticated, deduplicated and persisted by Express |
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

## Failure behavior

- A FastAPI timeout or unavailable service must not create a partially written order, stock movement or settlement. Express either uses a documented deterministic fallback (recommendation only) or fails the relevant calculation request safely.
- Calculation retries use the same input/version and must return the same result. A retry must not create a second settlement.
- Redis is not authoritative. A Redis outage may pause background processing, but it must not corrupt inventory/order/payment records. Due reservations remain active in PostgreSQL and are eligible for a later scan after Redis recovers.
- Database transactions and unique constraints remain the final protection against duplicate business effects.

## Current implementation status

The monorepo includes the SQL-first PostgreSQL schema, Express catalog/cart/checkout/order/seller APIs, transactional inventory reservation and release, the BullMQ reservation-expiry worker, FastAPI health/readiness service and Next.js storefront/seller workspace. Payment/shipping provider integrations, production authentication/RBAC, pricing/feed algorithms, recommendation logic, returns/refunds and seller settlements remain follow-on assessment work.

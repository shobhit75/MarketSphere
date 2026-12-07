# MarketSphere assessment map

This file tracks implementation evidence against the fifteen mandatory exercises. A scaffold or mock is not counted as a completed business feature.

| Assessment | Scope | Current evidence / status |
|---|---|---|
| 01 | Storefront and seller UI | Customer catalog/product/cart/checkout/order pages and seller catalog/inventory pages call Express directly; production auth and E2E evidence remain |
| 02 | Commerce backend APIs | Public catalog, customer cart/checkout/order reads, seller-owned product/SKU APIs and stock receipts; promotions, returns, reviews and settlements remain |
| 03 | Commerce database model | Ten core migrations plus checkout-cart binding migration; SQL-first schema, constraints and review notes documented |
| 04 | Marketplace security | Seller ownership is enforced in data access; customer/seller identity adapters are development-only; production authentication, RBAC, upload security and rate limits remain |
| 05 | Python pricing/feed engine | FastAPI scaffold only; deterministic algorithms and feed endpoints remain |
| 06 | Recommendation service | FastAPI scaffold only; recommendation endpoints and fallback remain |
| 07 | Inventory reservation engine | Atomic reserve/release, transactional checkout, scheduled expiry worker, append-only movements and idempotency/concurrency tests |
| 08 | Third-party integrations | Not implemented; sandbox/provider adapters remain |
| 09 | Docker marketplace environment | Compose stack for web, API, processing, worker, PostgreSQL and Redis with health checks |
| 10 | Git collaboration and reviews | Branch/PR workflow and review templates present; branch protection evidence remains |
| 11 | Marketplace CI/CD | CI for backend/web type checks, database, Python and Compose build/smoke validation; deployment/promotion/rollback remain |
| 12 | Commerce test suite | Database constraints, inventory concurrency, checkout rollback/idempotency, seller receipt and reservation expiry tests |
| 13 | API documentation | Checkout, seller catalog/stock, storefront integration and expiry-worker notes; generated OpenAPI and Postman collection remain |
| 14 | Marketplace deployment | Not implemented |
| 15 | Incident simulation | Not implemented |

## Current evidence

- Migrations are the schema source of truth and are applied by node-pg-migrate.
- Inventory reservation uses a conditional UPDATE and append-only stock ledger.
- Checkout wraps order creation, reservations, order lines, stock movements and cart conversion in one PostgreSQL transaction.
- BullMQ enqueues a startup expiry scan and a 30-second repeatable scan; each job processes a bounded batch.
- Expiry is a conditional PostgreSQL state transition. Concurrent/retried jobs can select the same reservation, but only one transaction can change active to expired and release stock.
- The CI workflow runs backend/web type checks, migration round trips, database tests, FastAPI tests and Compose smoke tests.
- The demo customer/seller headers are accepted only outside production with DEMO_AUTH_ENABLED=true. They are not a substitute for authentication.

## Seller/catalog evidence

- Seller identity is resolved to an active seller record by development-only middleware; production requests cannot use the demo header.
- Product creation inserts the product and first SKU in one transaction.
- Seller list/update/add-SKU operations scope all queries by the verified seller ID.
- Stock receipts update inventory and append a ledger movement in one transaction.
- Repeated stock receipt keys replay without incrementing inventory twice; key reuse with different inputs conflicts.
- PostgreSQL/API tests cover ownership, inactive seller denial, product/SKU creation, duplicate SKU codes, receipt replay and concurrent duplicate receipts.

## Storefront integration checkpoint

- Next.js browser pages call the Express API directly; no Next.js mock route or in-memory business store is part of the integration.
- Customer flow includes catalog, product details, cart, checkout, order history and order detail.
- Seller flow includes a product/first-SKU form, warehouse selection, idempotent opening-stock receipt and additional stock receipts.
- Checkout creates a pending order and reservation; shipping address capture and payment are not implemented.
- Admin dashboard is explicitly marked unavailable instead of showing fabricated statistics.

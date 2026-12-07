# MarketSphere assessment map

This file tracks implementation evidence against the fifteen mandatory exercises. A scaffold or mock is not counted as a completed business feature.

| Assessment | Scope | Current evidence / status |
|---|---|---|
| 01 | Storefront and seller UI | Next.js application shell and local API health view; a separate in-memory UI implementation remains unmerged pending adaptation to Express |
| 02 | Commerce backend APIs | Public catalog, customer cart/checkout/order reads, seller-owned product/SKU APIs and stock receipts; promotions, returns, reviews and settlements remain |
| 03 | Commerce database model | Ten core migrations plus checkout-cart binding migration; SQL-first schema, constraints and review notes documented |
| 04 | Marketplace security | Seller ownership is enforced in data access; customer/seller identity adapters are development-only; production authentication, RBAC, upload security and rate limits remain |
| 05 | Python pricing/feed engine | FastAPI scaffold only; deterministic algorithms and feed endpoints remain |
| 06 | Recommendation service | FastAPI scaffold only; recommendation endpoints and fallback remain |
| 07 | Inventory reservation engine | Atomic reserve/release, checkout reservations, append-only receipts and idempotency/concurrency tests; expiry worker remains |
| 08 | Third-party integrations | Not implemented; sandbox/provider adapters remain |
| 09 | Docker marketplace environment | Compose stack for web, API, processing, worker, PostgreSQL and Redis with health checks |
| 10 | Git collaboration and reviews | Branch/PR workflow and review templates present; branch protection evidence remains |
| 11 | Marketplace CI/CD | CI for database, Python and Compose build/smoke validation; deployment/promotion/rollback remain |
| 12 | Commerce test suite | Database constraints, inventory concurrency, checkout rollback/idempotency and seller stock-receipt idempotency/ownership tests |
| 13 | API documentation | Checkout, seller catalog/stock and storefront API integration notes; generated OpenAPI and Postman collection remain |
| 14 | Marketplace deployment | Not implemented |
| 15 | Incident simulation | Not implemented |

## Current evidence

- Migrations are the schema source of truth and are applied by node-pg-migrate.
- Inventory reservation uses a conditional UPDATE and append-only stock ledger.
- Checkout wraps order creation, reservations, order lines, stock movements and cart conversion in one PostgreSQL transaction.
- The CI workflow runs migration round trips, database tests, FastAPI tests and Compose smoke tests.
- The demo customer header is accepted only outside production with DEMO_AUTH_ENABLED=true. It is not a substitute for authentication.


## Latest seller/catalog slice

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
- Checkout page accurately reflects the current backend boundary: it creates a pending order and reservation, but shipping address capture and payment are not implemented.
- Admin dashboard is explicitly marked unavailable instead of showing fabricated statistics.
- CI type-checks the web workspace and builds it as part of the Compose smoke job.

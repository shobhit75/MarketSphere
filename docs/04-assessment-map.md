# MarketSphere assessment map

This file tracks implementation evidence against the fifteen mandatory exercises. A scaffold or mock is not counted as a completed business feature.

| Assessment | Scope | Current evidence / status |
|---|---|---|
| 01 | Storefront and seller UI | Next.js application shell and local API health view; storefront workflows remain |
| 02 | Commerce backend APIs | Initial catalog, cart, checkout and customer-scoped order-read APIs; remaining modules are in progress |
| 03 | Commerce database model | Ten core migrations plus checkout-cart binding migration; SQL-first schema, constraints and review notes documented |
| 04 | Marketplace security | Development-only customer identity adapter; production authentication, RBAC, upload security and rate limits remain |
| 05 | Python pricing/feed engine | FastAPI scaffold only; deterministic algorithms and feed endpoints remain |
| 06 | Recommendation service | FastAPI scaffold only; recommendation endpoints and fallback remain |
| 07 | Inventory reservation engine | Atomic reserve/release service and concurrency/idempotency tests; expiry worker and checkout integration tests added |
| 08 | Third-party integrations | Not implemented; sandbox/provider adapters remain |
| 09 | Docker marketplace environment | Compose stack for web, API, processing, worker, PostgreSQL and Redis with health checks |
| 10 | Git collaboration and reviews | Branch/PR workflow and review templates present; branch protection evidence remains |
| 11 | Marketplace CI/CD | CI for database, Python and Compose build/smoke validation; deployment/promotion/rollback remain |
| 12 | Commerce test suite | Database constraints, inventory concurrency and checkout rollback/idempotency tests |
| 13 | API documentation | Endpoint notes in docs/06-checkout-flow.md; generated OpenAPI and Postman collection remain |
| 14 | Marketplace deployment | Not implemented |
| 15 | Incident simulation | Not implemented |

## Current evidence

- Migrations are the schema source of truth and are applied by node-pg-migrate.
- Inventory reservation uses a conditional UPDATE and append-only stock ledger.
- Checkout wraps order creation, reservations, order lines, stock movements and cart conversion in one PostgreSQL transaction.
- The CI workflow runs migration round trips, database tests, FastAPI tests and Compose smoke tests.
- The demo customer header is accepted only outside production with DEMO_AUTH_ENABLED=true. It is not a substitute for authentication.

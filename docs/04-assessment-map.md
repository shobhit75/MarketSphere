# MarketSphere assessment map

This file tracks implementation evidence against the fifteen mandatory exercises. A scaffold or mock is not counted as a completed business feature.

| Assessment | Scope | Current evidence / status |
|---|---|---|
| 01 | Storefront and seller UI | Customer catalog/product/cart/checkout/order pages and seller catalog/inventory pages call Express directly; production auth and E2E evidence remain |
| 02 | Commerce backend APIs | Public catalog, customer cart/checkout/order reads, seller-owned product/SKU APIs, stock receipts, sandbox payment and customer returns/seller restock endpoints; promotions, refunds, reviews and settlements remain |
| 03 | Commerce database model | Core migrations plus checkout-cart binding and payment webhook/charge uniqueness migrations; SQL-first schema and constraints documented |
| 04 | Marketplace security | Seller ownership is enforced in data access; customer/seller identity adapters are development-only; production authentication, RBAC, upload security and rate limits remain |
| 05 | Python pricing/feed engine | FastAPI scaffold only; deterministic algorithms and feed endpoints remain |
| 06 | Recommendation service | FastAPI scaffold only; recommendation endpoints and fallback remain |
| 07 | Inventory reservation engine | Atomic reserve/commit/release/expiry, transactional checkout and payment commit, append-only movements and concurrency/idempotency tests |
| 08 | Third-party integrations | Local HMAC-signed payment simulator and webhook deduplication implemented; real payment/shipping/email/object-storage provider integrations remain |
| 09 | Docker marketplace environment | Compose stack for web, API, processing, worker, PostgreSQL and Redis with health checks |
| 10 | Git collaboration and reviews | Branch/PR workflow and review templates present; branch protection evidence remains |
| 11 | Marketplace CI/CD | CI for backend/web type checks, database, Python and Compose build/smoke validation; deployment/promotion/rollback remain |
| 12 | Commerce test suite | Database constraints, inventory/checkout concurrency, seller receipts, reservation expiry, payment event replay/stock commit and return quantity/restock tests |
| 13 | API documentation | Checkout, seller catalog/stock, storefront, expiry-worker and sandbox-payment notes; generated OpenAPI and Postman collection remain |
| 14 | Marketplace deployment | Not implemented |
| 15 | Incident simulation | Not implemented |

## Current evidence

- Migrations are the schema source of truth and are applied by node-pg-migrate.
- Inventory reservation uses a conditional UPDATE and append-only stock ledger.
- Checkout wraps order creation, reservations, order lines, stock movements and cart conversion in one PostgreSQL transaction.
- BullMQ enqueues a startup expiry scan and a 30-second repeatable scan; each job processes a bounded batch.
- Expiry is a conditional PostgreSQL state transition. Concurrent/retried jobs can select the same reservation, but only one transaction can change active to expired and release stock.
- Successful sandbox payment commits stock by decrementing both on-hand and reserved quantities, changing reservation status and appending immutable commit ledger movements in one database transaction.
- Signed payment callbacks use HMAC-SHA256 over raw request bytes and a unique provider/event ledger with payload digest.
- The CI workflow runs backend/web type checks, migration round trips, database tests, FastAPI tests and Compose smoke tests.
- The demo customer/seller headers are accepted only outside production with DEMO_AUTH_ENABLED=true. They are not a substitute for authentication.

## Explicit sandbox limitation

The payment flow is a deterministic local simulator; no external PSP is connected and no real money is charged. A production PSP adapter needs provider-specific signature verification, credentials, retry/reconciliation, late-success compensation/refund behavior and operational review.


## Return/restock evidence

- Customers can request returns only for their own paid or fulfilled orders.
- A return request contains one seller's order lines; a database trigger enforces cumulative quantities across separate requests.
- Sellers can list, approve/reject and receive only returns containing their own items.
- Receipt can restock the original fulfilment warehouse or record receipt without restock.
- Restock inventory increment and append-only return ledger event are one transaction; repeat receive is idempotent.
- Return status `received` is not treated as `refunded`; financial refund execution is follow-up work.

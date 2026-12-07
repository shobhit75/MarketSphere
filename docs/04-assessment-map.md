# MarketSphere assessment map

This file tracks implementation evidence against the fifteen mandatory exercises. A scaffold or mock is not counted as a completed business feature.

| Assessment | Scope | Current evidence / status |
|---|---|---|
| 01 | Storefront and seller UI | Customer catalog/product/cart/checkout/order pages and seller catalog/inventory/returns/commission ledger pages call Express directly; featured feed, category recommendation controls and server-side checkout quote are wired to Express; production auth and E2E evidence remain |
| 02 | Commerce backend APIs | Public catalog, customer cart/checkout/order reads, seller-owned product/SKU APIs, stock receipts, sandbox payment and customer returns/seller restock and sandbox refund endpoints; promotions, production PSP refunds, reviews and payout settlement execution remain |
| 03 | Commerce database model | Core migrations plus checkout-cart binding, payment webhook/charge uniqueness and commission/refund ledger schema; SQL-first schema and constraints documented |
| 04 | Marketplace security | Seller ownership is enforced in data access; customer/seller identity adapters are development-only; production authentication, RBAC, upload security and rate limits remain |
| 05 | Python pricing/feed engine | FastAPI pricing quote and weighted feed ranking endpoints with integer arithmetic, deterministic ordering and validation tests; Express cart quote and live catalog feed orchestration use PostgreSQL-sourced prices/stock; popularity signals remain unavailable |
| 06 | Recommendation service | FastAPI category-affinity ranking with recent-category signals, hard filters, stable ordering and popularity fallback; Express supplies live catalog candidates and bounded request-supplied preference signals; the storefront exposes category-focused recommendations; persisted user-signal retrieval and event tracking remain |
| 07 | Inventory reservation engine | Atomic reserve/commit/release/expiry, transactional checkout and payment commit, append-only movements and concurrency/idempotency tests |
| 08 | Third-party integrations | Local HMAC-signed charge/refund simulator, webhook deduplication and commission accrual/reversal ledger implemented; real payment/shipping/email/object-storage provider integrations remain |
| 09 | Docker marketplace environment | Compose stack for web, API, processing, worker, PostgreSQL and Redis with health checks |
| 10 | Git collaboration and reviews | Branch/PR workflow and review templates present; branch protection evidence remains |
| 11 | Marketplace CI/CD | CI for backend/web type checks, database, Python and Compose build/smoke validation; deployment/promotion/rollback remain |
| 12 | Commerce test suite | Database constraints, inventory/checkout concurrency, seller receipts, reservation expiry, payment event replay/stock commit, return quantity/restock, sandbox refund and commission reversal tests |
| 13 | API documentation | Checkout, seller catalog/stock, storefront, expiry-worker, sandbox payment/refund, seller commission, Python pricing/feed and recommendation notes; generated OpenAPI and Postman collection remain |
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
- Return status `received` is not treated as `refunded`; a separate successful signed sandbox refund event is required.


## Refund and commission evidence

- A successful sandbox charge appends an immutable commission accrual for each order line using the effective rule snapshot.
- A customer can create a sandbox refund intent only after seller receipt; the amount is derived from returned quantities and stored order prices.
- A valid successful refund webhook marks the return refunded and appends one commission reversal per return line using the original accrual rate.
- Failed refunds leave returns received; duplicate events do not reverse commission twice. No real money moves and production PSP refunds/reconciliation remain unimplemented.


## Seller commission statement evidence

- Seller-only GET /api/v1/seller/commissions returns append-only commission accrual and reversal rows for the authenticated seller identity.
- Balances are grouped by currency to avoid adding incompatible minor units.
- The seller UI labels the view as a commission ledger, not a payout statement; no settlement or bank transfer is recorded.


## Python pricing/feed evidence

- POST /pricing/quote calculates line subtotal, per-line rounded discount, shipping and total using integer minor currency units; the canonical input produces a deterministic quote ID.
- POST /feed/rank applies a versioned fixed-weight ranking (relevance 50%, popularity 20%, availability 20%, freshness 10%) and stable tie-break ordering.
- The processing service receives candidate values from its caller and does not fetch or mutate PostgreSQL records. Express remains the source of truth.
- Request bounds, duplicate IDs/SKUs, invalid currency, integer overflow, category filtering, out-of-stock filtering and ranking determinism are covered by tests.
- Express exposes a read-only cart quote from current PostgreSQL SKU prices and routes feed ranking to FastAPI using current catalog/stock rows. Popularity is explicitly zero until event analytics exist.


## Recommendation service evidence

- POST /recommendations/rank accepts caller-provided candidates and bounded preference/recent-category signals.
- Hard filters (excluded product IDs, price ceiling and in-stock-only) run before ranking.
- category-affinity-v1 weights preferred category 40%, recent category 30%, popularity 20% and availability 10%.
- When no eligible candidate matches the supplied category profile, popular-availability-fallback-v1 ranks by popularity and availability.
- The service is stateless and does not fetch customer history or write PostgreSQL. Express exposes a customer-scoped endpoint and supplies bounded request-supplied signals with current catalog candidates; stored profile history and production consent policy remain future work.

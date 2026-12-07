# MarketSphere

Multi-vendor commerce, inventory and order platform for the Orion LMS Project 04 assessment.

## Monorepo layout

| Path | Responsibility |
|---|---|
| apps/web | Next.js storefront and seller workspace; talks to Express over HTTP |
| src/api | Express REST API; authoritative marketplace business boundary |
| src/database and migrations | Kysely typed queries and SQL-first PostgreSQL schema |
| src/inventory | Atomic stock reservation, commit, expiry, release and append-only ledger |
| src/seller | Seller product/SKU and stock receipt domain services |
| src/checkout | Transactional cart-to-order checkout |
| src/payments | Idempotent sandbox charge/refund intents, HMAC webhook verification, reservation commit and commission ledger |
| src/returns | Customer return requests, seller review/receipt and optional inventory restock |
| services/processing/app/pricing.py | Deterministic integer-minor-unit price quote calculation |
| services/processing/app/feed.py | Deterministic weighted catalog-feed ranking |
| services/processing/app/recommendations.py | Category-affinity recommendations with popularity fallback |
| src/worker | BullMQ worker; scheduled reservation expiry processing |
| services/processing | FastAPI bounded pricing/feed/recommendation computation |
| packages/contracts | Shared service health and TypeScript contracts |
| compose.yaml | Local multi-service environment |

## Architecture decisions

- PostgreSQL is the system of record. Numbered SQL migrations managed by node-pg-migrate are authoritative; Kysely is the typed query layer.
- Express owns customers, sellers, catalog, stock, carts, orders, payments, refunds and settlement records.
- Protected API routes verify Clerk session tokens with the Clerk Backend SDK and resolve roles from the PostgreSQL auth_identities allow-list; token-supplied role and party-ID claims are never trusted.
- FastAPI is a bounded computation service and does not write authoritative commerce records.
- Redis backs BullMQ jobs and non-authoritative caching/scheduling.
- The web UI uses TanStack Query and calls Express endpoints. It does not host a parallel mock API or authoritative business state.

## Local setup with Docker Compose

Prerequisites: Docker Engine/Desktop with the Compose plugin.

    cp .env.example .env
    docker compose config
    docker compose up --build

Open:
- Storefront: http://localhost:3000
- Express API readiness: http://localhost:4000/api/v1/health/ready
- FastAPI docs: http://localhost:8000/docs

The Compose stack starts PostgreSQL and Redis, runs SQL migrations, then starts FastAPI, Express, the BullMQ worker and Next.js. Express calls FastAPI through the internal processing:8000 Compose address with a bounded timeout. PostgreSQL, Redis and the processing port are bound to localhost.

The BullMQ worker schedules a reservation expiry scan on startup and every 30 seconds. Each job processes up to 100 due reservations. Expiry transitions are made in PostgreSQL, not Redis.

Stop without deleting local data:

    docker compose down

To remove local database and Redis volumes (destructive to local data):

    docker compose down -v

## Seed data and demo identities

After migrations, run:

    npm run seed

Seeded local development identities:
- Customer demo: `X-Demo-Customer-ID: 1`
- Seller demo: `X-Demo-Seller-ID: 1`

With Clerk keys blank, the web UI lets you choose customer or seller mode and change the demo record ID. These headers are enabled only when `NODE_ENV` is not `production` and `DEMO_AUTH_ENABLED=true`; they are not authentication. MarketSphere now has its own Clerk development application configured for email-code sign-in/sign-up (password authentication disabled). `.env.example` includes its public publishable key and exact issuer; copy it to `.env` and add the Clerk server secret from the MarketSphere app's API keys page before testing the full sign-in-to-API flow. The trusted frontend origin defaults to `http://localhost:3000`. Do not expose the development Compose environment to the public internet.

## API slices currently available

Authentication:
- `POST /api/v1/auth/bootstrap` (verifies a Clerk session and provisions a customer only after Clerk confirms the primary email is verified)
- `GET /api/v1/auth/me` (validates a Clerk session or, for local development only, the demo identity header)

Customer:
- `GET /api/v1/catalog/products`
- `GET /api/v1/catalog/products/:productId`
- `GET /api/v1/catalog/feed` (Express loads current catalog prices/stock and delegates ranking to FastAPI)
- `POST /api/v1/catalog/recommendations` (customer identity required; bounded request-supplied preference signals)
- `GET /api/v1/cart`
- `PUT /api/v1/cart/items`
- `DELETE /api/v1/cart/items/:skuId`
- `POST /api/v1/checkout/quote` (read-only cart quote; authoritative prices come from PostgreSQL)
- `POST /api/v1/checkout`
- `GET /api/v1/orders`
- `GET /api/v1/orders/:orderId`
- `POST /api/v1/orders/:orderId/returns`
- `GET /api/v1/orders/:orderId/returns`
- `POST /api/v1/orders/:orderId/payment-intents` (local sandbox only)
- `POST /api/v1/returns/:returnId/refund-intents` (local sandbox only; received returns only)
- `POST /api/v1/payments/:paymentId/sandbox-complete` (local sandbox only)
- `POST /api/v1/webhooks/sandbox-payments` (HMAC verified)

Seller:
- `GET /api/v1/seller/warehouses`
- `GET /api/v1/seller/products`
- `POST /api/v1/seller/products`
- `PATCH /api/v1/seller/products/:productId`
- `POST /api/v1/seller/products/:productId/skus`
- `POST /api/v1/seller/skus/:skuId/stock-receipts`
- `GET /api/v1/seller/returns`
- `POST /api/v1/seller/returns/:returnId/review`
- `POST /api/v1/seller/returns/:returnId/receive`
- `GET /api/v1/seller/commissions`

See `docs/06-checkout-flow.md`, `docs/07-seller-catalog-stock-api.md`, `docs/09-reservation-expiry-worker.md` and `docs/10-sandbox-payment-lifecycle.md` and `docs/11-returns-restock-lifecycle.md` and `docs/12-seller-commission-statement.md` and `docs/13-pricing-feed-engine.md` and `docs/14-recommendation-engine.md` and `docs/15-express-processing-integration.md` and `docs/16-authentication-rbac.md` for contracts and invariants.

## Validation

    npm install
    npm run typecheck
    npm run typecheck:web
    npm test
    cd services/processing
    python -m pytest

The PostgreSQL test suite covers checkout, seller ownership/receipts, reservation expiry, sandbox charge/refund, commission accrual/reversal, seller commission statement isolation, and customer returns with seller review/restock. FastAPI tests cover deterministic pricing quotes, weighted feed ranking, category-affinity recommendations, popularity fallback, hard filters, input validation and health checks. The Docker Compose CI job builds the Next.js app, starts the complete stack, and smoke-tests the web/API/processing endpoints.

## Explicit limitations

- Customer/seller demo identity headers are development-only and are rejected in production. The app now includes Clerk email-code sign-in/sign-up, Clerk session-token verification, and verified-email customer provisioning. The MarketSphere development Clerk app is configured; its server secret must still be added to deployment secrets and a separate production instance/domain must be provisioned; support, operations, finance and platform-admin business APIs are not implemented.
- The local HMAC-signed charge/refund simulator does not connect to a real provider and does not move money. Successful sandbox charges append commission accruals; successful sandbox refunds append reversals and mark received returns refunded. Real PSP integration, credentials, failed-refund retry/reconciliation and payment credential handling remain unimplemented.
- Checkout creates a pending order and a 15-minute inventory reservation. The worker releases expired holds every 30 seconds. A successful sandbox payment commits the reservation. Shipping address capture remains unimplemented.
- Seller stock receipt adds inventory and appends a stock ledger event; stock adjustment/decrease and warehouse assignment workflows are not implemented.
- Production PSP refunds, payout/settlement execution, admin dashboards, seller approval, discounts, product reviews, shipping integrations, recommendation history/event tracking and analytics-based ranking evaluation remain assessment work. The storefront now consumes the ranked feed and category recommendations, and checkout displays the read-only server quote. A received return is not treated as refunded until a successful sandbox refund webhook.
- FastAPI provides deterministic pricing, feed and recommendation calculations. Express orchestrates requests and keeps PostgreSQL authoritative; ranking inputs still lack real popularity/event history, and recommendation profiles are supplied with each request rather than retrieved from stored user history.
- Use synthetic data and provider sandboxes only. Never submit real customer records or payment credentials.

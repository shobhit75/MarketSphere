# MarketSphere

Multi-vendor commerce, inventory and order platform for the Orion LMS Project 04 assessment.

## Monorepo layout

| Path | Responsibility |
|---|---|
| apps/web | Next.js customer storefront and seller/admin UI |
| src/api | Express REST API; authoritative marketplace business boundary |
| src/database and migrations | Kysely queries/types and SQL-first PostgreSQL schema |
| src/inventory | Inventory reservation domain logic |
| src/worker | BullMQ background worker process |
| services/processing | FastAPI processing service for pricing/feed calculations and recommendations |
| packages/contracts | Shared TypeScript contracts |
| compose.yaml | Local multi-service environment |

## Architecture decisions

- PostgreSQL is the system of record. SQL migrations managed by node-pg-migrate are the schema source of truth; Kysely is the typed query layer.
- Express owns customers, sellers, catalog, stock, carts, orders, payments, refunds and settlement records.
- FastAPI is a bounded computation service. It receives validated inputs and returns deterministic pricing/feed calculations or recommendation results. It does not own or write authoritative marketplace records.
- Redis backs BullMQ jobs and non-authoritative caching.
- The worker is a separate process from the HTTP API so it can scale and restart independently.

See docs/05-service-boundaries.md for service ownership and failure behavior, and docs/02-architecture-decisions.md for existing technology decisions.

## Local setup with Docker Compose

Prerequisites: Docker Engine/Desktop with the Compose plugin.

    cp .env.example .env
    docker compose config
    docker compose up --build

Open these local endpoints:

- Storefront: http://localhost:3000
- Express API readiness: http://localhost:4000/api/v1/health/ready
- FastAPI health: http://localhost:8000/health/ready
- FastAPI interactive docs: http://localhost:8000/docs

Compose starts PostgreSQL and Redis, runs the SQL migrations once, then starts the API, worker, processing service and web app. Database and Redis ports are bound to 127.0.0.1 for local development.

Useful commands:

    docker compose ps
    docker compose logs -f api worker processing web
    docker compose logs -f migrate
    docker compose down
    docker compose down -v

The last command deletes local database and Redis volumes. Do not use it when you need to retain local data.

## Local development without Compose

Use Node.js 22+ and Python 3.12+. Start PostgreSQL and Redis locally, then set the connection URLs in .env.

    npm install

The Express API and worker load .env through dotenv. The node-pg-migrate CLI reads DATABASE_URL from the process environment, so export it before running migrations.

PowerShell:

    $env:DATABASE_URL = "postgresql://marketsphere:marketsphere_local_dev_only_change_me@localhost:5432/marketsphere"
    npm run migrate:up
    npm run dev:api

Bash:

    export DATABASE_URL='postgresql://marketsphere:marketsphere_local_dev_only_change_me@localhost:5432/marketsphere'
    npm run migrate:up
    npm run dev:api

In separate terminals:

    npm run dev:web
    npm run dev:worker
    cd services/processing
    python -m venv .venv
    python -m pip install -r requirements.txt
    uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

The first npm install refreshes package-lock.json for the new workspace packages and dependencies. Commit that generated lockfile before switching CI to npm ci.

## Existing database and inventory work

The migrations directory remains the schema source of truth. The existing inventory reservation implementation and its PostgreSQL concurrency/idempotency tests are retained. Run database tests only against a disposable database:

    npm run typecheck
    npm test

For Python service tests:

    cd services/processing
    python -m pytest

## Current implementation boundary

The Express API now includes public catalog discovery, customer cart/checkout/order reads, seller-owned catalog and SKU management, and idempotent stock receipts. Checkout remains payment-provider neutral. The web app is still a scaffold; the separate Assessment 01 UI PR uses an in-memory mock API and is not merged into this SQL-backed API path. Payment/shipping providers, pricing/feed algorithms, recommendations, authentication and remaining marketplace workflows are still assessment work.

Never commit .env, API credentials, real customer data or payment credentials. Use synthetic records and provider sandboxes.


## Commerce API foundation

The first API slice now includes public catalog discovery and customer-scoped cart, checkout and order-read routes. See [docs/06-checkout-flow.md](docs/06-checkout-flow.md) for request contracts and local examples.

For local-only customer route testing, use `X-Demo-Customer-ID` when `DEMO_AUTH_ENABLED=true` and `NODE_ENV` is not production. This adapter is not authentication and is disabled in production. Replace it with JWT/session middleware before exposing customer routes.

Run the checkout/inventory integration tests against a disposable PostgreSQL database:

    npm test

The checkout transaction creates a pending order, allocates stock across warehouses, writes reservations and stock movements, and converts the cart atomically. Payment initiation is deliberately not simulated.


## Seller catalog and stock receipt API

Seller routes use `X-Demo-Seller-ID` only when `DEMO_AUTH_ENABLED=true` and `NODE_ENV` is not `production`. The middleware verifies the seller exists and is active. This is a development identity adapter, not authentication.

Implemented endpoints:

- `GET /api/v1/seller/warehouses`
- `GET /api/v1/seller/products`
- `POST /api/v1/seller/products`
- `PATCH /api/v1/seller/products/:productId`
- `POST /api/v1/seller/products/:productId/skus`
- `POST /api/v1/seller/skus/:skuId/stock-receipts`

See [docs/07-seller-catalog-stock-api.md](docs/07-seller-catalog-stock-api.md) for request examples, ownership rules and receipt idempotency behavior. Run the PostgreSQL and Express integration suite with `npm test`.

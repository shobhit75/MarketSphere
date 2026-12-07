# MarketSphere

Multi-vendor commerce, inventory and order platform for the Orion LMS Project 04 assessment.

## Monorepo layout

| Path | Responsibility |
|---|---|
| apps/web | Next.js storefront and seller workspace; talks to Express over HTTP |
| src/api | Express REST API; authoritative marketplace business boundary |
| src/database and migrations | Kysely typed queries and SQL-first PostgreSQL schema |
| src/inventory | Atomic stock reservation, release and append-only ledger |
| src/seller | Seller product/SKU and stock receipt domain services |
| src/checkout | Transactional cart-to-order checkout |
| src/worker | BullMQ background worker |
| services/processing | FastAPI bounded pricing/feed/recommendation computation |
| packages/contracts | Shared service health and TypeScript contracts |
| compose.yaml | Local multi-service environment |

## Architecture decisions

- PostgreSQL is the system of record. Numbered SQL migrations managed by node-pg-migrate are authoritative; Kysely is the typed query layer.
- Express owns customers, sellers, catalog, stock, carts, orders, payments, refunds and settlement records.
- FastAPI is a bounded computation service and does not write authoritative commerce records.
- Redis backs BullMQ jobs and non-authoritative caching.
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

The Compose stack starts PostgreSQL and Redis, runs SQL migrations, then starts Express, BullMQ worker, FastAPI and Next.js. PostgreSQL and Redis ports are bound to localhost.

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

The web UI lets you choose customer or seller mode and change the demo record ID. These headers are enabled only when `NODE_ENV` is not `production` and `DEMO_AUTH_ENABLED=true`. They are not authentication. Production routes return 401 until JWT/session identity and RBAC are implemented. Do not expose the development Compose environment to the public internet.

## API slices currently available

Customer:
- `GET /api/v1/catalog/products`
- `GET /api/v1/catalog/products/:productId`
- `GET /api/v1/cart`
- `PUT /api/v1/cart/items`
- `DELETE /api/v1/cart/items/:skuId`
- `POST /api/v1/checkout`
- `GET /api/v1/orders`
- `GET /api/v1/orders/:orderId`

Seller:
- `GET /api/v1/seller/warehouses`
- `GET /api/v1/seller/products`
- `POST /api/v1/seller/products`
- `PATCH /api/v1/seller/products/:productId`
- `POST /api/v1/seller/products/:productId/skus`
- `POST /api/v1/seller/skus/:skuId/stock-receipts`

See `docs/06-checkout-flow.md` and `docs/07-seller-catalog-stock-api.md` for contracts and invariants.

## Validation

    npm install
    npm run typecheck
    npm run typecheck:web
    npm test
    cd services/processing
    python -m pytest

The Docker Compose CI job also builds the Next.js app, starts the complete stack, and smoke-tests the web/API/processing endpoints.

## Explicit limitations

- Customer/seller demo identity headers are development-only; production authentication and RBAC are not implemented.
- Checkout creates a pending order and a 15-minute inventory reservation. Shipping address capture, payment initiation/webhooks, and automated reservation expiry are not implemented yet.
- Seller stock receipt adds inventory and appends a stock ledger event; stock adjustment/decrease and warehouse assignment workflows are not implemented.
- Admin dashboards, seller approval, discounts, reviews, returns/refunds, shipping, settlements, pricing/feed processing and recommendations remain assessment work.
- FastAPI is a service scaffold; its pricing/feed/recommendation algorithms are not claimed complete.
- Use synthetic data and provider sandboxes only. Never submit real customer records or payment credentials.

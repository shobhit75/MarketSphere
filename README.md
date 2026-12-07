# MarketSphere

A multi-seller marketplace backend. This repository currently contains the commerce database model (Assessment 03) and the first slice of the inventory reservation engine (Assessment 07): sellers, products, SKUs, warehouses, stock ledger, reservations, carts, orders, discounts, payments, returns and commissions.

## Stack

PostgreSQL with plain SQL migrations (node-pg-migrate), Kysely for typed queries, Vitest for tests, Node.js 20.12 or later. The wider architecture and the reasons for these choices are in [docs/02-architecture-decisions.md](docs/02-architecture-decisions.md).

## Setup

No shared or production credentials are needed. Run a local PostgreSQL and point `DATABASE_URL` at it.

```bash
docker run --name marketsphere-db -e POSTGRES_PASSWORD=dev -p 5432:5432 -d postgres:16
cp .env.example .env          # DATABASE_URL defaults to the container above
npm install
npm run migrate:up            # create the schema
npm run seed                  # optional sample data (needs the psql client)
npm test                      # applies migrations, then runs all tests
```

Other commands:

| Command | What it does |
|---|---|
| `npm run migrate:up` | Apply pending migrations |
| `npm run migrate:down` | Undo the most recent migration |
| `npm run migrate:down:all` | Undo every migration (use on a local database only) |
| `npm run typecheck` | TypeScript check |
| `npm test` | Run the test suite against `DATABASE_URL` |

Tests truncate tables, so point `DATABASE_URL` at a throwaway database, never at data you care about.

## What is in the database

Migrations live in `migrations/` and are the source of truth for the schema.

| Migration | Contents |
|---|---|
| 0001 | customers, sellers |
| 0002 | products, SKUs (composite foreign keys tie each SKU to its product's seller) |
| 0003 | warehouses, inventory balances, append-only stock ledger |
| 0004 | orders, order lines (price and seller snapshot) |
| 0005 | reservations, ledger links to reservations and orders |
| 0006 | returns, return lines (trigger stops returning more than was ordered) |
| 0007 | payments and refunds (idempotency keys, one refund per return) |
| 0008 | commission rules and the commission ledger |
| 0009 | carts and cart items (one active cart per customer) |
| 0010 | discounts and redemptions (trigger enforces usage limits and validity) |

Design rationale, the rules each constraint enforces, indexes and transaction boundaries are in [docs/03-database-model.md](docs/03-database-model.md).

## Inventory reservation

`src/inventory/reservations.ts` provides `reserveStock` and `releaseReservation`.

- **No overselling:** one conditional `UPDATE ... WHERE on_hand - reserved >= quantity` takes a row lock and re-checks the latest committed stock. Two buyers cannot both take the last unit. A `CHECK` constraint is the backstop.
- **Safe retries:** the stock ledger has a unique idempotency key. A repeated request returns the original reservation, and a key reused for a different request is rejected.
- **Auditable:** every inventory change writes a ledger row in the same transaction; the ledger can never be updated or deleted. Tests confirm ledger totals equal the inventory balance.

## Demonstrating it

`npm test` runs 44 tests, including: 25 simultaneous buyers for one unit (exactly one succeeds), 40 buyers for 10 units (exactly 10 succeed), the same idempotency key sent six times at once (one reservation), concurrent partial returns that together exceed the order, a single-use discount code redeemed by two customers at once, and the append-only ledger. A captured run is in [docs/evidence/test-run.txt](docs/evidence/test-run.txt); CI also runs it on every pull request, including a migrate-down-and-up round trip.

## Documentation

- [docs/00-foundation.md](docs/00-foundation.md), [docs/01-requirements-register.md](docs/01-requirements-register.md): requirements and how we track what is confirmed
- [docs/04-assessment-map.md](docs/04-assessment-map.md): the fifteen assessments and where each stands
- [docs/03-database-model.md](docs/03-database-model.md): database design
- [docs/migration-review.md](docs/migration-review.md): how migrations are reviewed
- [docs/10-git-collaboration.md](docs/10-git-collaboration.md): branching, commits, reviews

## Contributing

Work on a short-lived branch, open a pull request, and get a review before merging into `main`. Database changes are always reviewed by a code owner (see `.github/CODEOWNERS`). Never commit credentials; use `.env` (git-ignored) and keep `.env.example` to placeholders.

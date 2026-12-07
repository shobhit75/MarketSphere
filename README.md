# MarketSphere

A multi-seller marketplace backend. The foundation is the commerce database model: sellers, products, SKUs, warehouses, inventory, reservations, orders, payments, returns and commissions.

## Status

Work in progress. Currently in this repo:

- `docs/`: foundation notes, database model design, Git collaboration workflow
- `db/schema.sql`: reference PostgreSQL schema (PostgreSQL 14+)

## Local setup (database)

You do not need any shared or production credentials. Run a local PostgreSQL:

```bash
docker run --name marketsphere-db -e POSTGRES_PASSWORD=dev -p 5432:5432 -d postgres:16
cp .env.example .env
psql "postgresql://postgres:dev@localhost:5432/postgres" -f db/schema.sql
```

## Design

See [docs/03-database-model.md](docs/03-database-model.md) for the ER model, constraints, indexes and transaction boundaries, and [docs/10-git-collaboration.md](docs/10-git-collaboration.md) for how we branch, commit and review.

## Contributing

Work on a short-lived branch, open a pull request, and get a review before merging into `main`. Never commit credentials; use `.env` (git-ignored).

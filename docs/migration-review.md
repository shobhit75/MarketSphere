# Reviewing Database Migrations

Assessment 10 requires reviewed database migrations [BRIEF, Assessment 10]. Migrations are SQL files in `migrations/`, run by node-pg-migrate. They are the source of truth for the schema (see ADR-001 in `docs/02-architecture-decisions.md`).

## Rules for authors

1. **Never edit a migration that has been merged.** Add a new migration instead. Applied migrations are history.
2. **Every migration has both sections:** `-- Up Migration` and `-- Down Migration`. The down section undoes the up section exactly.
3. **One concern per migration**, named for what it does (`0011_add_shipments.sql`). Numbers are sequential and never reused.
4. **Run it on a clean database** and run the full round trip before opening the PR:
   ```bash
   npm run migrate:up && npm test
   npm run migrate:down:all && npm run migrate:up
   ```
5. **Prefer constraints over application checks** for rules the database can express (`CHECK`, `UNIQUE`, partial unique indexes, composite foreign keys). Use a trigger only when a declarative constraint cannot see the other rows involved.
6. **A new constraint comes with a test** in `tests/db/` that proves the database rejects the bad data, and checks the error code.
7. **Do not put secrets or environment-specific data** in a migration.

## Questions the reviewer must answer

- Does it do what the PR description says, and nothing else?
- Is the down migration correct, and does the round trip pass?
- Is it safe on a table that already has data? A new `NOT NULL` column needs a default or a backfill. A new constraint on existing rows may fail.
- Can the old application version keep running while it is applied? If not, split it into expand and contract steps (below).
- Are there foreign keys and indexes for the queries this change introduces? Is any index unnecessary write overhead?
- Does it take long locks on busy tables? Plain `CREATE INDEX` blocks writes; large tables need a different approach.
- Are triggers locking rows in a consistent order, so they cannot deadlock?
- Is there a test for every new rule?

## Safer changes on live data (expand and contract)

1. **Expand:** add the new column or table as nullable or unused. Deploy the migration first.
2. **Migrate:** backfill in small batches; deploy application code that writes both old and new.
3. **Contract:** after all code uses the new shape, add the constraint (`NOT VALID`, then `VALIDATE CONSTRAINT`) and finally drop the old column in a later migration.

Run migrations once per deployment, before the application code that depends on them is released.

## Review evidence to attach to the PR

- Output of the round-trip commands above, or a link to the green CI run.
- For any non-trivial change, the `EXPLAIN` plan of the query an index is meant to serve.

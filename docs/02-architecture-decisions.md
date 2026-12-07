# Architecture Decisions

Tags: **[BRIEF]** in the general project brief. **[DECIDED]** chosen by the project owner. **[USER-STATED]** told to us, not yet verified against handbook text. **[PREDICTED]** our inference.

The brief says a technically valid alternative is acceptable if the trade-off is explained, so each decision records the alternatives.

## ADR-001: SQL migrations as source of truth, Kysely for queries [DECIDED]

**Context.** The schema relies on composite foreign keys, partial unique indexes, `CHECK` constraints, generated columns and a trigger. The brief requires the learner to choose and justify the query layer [BRIEF].

**Decision.** Standalone SQL migration files define structure and database-level invariants. Kysely provides typed application queries. Express owns business rules and transaction orchestration. PostgreSQL is the final authority on integrity.

**Alternatives considered.**

| Option | Why not chosen |
|---|---|
| Prisma | Partial indexes, triggers and composite-FK ownership rules need hand-written SQL anyway, so the schema would live in two places |
| Drizzle | Viable. More ORM-oriented schema management than we want when SQL is the source of truth |
| Raw `pg` | No type safety without extra work |

**Rule.** A TypeScript type never stands in for a database constraint. Types document intent; constraints enforce it. Constraint violations are caught and mapped to API errors (for example SQLSTATE `23505` to 409, `23514` to 422).

**Open item [PREDICTED].** The migration runner is not chosen yet. Candidates that keep plain SQL files: dbmate, node-pg-migrate (SQL mode), graphile-migrate. Kysely types are generated from the migrated database (for example with kysely-codegen), never the other way round.

## ADR-002: FastAPI is a stateless computation service [DECIDED]

**Context.** The brief requires a separate FastAPI service for a "clearly bounded processing, analytics, or integration" responsibility, and no duplicated authoritative data across services [BRIEF]. Its responsibilities come from Assessments 05 and 06 [USER-STATED, unverified]:

- Assessment 05, pricing and feed engine: promotion rules, commission calculation, price imports, catalog normalization, bulk feed processing, deterministic results.
- Assessment 06, recommendation service: recommendation and discovery endpoints, synthetic browsing and purchase data, explainable fallback when no history exists.

**Decision.**

- FastAPI **computes**; it never owns authoritative business data and never writes orders, stock, payments or settlements.
- Express calls FastAPI through an explicit HTTP contract with timeouts, retries and a service credential, then **validates and persists** the result.
- Python pricing/feed and recommendations are **separate FastAPI modules** with independent interfaces and tests, sharing one deployment initially.
- **Commission calculation is not settlement.** FastAPI may calculate commission and seller amount. Express owns settlement: eligibility check, authoritative rule lookup, validating the calculation, recording the payable amount, ledger entries, status tracking, and duplicate prevention.

```
Express --POST /pricing/commission--> FastAPI --JSON--> Express --validate+persist--> PostgreSQL
Next.js -> Express -> FastAPI /recommendations -> results -> Next.js
```

**Why.** A computational service must not become a second financial authority (brief: avoid duplicating authoritative data).

**Consequences for the schema and code.**

1. Commission rules stay authoritative in PostgreSQL. Express sends inputs (amount, seller, category, as-of date) to FastAPI; the stored `commissions.rate_bps` snapshot is what audits are run against.
2. Settlement duplicate prevention is a database constraint (for example one settlement line per order line), not a service-level promise.
3. Calculation is deterministic and integer-based (basis points on minor units) so Express can re-verify any result. The rounding rule must be written down once and tested in both languages.
4. Bulk feed imports are idempotent batches (batch id plus per-row keys), with failed rows recorded for controlled recovery [BRIEF R12].
5. Recommendations read an explicit input dataset or a non-authoritative analytics projection (synthetic browse and purchase events), through a read-only database role if they read PostgreSQL at all. Cached in Redis. A fallback path (for example popularity or category based) is required when a user has no history.

## ADR-003: Frozen technology stack [DECIDED]

| Layer | Decision |
|---|---|
| Frontend | Next.js (App Router) + TypeScript |
| State / data | TanStack Query |
| Backend | Node.js + Express |
| Query layer | Kysely |
| Database | PostgreSQL |
| Schema / migrations | Standalone SQL |
| Processing service | Python + FastAPI |
| Validation | Pydantic (Python) + Zod (Node/Next) |
| Jobs | Redis + BullMQ |
| Authentication | JWT/session + RBAC |
| Testing | Jest + Supertest, pytest + HTTPX, Playwright |

## Service ownership (brief R8)

| Owner | Entities |
|---|---|
| Express | Users, customers, sellers, catalog, SKUs, inventory, reservations, carts, orders, payments, refunds, returns, commissions, settlements, reviews, shipping, discounts, disputes |
| FastAPI | None authoritative. Derived outputs only: recommendation results, import validation reports |
| PostgreSQL | System of record for all of the above, including stock ledger and audit history |
| Redis | Job queues and caches only; nothing durable |

## Still unverified

- The Assessment 05 and 06 requirements above come from your notes, not from handbook text we have seen. Paste those sections to move them to [BRIEF].
- Whether Assessment 03 or 10 add requirements beyond the general brief.

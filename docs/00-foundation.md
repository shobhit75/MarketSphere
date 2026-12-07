# Foundation and Architecture

## Source-of-truth convention (used in all 15 assessments)

Every claim in our docs carries one of three tags:

- **[CONFIRMED]**: stated in the handbook text or the assessment brief. Needs a quote or page reference once we have the handbook.
- **[USER-STATED]**: told to us in chat, handbook not yet seen.
- **[PREDICTED]**: our inference about what is required or what an evaluator will ask.

### Register as of now

| Item | Tag |
|---|---|
| There are 15 assessments | USER-STATED |
| Assessment 03 is "Database model" | USER-STATED |
| Assessment 10 is "Git collaboration and reviews" | USER-STATED |
| Domain covers sellers, products, SKUs, warehouses, inventory, reservations, orders, payments, returns, commissions | USER-STATED |
| Evidence required: source code in GitHub with meaningful commit history; README (setup, design, usage); automated tests plus a captured test run or CI result; screenshots / recording / API collection / logs / live URL as appropriate | USER-STATED (pasted deliverables list) |
| A live URL is optional ("as appropriate to the assessment") | USER-STATED, verify per brief |
| PostgreSQL as the database | PREDICTED (our choice; handbook may name another) |
| Money as integer minor units | PREDICTED (our design choice) |
| Evaluator questions in 03-database-model.md | PREDICTED |

**Action:** paste the handbook sections for A03 and A10 (and the general evidence rules). We then promote tags from PREDICTED to CONFIRMED or correct them.

## Architecture decisions (all PREDICTED until checked against the handbook)

1. **Database first.** The schema is the source of truth for correctness; the application layer assumes the database rejects invalid states.
2. **Constraints over convention.** Anything that can be a PK, FK, UNIQUE, CHECK or partial unique index is one. Triggers only where a declarative constraint cannot express the rule.
3. **Migrations, not hand-run SQL.** `schema.sql` is the reference snapshot; real work lives in versioned migration files.
4. **Idempotency keys** on anything triggered externally (order placement, payments).
5. **Snapshots on facts that must not change** (unit price, commission rate on an order line).

## Proposed repo layout

```
/docs
  00-foundation.md
  03-database-model.md
  10-git-collaboration.md
/db
  schema.sql            reference snapshot
  migrations/           versioned changes
  seed/seed.sql         sample data
/tests
  db/                   constraint and transaction tests
.github/
  workflows/ci.yml      runs tests against a Postgres service container
  pull_request_template.md
README.md
```

## Open questions for the handbook

- Required language, framework and database?
- Is a running API required for A03, or only schema, migrations and tests?
- Is the 15-assessment work one repo or one per assessment?
- Is collaboration (A10) assessed on a team repo or on our own history?

---
**Update:** the project brief has now been provided. The authoritative requirements list and the schema gap analysis are in [01-requirements-register.md](01-requirements-register.md); where it conflicts with the register above, it wins.

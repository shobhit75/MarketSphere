# Requirements Register and Schema Gap Analysis

## Tags

- **[BRIEF]**: stated in the MarketSphere learner project brief (general sections 1 to 5, pasted by the user). Add the page number when we cite it in a README.
- **[USER-STATED]**: told to us in chat; not in the brief text we have.
- **[PREDICTED]**: our inference.

The pasted text is the *general* project brief. It does **not** contain the Assessment 03 or Assessment 10 specific wording, so anything about those two assessments beyond the general brief stays USER-STATED or PREDICTED until that text arrives.

## 1. Confirmed by the brief

| # | Requirement | Tag |
|---|---|---|
| R1 | Roles: customer, seller, warehouse operator, support agent, marketplace administrator | BRIEF |
| R2 | Core modules: catalog, variants/SKUs, seller onboarding, inventory, cart, checkout, orders, discounts, payment, shipping, returns/refunds, reviews, seller settlements | BRIEF |
| R3 | Operators manage sellers, commissions, disputes and marketplace reporting | BRIEF |
| R4 | PostgreSQL is the system of record; schemas, constraints, transactions, indexes **and migrations** appropriate to the domain | BRIEF |
| R5 | ORM / query layer is chosen by the learner and **justified** | BRIEF |
| R6 | Next.js (App Router) + TypeScript frontend; Node.js/Express REST API; FastAPI service for a bounded processing/analytics/integration job; Redis for caching and jobs | BRIEF |
| R7 | Use transactions for operations that succeed or fail together; **document concurrency-control decisions** | BRIEF |
| R8 | Document which service owns each data entity; no duplicated authoritative data across services | BRIEF |
| R9 | Validate all untrusted input server-side | BRIEF |
| R10 | Consistent response/error format, pagination, filtering, request IDs, versioning | BRIEF |
| R11 | Secrets out of source control; commit only a safe `.env.example` | BRIEF |
| R12 | Background jobs retry-safe and idempotent; record failed jobs with a controlled recovery path | BRIEF |
| R13 | Health/readiness endpoints, structured logs, metrics, graceful shutdown | BRIEF |
| R14 | JWT/session auth with refresh/revocation, RBAC and resource-level authorization | BRIEF |
| R15 | External services: timeouts, retries, auth, **webhook verification**, idempotency; sandbox payments | BRIEF |
| R16 | Testing: Jest/Vitest, Supertest, pytest, HTTPX, React Testing Library, Playwright; unit, API, integration, e2e, security and failure-path tests | BRIEF |
| R17 | Docker, Docker Compose, GitHub Actions; OpenAPI/Swagger and a Postman collection | BRIEF |
| R18 | Hosting: cloud VM or managed host, DNS, HTTPS, reverse proxy, backups, monitoring | BRIEF (whole project; whether A03 needs a live URL is unconfirmed) |
| R19 | A technically valid alternative is acceptable if the trade-off is explained | BRIEF |

## 2. Earlier predictions, now resolved

| Earlier prediction | Result |
|---|---|
| PostgreSQL as the database | Confirmed (R4) |
| Migrations rather than hand-run SQL | Confirmed (R4) |
| Node + Express backend | Confirmed (R6); the repo will need TypeScript or JavaScript decided (brief requires TypeScript for the frontend only) |
| `.env.example` with placeholders only | Confirmed (R11) |
| Idempotency keys on externally triggered operations | Supported by R12 and R15 |
| Money as integer minor units | Still our design choice; keep and justify |
| CI runs tests against a Postgres service container | Fits R17; still our choice |
| Evaluator questions in `03-database-model.md` | Still predicted. R7 and R8 make the concurrency and service-ownership questions much more likely |

## 3. Gap analysis: `db/schema.sql` vs the module list

The first schema covers the commerce core. The brief asks for more.

| Module / requirement | Status | Missing tables (proposed) |
|---|---|---|
| Catalog, variants/SKUs | Covered | optional `categories`, `product_images` |
| Seller onboarding | Partial (`sellers.status` only) | onboarding fields or `seller_applications` (documents, review decision, reviewer) |
| Inventory | Covered | `stock_movements` append-only ledger for audit and reconciliation |
| Cart | **Missing** | `carts`, `cart_items` (reservations already model the hold) |
| Checkout / orders | Covered | `addresses`, `order_status_history` |
| Discounts | **Missing** | `discounts`, `discount_redemptions`, per-line allocation on orders |
| Payment | Partial | `payment_events` (deduplicate verified webhooks, R15) |
| Shipping | **Missing** | `shipments`, `shipment_items`, `shipment_events` (tracking) |
| Returns / refunds | Covered | none |
| Reviews | **Missing** | `reviews` tied to `order_items` (verified purchase, one per item) |
| Seller settlements | **Missing** | `settlements`, `settlement_lines` referencing the commission ledger |
| Disputes (R3) | **Missing** | `disputes` linked to order or return, assigned support agent |
| Auth, RBAC, resource-level authz (R14) | **Missing** | `users`, `roles`/`user_roles`, `seller_members` (which users act for which seller), `refresh_tokens` (revocation) |
| Failed-job record (R12) | **Missing** | `job_failures` or an outbox table |
| Request IDs / audit (R10) | **Missing** | `audit_log` |

Structural change implied by R1 and R14: introduce a `users` table and make `customers` and `sellers` role profiles of it, instead of three unrelated identity tables.

## 4. Service ownership (R8), proposed

- **Express owns every transactional entity:** users, sellers, catalog, inventory, reservations, carts, orders, payments, returns, commissions, settlements, reviews, discounts, shipments, disputes.
- **FastAPI owns no authoritative business entity.** It reads from PostgreSQL (preferably through views or a read role) and writes only its own derived output (for example report snapshots, anomaly flags). [PREDICTED] The brief says its responsibility is "described in the assessments", which we have not seen.
- **Redis owns nothing durable:** cache and job queue only.

## 5. Decision to justify (R5): query layer

Our schema relies on features ORMs often model poorly: composite foreign keys, partial unique indexes, `CHECK` constraints, a trigger, generated columns. Options:

| Option | For | Against |
|---|---|---|
| Prisma | Typed client, popular, good DX | Partial indexes, triggers and some checks live in hand-written SQL migrations; composite FK modelling is awkward |
| Drizzle or Kysely + SQL migrations | Typed queries while keeping SQL migrations as the source of truth; easy `UPDATE ... WHERE on_hand - reserved >= q` | Less hand-holding than Prisma |
| Raw `pg` + migration tool | Maximum control | No type safety without extra work |

**Recommendation [PREDICTED, needs your decision]:** SQL migrations as source of truth plus Kysely or Drizzle for typed queries, because the database enforces the business rules (R7) and the atomic stock update is a conditional SQL statement. The justification goes in the README.

## 6. Open questions

1. Paste the **Assessment 03 and Assessment 10 specific text**, if separate from this brief (deliverables, marking criteria, deadlines).
2. What is the FastAPI service's bounded responsibility? Likely candidates: sales analytics, settlement calculation, fraud/anomaly checks.
3. Does A03 need only the schema, migrations and tests, or also running APIs?
4. Is TypeScript required for the Express service, or only for the frontend?

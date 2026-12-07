# Assessment 03: Commerce Database Model

Tags: **[USER-STATED]** told to us, handbook not yet seen. **[PREDICTED]** our inference. Nothing here is CONFIRMED until we check it against the handbook.

## 1. Scope

Entities named by the user [USER-STATED]: sellers, products, SKUs, warehouses, inventory, reservations, orders, payments, returns, commissions. Deliverables expected [USER-STATED]: committed source with meaningful history, README (setup, design, usage), automated tests with a captured run or CI result, and supporting evidence (screenshots, recording, logs and so on). The design below is [PREDICTED]. The executable version is `schema.sql`.

## 2. ER model

```mermaid
erDiagram
    SELLERS ||--o{ PRODUCTS : lists
    PRODUCTS ||--o{ SKUS : "has variants"
    SKUS ||--o{ INVENTORY : "stocked as"
    WAREHOUSES ||--o{ INVENTORY : holds
    INVENTORY ||--o{ RESERVATIONS : "held against"
    CUSTOMERS ||--o{ ORDERS : places
    ORDERS ||--|{ ORDER_ITEMS : contains
    SKUS ||--o{ ORDER_ITEMS : "sold as"
    ORDERS ||--o{ RESERVATIONS : "holds stock"
    ORDERS ||--o{ PAYMENTS : "charged by"
    ORDERS ||--o{ RETURNS : "may have"
    RETURNS ||--|{ RETURN_ITEMS : contains
    ORDER_ITEMS ||--o{ RETURN_ITEMS : "returned as"
    RETURNS ||--o{ PAYMENTS : "refunded by"
    ORDER_ITEMS ||--o{ COMMISSIONS : "earns"
    RETURN_ITEMS ||--o| COMMISSIONS : "reverses"
    SELLERS ||--o{ COMMISSIONS : owed
    SELLERS ||--o{ COMMISSION_RULES : "has rates"
```

Key shape decisions:

- **SKU, not product, is what is stocked and sold.** Product is the listing; SKU is the purchasable variant.
- **Inventory is keyed by (sku, warehouse)** with `on_hand` and `reserved`. Available stock is derived (`on_hand - reserved`), never stored.
- **Order lines snapshot price and seller.** Later catalogue changes must not rewrite history.
- **Commissions are an append-only ledger.** Accrual on sale, reversal on return.

## 3. Business rules mapped to enforcement

| Rule | Enforced by |
|---|---|
| Stock can never go negative | `CHECK (on_hand >= 0)` |
| Reserved never exceeds on hand (no oversell) | `CHECK (reserved <= on_hand)` plus atomic conditional UPDATE |
| An order line's seller is the SKU's real owner | Composite FKs: `products(id, seller_id)`, `skus(id, seller_id)`, `order_items(sku_id, seller_id)` |
| Reservation points at a real stock row | Composite FK to `inventory(sku_id, warehouse_id)` |
| Same SKU/warehouse not duplicated in one order | `UNIQUE (order_id, sku_id, warehouse_id)` |
| Order placement is retry-safe | `UNIQUE (orders.idempotency_key)` |
| Payment webhook / retry is duplicate-safe | `UNIQUE (payments.idempotency_key)`, partial unique on `provider_ref` |
| Refund must reference a return; a charge must not | `CHECK ((kind='refund') = (return_id IS NOT NULL))` |
| Cannot return more than purchased (cumulative) | Trigger `enforce_return_quantity` (locks the order line `FOR UPDATE`) |
| One commission accrual per order line; one reversal per return line | Partial unique indexes |
| Commission rate is auditable after rules change | `rate_bps` snapshotted on every ledger row |
| Money is exact | Integer minor units, no floats |
| Rule effective windows are sane | `CHECK (effective_to > effective_from)` |

What the schema deliberately does **not** enforce (application and transaction logic): valid status transitions, "order total equals sum of lines", refund amount not exceeding amount paid. [PREDICTED] An evaluator may press on these; the honest answer is in section 5.

## 4. Indexes and the query each serves

| Index | Serves |
|---|---|
| `orders (customer_id, created_at DESC)` | "My orders", newest first |
| `orders (status) WHERE pending/confirmed` | Ops queue of unfinished orders (partial, small) |
| `reservations (expires_at) WHERE status='active'` | Expiry sweeper scans only live holds |
| `reservations (sku_id, warehouse_id)` | FK lookups; reconcile `reserved` against sum of active holds |
| `order_items (seller_id)` | Seller sales reports and payouts |
| `commissions (seller_id, created_at)` | Seller statement for a period |
| `products (category) WHERE active` | Category browse |
| `commission_rules (seller_id, category, effective_from)` | Rate lookup at sale time |
| Unique on `lower(email)` | Case-insensitive identity |

Every FK column has an index so cascades and joins do not scan. The primary key on `inventory (sku_id, warehouse_id)` covers the hottest lookup. [PREDICTED] Ready to demonstrate with `EXPLAIN` on three of these.

## 5. Transaction boundaries

Principle: one business fact, one transaction; no external call (payment provider) inside a transaction holding row locks.

**T1: Reserve stock** (checkout start)
```sql
UPDATE inventory
   SET reserved = reserved + :q, updated_at = now()
 WHERE sku_id = :s AND warehouse_id = :w
   AND on_hand - reserved >= :q;      -- 0 rows updated => insufficient stock
INSERT INTO reservations (...);        -- same transaction
```
The conditional UPDATE is the concurrency control: row lock plus predicate, no read-then-write race. Multi-line carts lock rows in a consistent order (sort by sku_id, warehouse_id) to avoid deadlocks.

**T2: Place order**: insert order, items (price and seller snapshot), link reservations. Idempotency key makes retries safe.

**T3: Payment result** (webhook): insert or update the payment keyed by idempotency key; on success set the order to `paid`, mark reservations `committed`, decrement `on_hand` and `reserved` together, and write commission accruals. All one transaction so we never have "paid but stock still reserved" or "paid with no commission".

**T4: Expire or cancel**: set reservations `released` or `expired` and decrement `reserved`, guarded by `WHERE status='active'` so a double run is a no-op.

**T5: Return and refund**: insert return and return items (trigger guards quantity); on receipt optionally restock (`on_hand += q`); insert refund payment and commission reversal together.

Isolation: READ COMMITTED is sufficient because correctness comes from atomic conditional updates and unique constraints. SERIALIZABLE with retry is the alternative if asked.

## 6. Likely evaluator questions [PREDICTED]

1. **How do you stop two buyers taking the last unit?** Conditional UPDATE plus `CHECK (reserved <= on_hand)`; the second transaction updates 0 rows and fails cleanly.
2. **Why separate reservations from inventory counts?** The count gives fast availability; reservations give a recoverable record (expiry, audit, reconciliation).
3. **Why composite FKs for seller?** Prevents an order line claiming a seller who does not own the SKU. Tradeoff: one denormalised column.
4. **Why snapshot price and commission rate?** History must survive price and rule changes.
5. **Why is `commissions` append-only?** Auditability; returns create reversals rather than edits.
6. **Which normal form, and where did you denormalise?** Roughly 3NF. Denormalised on purpose: `skus.seller_id`, `order_items.seller_id`, price and rate snapshots, each with a stated reason.
7. **What if a return is partially refunded?** Return items carry quantity; refund amount derives from line price times quantity; the commission reversal uses the snapshotted rate.
8. **How do you handle a payment webhook delivered twice?** Idempotency key unique; second insert conflicts and is treated as success.
9. **What prevents a deadlock?** Consistent lock ordering; no network calls inside transactions.
10. **Where would you partition or scale?** Orders and ledger by time; inventory stays hot and small.
11. **What is not enforced in the database?** Status transitions and total consistency. Mitigation: a state-machine function or trigger and a tested reconciliation query.
12. **Show a migration that is safe on a live table.** Add nullable column, backfill in batches, then add the constraint `NOT VALID` and `VALIDATE` it.

## 7. Test plan for the evidence pack

Run against a throwaway Postgres in CI (service container; no shared password):

- Oversell: two concurrent reservations for the last unit; exactly one succeeds.
- Constraint tests: negative stock, wrong seller on an order line, duplicate idempotency key, refund without return.
- Return trigger: returning more than purchased fails; two concurrent partial returns cannot exceed the total.
- Commission: one accrual per line; reversal links to the return line.
- Expiry sweep twice leaves `reserved` unchanged on the second run.

Capture the test output and `EXPLAIN` plans as evidence, with screenshots of the ER diagram.

## 8. Open questions for the handbook

- Are particular tables, fields or an ER notation mandated?
- Are tests required in a specific language or framework?
- Must the schema be demonstrated with data (seed script) or only be reviewable?
- Are returns and commissions in scope for A03, or later assessments?

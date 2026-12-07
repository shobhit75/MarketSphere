# Assessment 03 — Commerce database model

## Schema authority

PostgreSQL is the system of record. The numbered SQL migrations in `migrations/` are authoritative; Kysely types describe the TypeScript query surface and do not replace database constraints.

## Entity groups

| Domain | Tables | Key relationships and invariants |
|---|---|---|
| Parties | customers, sellers | Customer/seller email uniqueness is case-insensitive; seller lifecycle is constrained |
| Catalog | products, skus | Product belongs to one seller; composite FK `(product_id, seller_id)` prevents a SKU from claiming another seller |
| Fulfilment | warehouses, inventory | Inventory primary key is `(sku_id, warehouse_id)`; non-negative stock and `reserved <= on_hand` |
| Stock audit | stock_movements | Append-only trigger; unique idempotency key; movement deltas constrained by movement kind |
| Reservations | reservations | Reservations reference a real inventory balance; active-reservation expiry index |
| Orders | orders, order_items | Customer owns order; line records snapshot seller and unit price; composite SKU/seller FK prevents cross-seller line ownership |
| Checkout | carts, cart_items | One active cart per customer; one SKU row per cart; quantities must be positive |
| Checkout binding | orders.checkout_cart_id | A cart may be converted into at most one order; idempotency key is unique per order |
| Discounts | discounts, discount_redemptions | Exactly one discount kind; trigger serializes redemption-limit checks by locking the discount row |
| Payments | payments | Unique idempotency key/provider reference; at most one refund row per return |
| Returns | returns, return_items | Trigger locks order line and prevents cumulative accepted return quantity from exceeding purchased quantity |
| Commission ledger | commission_rules, commissions | Rate bounds; one accrual per order item and one reversal per return item |

## Important database safeguards

- **Seller ownership:** composite foreign keys tie SKU seller IDs to their owning product and order line seller IDs to their SKU.
- **No negative inventory:** inventory checks reject negative on-hand/reserved quantities and reserved stock above on-hand stock.
- **No overselling:** the reservation service performs a conditional inventory update; the database check is the final invariant.
- **Immutable stock history:** the stock movement trigger rejects UPDATE and DELETE. Each movement uses a unique idempotency key.
- **Discount abuse resistance:** the redemption trigger locks the discount row, validates its time window and limits, then allows the redemption.
- **Return quantity safety:** the return trigger serializes cumulative-return validation on the corresponding order item.
- **Duplicate payment/refund protection:** provider refs and idempotency keys are unique; partial unique index permits only one refund per return.
- **Single checkout per cart:** partial unique index prevents one cart from creating two different orders.

## Transaction boundaries

### Checkout

The Express checkout operation locks the customer's active cart and performs the following inside one PostgreSQL transaction:

1. Validate the cart and re-read sellable SKU prices/currencies from PostgreSQL.
2. Insert a pending order with its idempotency key and cart binding.
3. Allocate quantities across warehouses in deterministic SKU/warehouse order.
4. Reserve inventory using a conditional update for each allocation.
5. Insert order lines and append-only stock movements.
6. Mark the cart converted.

Any unavailable item, non-sellable SKU or database error rolls back the order, every reservation and every ledger entry. No payment is charged during checkout; the order remains pending while reservations expire after the configured hold period.

### Returns and discounts

Return quantity checks serialize on order-item rows. Discount redemption-limit checks serialize on discount rows. Both are enforced by database triggers because row-local CHECK constraints cannot safely validate aggregate quantities across records.

### Payment and commission

Payment rows are idempotent and provider references are unique. The commission ledger records accrual/reversal entries without mutating past amounts. Settlement execution remains an Express-owned process; the Python service may calculate a proposed commission amount but does not write the financial ledger.

## Indexing and access patterns

The schema includes indexes for customer order history, seller catalog filtering, active product categories, SKU lookup, warehouse inventory, active reservation expiry, order lines, return lookup, payment lookup, seller commission history and active cart discovery. Pagination and query plans should be revisited using measured access patterns as the API grows.

## Migration discipline

- Add a new numbered migration; never edit an already-applied migration.
- Review both Up and Down sections and test on a clean PostgreSQL database.
- Run a migration down/up round-trip in CI.
- Use expand-and-contract changes for columns consumed by rolling application deployments.
- Do not run destructive down migrations against production data.

# Assessment 02: Commerce Backend APIs (design)

Tags: **[BRIEF]** in the project brief. **[DECIDED]** chosen earlier by the project owner. **[PROPOSED]** our recommendation, awaiting confirmation. Section 11 lists the decisions we need.

## 1. Scope

Brief objective [BRIEF]: implement seller onboarding, catalog, variants, cart, checkout, orders, promotions, returns, reviews and settlement APIs **with clear state transitions**. Acceptance [BRIEF]: business behaviour is enforced by the backend, not simulated in a UI; tests include success, invalid input, authorization/boundary and failure paths; errors are safe; the learner can explain the design and make a small change in review.

Express owns every entity here (ADR-002). Real payment and shipping providers are Assessment 08; this assessment uses a **sandbox payment simulator** behind the same interface so the checkout flow is complete and demonstrable [PROPOSED].

## 2. API conventions [BRIEF section 5]

| Concern | Decision |
|---|---|
| Versioning | `/api/v1/...` |
| Success body | `{ "data": ..., "meta": { "requestId": "..." } }`; lists add `meta.nextCursor` |
| Error body | `{ "error": { "code": "INSUFFICIENT_STOCK", "message": "...", "details": [...] }, "meta": { "requestId": "..." } }`; never stack traces, SQL or internals |
| Request ID | Accept `X-Request-Id` or generate one; return it; include in every log line |
| Pagination | Keyset: `?limit=` (default 20, max 100) and `?cursor=`; stable ordering by `(created_at, id)` |
| Filtering | Query params per list endpoint (category, price range, status, seller) |
| Validation | Zod schema per route, server-side, rejects unknown fields; 422 with field-level `details` |
| Idempotency | `Idempotency-Key` header required on checkout, payment confirmation, return creation, refund, settlement run; same key + same body replays the original response; same key + different body returns 409 |
| Money | Integer minor units + ISO currency, never floats |
| Status codes | 400 malformed, 401 unauthenticated, 403 not allowed, 404 not found (also used to hide other users' resources), 409 conflict or invalid transition, 422 validation, 429 rate limited (A04) |
| Health | `GET /healthz` (process up), `GET /readyz` (database reachable) |

Error codes map from `DomainError.code` (already used in `src/inventory`) and from PostgreSQL SQLSTATE: `23505` to 409, `23514` to 422 or 409, `23503` to 422.

## 3. Actors and authorization [PROPOSED]

Roles used in this assessment: **customer**, **seller**, **admin**. Warehouse operator and support agent [BRIEF roles] are added with shipping and disputes later.

- Minimal JWT access tokens carrying `sub` and `role`; a `users` table with a password hash (argon2 or bcrypt). Refresh tokens, revocation, rate limits and upload safety are **Assessment 04** and are deliberately not built here.
- Authorization is checked in the service layer, not only in route middleware:
  - role check (can this role call this endpoint),
  - **resource check** (does this seller own this product; does this customer own this order). Not-owned resources return 404.
- Public, unauthenticated: product browse and detail, review list.

## 4. State machines

Every transition is validated against one table per entity, applied with a guarded update (`UPDATE ... WHERE id = $1 AND status = $expected`). Zero rows means the state changed under us, which returns 409 instead of silently overwriting. Each change writes an audit row (`order_status_history` and similar). [PROPOSED]

```
Seller     pending -> active | rejected          active <-> suspended
Product    draft -> active -> archived           (archived is final)
Order      pending -> paid | cancelled
           paid -> fulfilled | cancelled          (cancel after payment triggers refund)
Order line pending -> fulfilled | cancelled      (partial fulfilment: order is fulfilled when no line is pending)
Return     requested -> approved | rejected
           approved -> received -> refunded
Settlement open -> approved -> paid              (open can also be voided)
Review     published <-> hidden                  (moderation by admin)
```

Existing `orders.status` allows `confirmed`, which nothing needs; the new migration replaces the set with `pending, paid, fulfilled, cancelled`. Sellers gain `rejected`.

## 5. Endpoints

`R` = role: C customer, S seller, A admin, P public.

### Seller onboarding
| Method and path | R | Notes |
|---|---|---|
| `POST /auth/register` | P | Creates a customer account |
| `POST /auth/login` | P | Returns access token |
| `POST /sellers/apply` | C | Customer applies to become a seller; creates a `pending` seller |
| `GET /sellers/me` | S | Own profile and onboarding status |
| `POST /admin/sellers/:id/approve`, `/reject`, `/suspend`, `/reinstate` | A | Guarded transitions; reject and suspend require a reason; reviewer and time recorded |

### Catalog, variants, stock
| Method and path | R | Notes |
|---|---|---|
| `POST /seller/products`, `PATCH /seller/products/:id` | S | Only for own products; seller must be `active` |
| `POST /seller/products/:id/publish`, `/archive` | S | Publish requires at least one active SKU |
| `POST /seller/products/:id/skus`, `PATCH /seller/skus/:id` | S | Variants; SKU code unique; price changes never alter existing order lines |
| `POST /seller/skus/:id/stock` | S | Receipt or adjustment, written through the stock ledger with an idempotency key |
| `GET /products` | P | Filters: `category`, `q`, `minPrice`, `maxPrice`, `seller`; only active products with stock info; keyset pagination |
| `GET /products/:id` | P | Product with SKUs and availability |

### Cart
| Method and path | R | Notes |
|---|---|---|
| `GET /cart` | C | Current items with live prices and availability |
| `PUT /cart/items/:skuId` | C | Set quantity (0 removes); rejects inactive SKUs |
| `POST /cart/discount` | C | Preview a code against the cart without redeeming |

### Checkout and payment
| Method and path | R | Notes |
|---|---|---|
| `POST /checkout` | C | `Idempotency-Key` required. One transaction: validate cart, reserve stock for each line, snapshot prices and sellers, apply discount, create `pending` order, mark cart `converted`. Returns the order |
| `POST /payments/sandbox/confirm` | C | Simulates a provider callback for an order; `Idempotency-Key` required |
| `POST /payments/webhook` | P | Same handler as above with signature verification and event deduplication; hardened in Assessment 08 |

### Orders and fulfilment
| Method and path | R | Notes |
|---|---|---|
| `GET /orders`, `GET /orders/:id` | C | Own orders only |
| `POST /orders/:id/cancel` | C | Allowed while `pending` (releases stock) or `paid` and unfulfilled (refund) |
| `GET /seller/orders` | S | Only lines belonging to this seller |
| `POST /seller/order-lines/:id/fulfil` | S | Only own lines on paid orders; decrements `on_hand` and `reserved` via a ledger `commit` movement |

### Promotions
| Method and path | R | Notes |
|---|---|---|
| `POST /seller/discounts`, `POST /admin/discounts` | S, A | Seller codes are limited to that seller's products |
| `PATCH /.../discounts/:id` | S, A | Disable, change limits |

### Returns and refunds
| Method and path | R | Notes |
|---|---|---|
| `POST /orders/:id/returns` | C | Only fulfilled lines, only within the return window, quantity bounded by the database trigger |
| `POST /returns/:id/approve`, `/reject`, `/receive` | S, A | Seller for own lines; admin for any |
| `POST /returns/:id/refund` | A | Creates the refund payment (database allows one per return), writes the commission reversal, optionally restocks |

### Reviews
| Method and path | R | Notes |
|---|---|---|
| `POST /products/:id/reviews` | C | Only for a product the customer received (a fulfilled order line); one review per order line |
| `GET /products/:id/reviews` | P | Paginated; published only |
| `POST /admin/reviews/:id/hide` | A | Moderation |

### Settlements
| Method and path | R | Notes |
|---|---|---|
| `POST /admin/settlements/run` | A | For a period: create one settlement per seller from commission-ledger rows that are past the return window and not yet settled. Idempotent |
| `GET /seller/settlements`, `GET /seller/settlements/:id` | S | Own statements with line detail |
| `POST /admin/settlements/:id/approve`, `/pay`, `/void` | A | Guarded transitions |

## 6. Schema additions (migrations 0011 onward) [PROPOSED]

| Migration | Contents |
|---|---|
| 0011 users | `users(id, email, password_hash, role, created_at)`; `customers.user_id` and `sellers.user_id` unique foreign keys |
| 0012 onboarding | `sellers`: add `rejected` status, `rejection_reason`, `reviewed_by`, `reviewed_at`; same for suspension reason |
| 0013 order lifecycle | Replace order status set; `order_status_history(order_id, from, to, actor, at)`; `order_items.status` (`pending`, `fulfilled`, `cancelled`) with `fulfilled_at`; `orders.shipping_address jsonb` |
| 0014 reviews | `reviews(order_item_id unique, product_id, customer_id, rating 1 to 5, body, status)` with a composite FK so the reviewer must own the order line |
| 0015 settlements | `settlements(seller_id, period_start, period_end, status, total_minor)`; `settlement_lines(settlement_id, commission_id UNIQUE)` so a commission row can be settled once |
| 0016 request idempotency | `idempotency_keys(key, scope, request_hash, response, created_at)` for replaying API responses |
| 0017 audit | `audit_log` for admin actions (seller decisions, moderation, settlement approval) |

The unique `settlement_lines.commission_id` is the duplicate-settlement guard, the same way `payments_one_refund_per_return_uq` guards refunds.

## 7. Rules and calculations

- **Commission:** `amount = floor((base * rate_bps + 5000) / 10000)`: round half up on integer minor units. One written rule, tested identically here and in the Python engine (Assessment 05) [PROPOSED]. The rate is looked up at order time and snapshotted on the ledger row.
- **Discounts:** percent or fixed, order-level for platform codes and limited to a seller's own lines for seller codes. Allocated across lines proportionally, with the rounding remainder on the last line, so line allocations always sum to the discount [PROPOSED].
- **Commission base:** line total minus its allocated discount [PROPOSED, see section 11].
- **Return window and settlement hold:** configurable (default 7 days) [PROPOSED].
- **Stock lifecycle:** reserve at checkout, `commit` at fulfilment, `release` on cancel or expiry. Expiry sweeping is Assessment 07.

## 8. Transaction boundaries

| Operation | One transaction contains | Idempotent via |
|---|---|---|
| Checkout | cart read, reservations (conditional update each), order, order lines, discount redemption, cart conversion, status history | `Idempotency-Key` plus `orders.idempotency_key` |
| Payment confirm | payment row, order `pending` to `paid`, reservations committed, commission accruals | `payments.idempotency_key`, provider reference unique, guarded status update |
| Fulfil line | line status, ledger `commit` movement, inventory update, order status if last line | guarded status update |
| Cancel | status change, reservation release, refund row if paid | guarded status update, one refund per return/order rule |
| Refund | refund payment, return `refunded`, commission reversal, optional restock | `payments_one_refund_per_return_uq`, reversal unique index |
| Settlement run | settlement rows and lines for a period | `settlement_lines.commission_id` unique |

Stock reservations inside checkout lock inventory rows in a consistent order (sorted by SKU and warehouse) to avoid deadlocks. No call to an external provider happens inside a transaction that holds row locks.

## 9. Project layout [PROPOSED]

```
src/
  app.ts                 build the Express app (testable without listening)
  server.ts              listen, graceful shutdown
  config.ts              typed env validation (Zod)
  shared/                errors, requestId, logger (pino), validate, auth, pagination, idempotency
  modules/
    auth/  sellers/  catalog/  cart/  checkout/  orders/
    promotions/  returns/  reviews/  settlements/
      routes.ts          HTTP only: parse, call service, shape response
      service.ts         business rules and transactions (Kysely)
      schema.ts          Zod request and response schemas
tests/
  api/                   Supertest against the real database
```

Libraries: Express 5, Zod, pino, helmet, jsonwebtoken, an argon2 or bcrypt package, Supertest. OpenAPI generated from the Zod schemas so the documentation cannot drift from validation (Assessment 13 reuses it).

## 10. Test plan

Per module: success path, invalid input, authorization or boundary, and a failure path [BRIEF]. Cases most likely to be probed:

- **Last item through the API:** two customers check out for one unit at once; exactly one order is created, the other gets 409 `INSUFFICIENT_STOCK`.
- **Duplicate checkout:** same `Idempotency-Key` twice creates one order and replays the response; same key with a different body is 409.
- **Duplicate payment event:** confirming twice creates one payment, one set of commission accruals, and one `paid` transition.
- **Invalid transitions:** cancelling a fulfilled order, approving an already rejected return: 409 and no change.
- **Ownership:** a seller cannot edit another seller's product or see their orders; a customer cannot read another's order (404).
- **Return limits:** returning more than ordered fails; two concurrent partial returns cannot exceed the order.
- **Refund once:** a second refund for the same return fails.
- **Settlement once:** running a settlement twice for the same period creates no duplicates.
- **Safe errors:** no stack traces or SQL in any error body; every error carries a request ID.

## 11. Decisions needed

1. **Language:** TypeScript for Express (matches Kysely types and the frontend). The brief requires TypeScript only for the frontend. [PROPOSED: TypeScript]
2. **Auth in this assessment:** minimal login and JWT with roles now; refresh, revocation and rate limiting in Assessment 04. [PROPOSED]
3. **Payments:** a sandbox simulator with the webhook-shaped interface now; a real provider sandbox and signature verification in Assessment 08. [PROPOSED]
4. **Who funds a discount:** do seller-created discounts reduce the commission base (seller bears them) and platform discounts not? [PROPOSED: yes]
5. **Return window and settlement hold:** 7 days each? [PROPOSED]
6. **Delivery order**, one pull request each: (1) app foundation, auth, seller onboarding; (2) catalog, variants, stock; (3) cart, checkout, payment sandbox; (4) orders and fulfilment; (5) returns and refunds; (6) reviews; (7) settlements.

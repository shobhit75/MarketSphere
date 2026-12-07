# Checkout API, inventory reservation and payment flow

## Customer endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | /api/v1/catalog/products | Active product/SKU discovery with search, category and pagination |
| GET | /api/v1/catalog/products/:productId | Active product details and SKU stock availability |
| GET | /api/v1/cart | Read the current customer's active cart |
| PUT | /api/v1/cart/items | Set a SKU quantity in the active cart |
| DELETE | /api/v1/cart/items/:skuId | Remove a SKU from the active cart |
| POST | /api/v1/checkout | Convert an active cart into a pending order and reserve stock |
| GET | /api/v1/orders | List the authenticated customer's orders with pagination |
| GET | /api/v1/orders/:orderId | Read an order owned by the authenticated customer |\n| POST | /api/v1/orders/:orderId/returns | Request a return for paid/fulfilled order lines |\n| GET | /api/v1/orders/:orderId/returns | List this customer's return requests for an order |
| POST | /api/v1/orders/:orderId/payment-intents | Create a local sandbox charge intent |
| POST | /api/v1/payments/:paymentId/sandbox-complete | Simulate a signed sandbox outcome (local only) |
| POST | /api/v1/webhooks/sandbox-payments | Verify and process a signed raw webhook event |

## Local identity adapter

The current slice uses `X-Demo-Customer-ID` only when `NODE_ENV` is not production and `DEMO_AUTH_ENABLED=true`. The Compose file binds API ports to localhost. This is deliberately a development adapter, not authentication. Production customer routes return 401 until JWT/session authentication and RBAC middleware replace it.

Example:

    curl -H "X-Demo-Customer-ID: 1" http://localhost:4000/api/v1/cart

## Checkout contract

Request:

    POST /api/v1/checkout
    Idempotency-Key: checkout-customer-1-attempt-001
    X-Demo-Customer-ID: 1
    Content-Type: application/json

    {"cartId":"1"}

A new checkout returns 201 with a pending order and reservation details. Repeating the same customer/cart/key returns the existing order with 200 and `replayed=true`. Reusing the key for another customer/cart returns a conflict. Checkout does not charge money.

## Atomicity and concurrency

The cart lock serializes attempts to convert the same cart. The order idempotency key serializes retries across requests. For each SKU, warehouses are considered in ascending ID order. The reservation service performs:

    UPDATE inventory
       SET reserved = reserved + :quantity
     WHERE sku_id = :sku
       AND warehouse_id = :warehouse
       AND on_hand - reserved >= :quantity

PostgreSQL locks the row and rechecks the predicate against the latest committed value. If a competing checkout has consumed the last unit, the update touches zero rows. Checkout tries another warehouse; if aggregate remaining stock is insufficient, it throws and the complete order transaction rolls back.

## Payment intent and success

The sandbox payment-intent endpoint reads the order amount and currency from PostgreSQL. Clients cannot supply a charge amount. A repeated Idempotency-Key returns the same intent for that order; cross-order key reuse conflicts.

The local-only simulator sends a signed event through the same HMAC-SHA256 raw-body verifier as the webhook endpoint. On success, one PostgreSQL transaction:

1. Locks the payment and order rows.
2. Verifies payment ID, provider reference, amount and currency.
3. Locks active, unexpired order reservations and compares quantities by SKU/warehouse with order lines.
4. Changes reservations to committed.
5. Decrements both on-hand and reserved stock.
6. Appends one immutable commit movement per reservation.
7. Marks payment succeeded and order paid.

A failed event marks only the payment attempt failed; the order remains pending and the stock hold remains subject to the expiry worker. A later payment attempt can use a new idempotency key.

## Webhook verification and duplicate delivery

Webhook routes use Express raw-body parsing before the general JSON parser. The signature is HMAC-SHA256 over the exact raw bytes with `PAYMENT_WEBHOOK_SECRET`. Invalid signatures do not enter the payment transaction. The provider/event ID is unique, and a payload digest distinguishes true replay from a conflicting event ID reuse.

## Reservation expiry

BullMQ performs a startup sweep and a repeating sweep every 30 seconds. Each job processes up to 100 due reservations. The database service releases only active reservations and writes one release ledger movement. A concurrent expiry job or retry is a no-op after the first state transition.

## Important limitation

This is a deterministic local payment simulator. No real PSP is connected and no real money is charged. A production provider adapter must include provider-specific credential handling, signature verification, retry/reconciliation, monitoring and compensating-refund handling for any provider-confirmed charge received after a reservation has expired. Shipping address capture, shipping rates, taxes, discounts and order fulfilment are not included in this slice.


## Return lifecycle

Customers can request a return only against their own paid/fulfilled order. Return quantities are capped by the existing PostgreSQL trigger across all non-rejected requests. Seller review and physical receipt are provided by `docs/11-returns-restock-lifecycle.md`.

Receiving a return may optionally restock into the original fulfilment warehouse. That operation writes an append-only stock movement in the same transaction and is idempotent. The current return workflow does not execute a payment refund: `received` and `refunded` remain distinct states.

# Checkout API and inventory reservation flow

## Endpoints in this slice

| Method | Path | Purpose |
|---|---|---|
| GET | /api/v1/catalog/products | Active product/SKU discovery with search, category and pagination |
| GET | /api/v1/catalog/products/:productId | Active product details and SKU stock availability |
| GET | /api/v1/cart | Read the current customer's active cart |
| PUT | /api/v1/cart/items | Set a SKU quantity in the active cart |
| DELETE | /api/v1/cart/items/:skuId | Remove a SKU from the active cart |
| POST | /api/v1/checkout | Convert an active cart into a pending order and reserve stock |
| GET | /api/v1/orders | List the authenticated customer's orders with pagination |\n| GET | /api/v1/orders/:orderId | Read an order owned by the authenticated customer |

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

A new checkout returns 201 with a pending order and reservation details. Repeating the same customer/cart/key returns the existing order with 200 and `replayed=true`. Reusing the key for another customer/cart returns a conflict. No payment provider is called in this slice.

## Atomicity and concurrency

The cart lock serializes attempts to convert the same cart. The order idempotency key serializes retries across requests. For each SKU, warehouses are considered in ascending ID order. The reservation service performs:

    UPDATE inventory
       SET reserved = reserved + :quantity
     WHERE sku_id = :sku
       AND warehouse_id = :warehouse
       AND on_hand - reserved >= :quantity

PostgreSQL locks the row and rechecks the predicate against the latest committed value. If a competing checkout has consumed the last unit, the update touches zero rows. Checkout tries another warehouse; if aggregate remaining stock is insufficient, it throws and the complete order transaction rolls back.

The test suite verifies idempotent checkout, stock-shortage rollback and two customers racing for the final unit.

## Known boundaries

- Payment initiation and verified payment webhooks are not part of checkout yet.
- Reservation expiry is persisted; the periodic expiry worker/queue handler is subsequent implementation work.
- Discount redemption, shipping selection, address capture, tax and delivery estimates are subsequent API work.
- Authentication in this slice is explicitly development-only.


## Order history

`GET /api/v1/orders?page=1&limit=20` returns only the authenticated customer's orders. The customer ownership constraint is applied in SQL, and the response includes item-line counts. It does not expose another customer's order IDs or details.

The storefront calls this endpoint for the Orders page. Payment initiation and shipment tracking remain unavailable until the corresponding domain workflows are implemented.

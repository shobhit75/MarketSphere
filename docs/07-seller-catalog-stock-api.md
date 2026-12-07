# Seller catalog and stock receipt API

## Scope

This slice adds the first seller-facing Express endpoints backed by PostgreSQL. A seller identity is resolved to an active seller record before the router is entered. Every product and SKU mutation includes the resolved seller ID in the database query or insert; caller-supplied ownership fields are never accepted.

## Development identity

For local development only, set `DEMO_AUTH_ENABLED=true` while `NODE_ENV` is not `production`. Send `X-Demo-Seller-ID` with an existing active seller ID. The middleware verifies that the seller exists and has status `active`.

This is not authentication. Production routes reject the demo header and return 401 until JWT/session identity and seller RBAC are implemented. Never expose the development Compose API directly to the public internet.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | /api/v1/seller/warehouses | List fulfilment warehouses |
| GET | /api/v1/seller/products | List the authenticated seller's products, SKUs and stock balances |
| POST | /api/v1/seller/products | Create a product and its first SKU atomically |
| PATCH | /api/v1/seller/products/:productId | Update name, description or category for an owned product |
| POST | /api/v1/seller/products/:productId/skus | Add a variant/SKU to an owned product |
| POST | /api/v1/seller/skus/:skuId/stock-receipts | Receive stock into a warehouse with an idempotency key |

## Create a product

    POST /api/v1/seller/products
    X-Demo-Seller-ID: 1
    Content-Type: application/json

    {
      "name": "Canvas travel bag",
      "description": "Heavy cotton canvas with a zip closure",
      "category": "accessories",
      "skuCode": "CANVAS-BAG-BLK",
      "attributes": { "colour": "black", "capacityLitres": 18 },
      "priceMinor": "159900",
      "currency": "INR"
    }

Product and first SKU are inserted in one database transaction. The product becomes active for the approved seller; the SKU begins with no inventory balance.

## Receive stock

    POST /api/v1/seller/skus/1/stock-receipts
    X-Demo-Seller-ID: 1
    Idempotency-Key: warehouse-1-sku-1-receipt-001
    Content-Type: application/json

    { "warehouseId": "1", "quantity": 25 }

The operation verifies SKU ownership and warehouse existence, creates the inventory balance if needed, increments `on_hand`, and appends a `receipt` row to `stock_movements` in one transaction. The stock ledger's unique idempotency key prevents a repeated request from applying a second receipt. Reusing a key for a different SKU, warehouse or quantity returns a conflict.

## Invariants

- A seller can see or mutate only products/SKUs whose `seller_id` matches the database-verified demo seller identity.
- Product creation and first-SKU creation commit or roll back together.
- SKU codes are globally unique and duplicate codes return a safe conflict response.
- Stock receipt increments are atomic and logged in the append-only stock ledger.
- Inventory remains a balance projection; the stock movement ledger is the audit trail.
- Stock receipt does not bypass reservation controls: reserved stock is never decremented by seller receipts.

## Tests

The PostgreSQL integration tests cover seller isolation, product and SKU creation, SKU code collisions, receipt idempotency, conflicting idempotency reuse, unauthorized stock receipt, pending-seller denial and API-level identity checks.

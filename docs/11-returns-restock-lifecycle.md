# Customer returns and seller restock lifecycle

## Scope

This slice implements customer return requests and the seller's review/physical-receipt workflow. It uses the existing `returns` and `return_items` tables and the database trigger that prevents cumulative return quantities from exceeding the ordered quantity.

A return can be `requested`, `approved`, `rejected` or `received`. Marking a return received is not a payment refund. The existing `refunded` status is reserved for a separately recorded refund workflow and is not set by these endpoints.

## Customer endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | /api/v1/orders/:orderId/returns | Request a return for selected order lines |
| GET | /api/v1/orders/:orderId/returns | List returns for an order owned by the customer |

A customer may request returns only for orders whose status is `paid` or `fulfilled`. The order is locked while the request is created. Every supplied order-line ID must belong to that order.

Request:

    POST /api/v1/orders/42/returns
    X-Demo-Customer-ID: 1
    Content-Type: application/json

    {
      "reason": "Item did not match the product description",
      "items": [
        { "orderItemId": "91", "quantity": 1 }
      ]
    }

Each request contains 1–20 unique order lines. A return request may contain items from one seller only because the current schema has a single review/receipt state for the whole return. For multi-seller baskets, submit separate return requests by seller.

The PostgreSQL trigger serializes cumulative return quantity checks on the order line. It excludes rejected returns, so a rejected quantity can be requested again; approved or received quantities continue to count against the ordered quantity.

## Seller endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | /api/v1/seller/returns | List returns owned by the authenticated seller |
| POST | /api/v1/seller/returns/:returnId/review | Approve or reject a requested return |
| POST | /api/v1/seller/returns/:returnId/receive | Mark an approved return received, optionally restocking |

Review request:

    POST /api/v1/seller/returns/17/review
    X-Demo-Seller-ID: 1
    Content-Type: application/json

    { "decision": "approved" }

Allowed decisions are `approved` and `rejected`. The return is visible to the seller only when every line belongs to that seller. Repeating the same decision is idempotent; trying to change a terminal decision conflicts.

Physical receipt request:

    POST /api/v1/seller/returns/17/receive
    X-Demo-Seller-ID: 1
    Content-Type: application/json

    { "restock": true }

Only approved returns can be received. If `restock=true`, each returned quantity is added to the original order-line warehouse. One append-only `stock_movements.kind = 'return_restock'` row is inserted per return item, with a positive `delta_on_hand`, zero reserved delta and an idempotency key `return-restock:<return-item-id>`. Inventory balances and ledger rows commit in one transaction.

If `restock=false`, the return is marked received without adding inventory. The restock choice is immutable after receipt. Repeating the same receive request is a no-op; a request to change the restock choice conflicts.

## Integrity and concurrency

- Customer ownership is enforced in the order lookup and transaction.
- Return request item IDs must belong to the specified order.
- One return request is limited to one seller.
- The database trigger prevents total non-rejected return quantities from exceeding ordered quantities.
- Seller review and receipt lock the return row with `FOR UPDATE`.
- Stock restock, return-item flag, return status and ledger movements share one transaction.
- A second receive operation cannot increment inventory again.
- A seller cannot inspect, approve or receive another seller's return.

## Refund boundary

This implementation does not create a refund payment or set return status to `refunded`. A financial refund requires a separate idempotent payment/refund workflow and provider confirmation. A return can therefore be `received` while the refund remains unprocessed; this state is shown honestly rather than being represented as money returned.

## Tests

PostgreSQL tests cover customer ownership, the cross-request quantity trigger, seller ownership, approval/rejection, physical receipt, optional restock, ledger entries, replay safety, and pending-order rejection.

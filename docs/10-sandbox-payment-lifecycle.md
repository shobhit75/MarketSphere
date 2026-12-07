# Sandbox payment lifecycle and inventory commit

## Scope and honesty boundary

This slice provides a local signed payment simulator and a generic inbound webhook verification path. It does not connect to Stripe, Razorpay, PayPal or another real payment provider. No card or bank credentials are collected and no real money is charged. A real provider adapter and its secret/key lifecycle remain assessment work.

## Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | /api/v1/orders/:orderId/payment-intents | Customer, local sandbox only | Create an idempotent charge intent using the stored order total |
| POST | /api/v1/returns/:returnId/refund-intents | Customer, local sandbox only | Create an idempotent refund intent for a received return |
| POST | /api/v1/payments/:paymentId/sandbox-complete | Customer, local sandbox only | Simulate a signed succeeded/failed provider callback |
| POST | /api/v1/webhooks/sandbox-payments | HMAC signature required | Verify and process the exact raw signed event body |

Payment intents and the completion simulator are available only when `NODE_ENV` is not `production` and `PAYMENT_SANDBOX_ENABLED=true`. The callback endpoint still requires a configured webhook secret and valid HMAC signature.

## Create an intent

    POST /api/v1/orders/1/payment-intents
    X-Demo-Customer-ID: 1
    Idempotency-Key: order-1-payment-attempt-001

The API locks the customer-owned order, reads its currency and total from PostgreSQL and verifies that active, unexpired reservations cover the order quantity. The caller cannot submit or override the payment amount. The returned provider reference is prefixed `marketsphere_sandbox_`.

Replaying the same key for the same order returns the existing intent. Reusing it for another order returns a conflict.

## Simulate a callback

    POST /api/v1/payments/1/sandbox-complete
    X-Demo-Customer-ID: 1
    Content-Type: application/json

    {"status":"succeeded"}

The local-only simulator creates a deterministic event ID, serializes the payload, signs the exact bytes using HMAC-SHA256 and passes those bytes through the same webhook verifier used by an inbound callback.

A failed event marks the payment attempt failed and leaves the order pending; its active stock hold remains subject to expiry. A new payment intent can be created with a new idempotency key. A successful event commits every active, unexpired reservation and changes the order to `paid`.

## Webhook integrity and idempotency

Webhook request bodies are parsed as raw bytes before JSON parsing. The `X-Payment-Signature` header must contain:

    sha256=<64-character hexadecimal HMAC-SHA256 digest>

The digest is HMAC-SHA256 over the exact request body using `PAYMENT_WEBHOOK_SECRET`. The comparison uses a timing-safe equality check. The parsed event must match the stored payment ID, provider reference, amount and currency.

`payment_webhook_events` stores the provider/event ID and SHA-256 payload digest. A replay of the same event and payload returns a duplicate result. Reusing the same provider/event ID for a different payload conflicts. Event receipt and business effects commit in one PostgreSQL transaction, so a process crash cannot leave an event marked processed without the corresponding payment/order state.

## Reservation commit transaction

On a successful payment event, PostgreSQL performs the following in one transaction:

1. Locks the payment and order rows.
2. Confirms the payment attempt is pending and matches the stored order amount and currency.
3. Locks all active, unexpired reservations for the order.
4. Confirms the reservation quantity equals each order-line allocation by SKU and warehouse.
5. Changes each reservation from `active` to `committed`.
6. Decrements both `inventory.on_hand` and `inventory.reserved`.
7. Appends one immutable `stock_movements.kind = 'commit'` row per reservation with `delta_on_hand = delta_reserved = -quantity` and key `commit:<reservation-id>`.
8. Marks the payment `succeeded` and order `paid`.

If any reservation expired, the allocation totals do not match, or the inventory balance is inconsistent, the full webhook transaction rolls back. A late success after the hold has expired cannot consume stock that has already been released. A real provider deployment must also define the compensating-refund path for a provider-confirmed charge received after reservation expiry.

## Database safeguards

- Unique payment idempotency keys.
- Unique provider references when present.
- Partial unique index permits only one successful charge per order.
- Unique `(provider, event_id)` prevents duplicate callback receipts.
- Payment event receipt and order/payment/stock state transitions share one transaction.
- Stock commits use the append-only ledger and unique reservation-scoped movement keys.

## Tests

PostgreSQL tests cover intent creation and replay, successful reservation commit, exact webhook replay, invalid HMAC, failed payments, late success after hold expiry, concurrent distinct success events and conflicting reuse of one provider event ID.


## Sandbox refund and commission lifecycle

A customer can create a refund intent only for a return whose seller has marked the goods received. The refund amount is calculated server-side from returned quantities multiplied by stored order-line unit prices. The local simulator completes it through the same HMAC-SHA256 webhook handler as a charge.

A successful refund event and its effects commit in one PostgreSQL transaction: payment becomes succeeded, the return becomes refunded, and a commission reversal is appended for each returned line. A failed refund leaves the return received. A duplicate webhook cannot append a second reversal.

Successful sale charges append one immutable commission accrual per order line using the effective seller/category rule snapshot (zero basis points if no rule matches). Refund reversals use the original accrual's rate snapshot, not today's rule.

The browser action is explicitly labelled as a sandbox simulation. It does not initiate a bank/card transfer or move real money. The schema currently permits one refund attempt record per return; failed-attempt retry orchestration and real PSP reconciliation remain future work.

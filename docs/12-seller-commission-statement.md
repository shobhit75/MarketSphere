# Seller commission statement

## Endpoint

GET /api/v1/seller/commissions

Requires the seller identity adapter. The current X-Demo-Seller-ID header is local-development-only and is not authentication.

Returns:
- balances grouped by currency, with accrued, reversed and net commission totals;
- the latest 100 commission ledger entries, newest first.

Each entry includes its order, optional return, product, base amount, basis-point rate, commission amount, currency and creation time. The query filters on commissions.seller_id before returning rows, so one seller cannot read another seller's statement.

## Accounting interpretation

A successful sandbox charge appends one accrual per order line. The rate is snapshotted from the effective seller/category commission rule at payment time. If no rule matches, the accrual is recorded at 0 basis points.

A successful sandbox refund appends a reversal per return line using the original accrual rate. Accruals and reversals are separate immutable rows; neither the original sale nor the original commission entry is overwritten.

Totals are grouped by currency. Do not combine INR, USD or other minor-unit balances into one total.

## Explicit settlement boundary

This endpoint is a commission ledger report, not a seller payable or payout statement. It does not account for shipping, tax, discounts, chargebacks, reserves, settlement holds, payout fees or bank transfers. No settlement batch or payout is created. Production settlement needs a separate approved payout workflow and reconciliation.

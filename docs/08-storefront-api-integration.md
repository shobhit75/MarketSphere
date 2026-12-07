# Storefront integration with the Express API

## System boundary

The Next.js storefront is a presentation client. It calls the versioned Express API directly; no Next.js API route or in-memory business store sits between the browser and PostgreSQL.

The browser sends one of two local development identity headers:
- `X-Demo-Customer-ID` for customer cart/checkout/order routes
- `X-Demo-Seller-ID` for seller catalog/inventory routes

The demo IDs are selected in the header and default to seeded record 1. This is intentionally not authentication. The API ignores these headers in production and requires real JWT/session middleware.

## Customer flow

1. Catalog reads public active products from `GET /api/v1/catalog/products`.
2. Product details read active SKU prices and stock availability.
3. Cart mutation uses `PUT /api/v1/cart/items` to set the requested quantity; the frontend obtains the current quantity first to implement an add action.
4. Checkout obtains the active cart ID, sends `POST /api/v1/checkout` with an Idempotency-Key, then routes to the returned order ID.
5. Orders list and details read customer-scoped records using `GET /api/v1/orders` and `GET /api/v1/orders/:orderId`.

The API owns totals, price snapshots, order state, reservations and stock ledger writes. Frontend price/quantity displays are informational, not authorization or inventory controls.

## Seller flow

- Seller product and SKU data are read from `GET /api/v1/seller/products`.
- The seller catalog page creates the product and first SKU with `POST /api/v1/seller/products`.
- If opening stock is entered, the UI performs a separate stock receipt request. Product/SKU creation and receipt are separate transactions; the UI reports the two outcomes separately instead of implying they are atomic.
- The inventory page calls `POST /api/v1/seller/skus/:skuId/stock-receipts` with a unique Idempotency-Key. Inventory increments and append-only ledger movements are committed by Express/PostgreSQL.

## Pages intentionally not pretending to be complete

The admin page explains that admin APIs are pending. The checkout page explains that shipping address capture and payment are not integrated. Order details display the real pending state; there is no fake Pay button or fabricated tracking timeline.

## Currency representation

The PostgreSQL schema stores integer minor units (for INR, paise). API responses preserve big integers as strings. The UI formats them as currency only at display time; it does not round database monetary values through JavaScript floating-point calculations.

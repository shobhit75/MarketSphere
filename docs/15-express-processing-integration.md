# Express-to-FastAPI processing integration

## Architecture

PostgreSQL remains the marketplace system of record. The browser calls the versioned Express API; Express loads the authoritative catalog/cart facts and calls FastAPI using the private service address. FastAPI performs bounded computation and returns a result. It cannot read PostgreSQL or create commerce records.

In Docker Compose, the API container uses:

- PROCESSING_SERVICE_URL=http://processing:8000
- PROCESSING_TIMEOUT_MS=1500

Outside Compose, .env.example uses http://localhost:8000. Do not put the internal Compose hostname in browser-exposed NEXT_PUBLIC_* variables.

The shared processing client uses an abortable timeout. A deadline returns HTTP 504 (PROCESSING_TIMEOUT). An unavailable upstream, non-success response or malformed response returns a sanitized HTTP 502. It does not expose upstream exception text or response bodies. These failures occur before a marketplace write.

## Integrated API routes

### POST /api/v1/checkout/quote

Requires the customer identity adapter. Reads the authenticated customer's active cart and current SKU prices from PostgreSQL. The caller cannot submit unit prices, discounts or shipping values. Mixed-currency carts are rejected.

Express sends the current cart lines to FastAPI POST /pricing/quote with a zero discount and zero shipping amount. The returned quote is a read-only preview: it is not persisted, is not a reservation, and does not lock a price. Checkout continues to re-read current cart/SKU data in its transaction.

### GET /api/v1/catalog/feed

Loads active catalog rows from PostgreSQL for one currency (INR by default). For each product, Express selects its cheapest in-stock SKU; when all variants are out of stock, it selects the cheapest variant. It sends up to 500 product candidates to FastAPI POST /feed/rank, then enriches ranked product IDs with the selected product/SKU details.

Optional category, q, currency and limit query parameters constrain or rank the feed. Search-name relevance is a simple deterministic input score. Popularity is zero until click/order event analytics are implemented.

### POST /api/v1/catalog/recommendations

Requires the customer identity adapter. Express loads up to 500 current product candidates from PostgreSQL and sends them to FastAPI POST /recommendations/rank. The request may include bounded preferredCategories, recentlyViewedCategories, excludedProductIds, maxPriceMinor, currency and limit values.

These preference signals are supplied with the request; Express does not yet retrieve or persist a customer profile or view history. The endpoint is therefore an orchestrated deterministic baseline, not a complete personalized recommendation system.

## Candidate and currency constraints

- The processing engines accept at most 500 candidates. Express applies the same cap before sending a request and reports candidate truncation.
- Each product is represented by one selected SKU so that the returned price and available quantity refer to the same variant.
- Feed and recommendation calls operate on one currency at a time. The default is INR; monetary filter values are integer minor units.
- Catalog prices outside JavaScript's safe integer range are rejected instead of being rounded before JSON serialization.
- Current stock is calculated from on_hand - reserved; the value is a snapshot and may change immediately after the response.

## What remains

Production JWT/session authentication and RBAC, persistent customer preference/event history, real popularity features, analytics-based ranking evaluation, quote tax/shipping/promotion rules and a price-lock lifecycle remain follow-on work. The Next.js storefront consumes the featured feed and request-based category recommendations, while checkout shows the read-only quote. The quote endpoint does not replace checkout validation.

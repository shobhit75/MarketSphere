# Python pricing and feed engine

The FastAPI processing service exposes bounded, deterministic calculations. It receives candidate values from a caller and does not connect to PostgreSQL, change prices, reserve stock or write commerce records. Express remains authoritative.

## POST /pricing/quote

Request:

    {
      "currency": "INR",
      "lines": [
        { "sku_id": "sku-1", "unit_price_minor": 1999, "quantity": 2 },
        { "sku_id": "sku-2", "unit_price_minor": 1000, "quantity": 1 }
      ],
      "discount_bps": 1000,
      "shipping_minor": 250
    }

All monetary values are integer minor units. One basis point is 0.01%; 1000 bps is 10%. Discount is calculated per line using integer floor division:

    line_subtotal = unit_price_minor * quantity
    line_discount = line_subtotal * discount_bps // 10000
    line_total = line_subtotal - line_discount
    quote_total = sum(line_total) + shipping_minor

The service returns each line's breakdown, subtotal, discount, shipping, total and a deterministic SHA-256-derived quote ID. Duplicate SKU lines, invalid currency, out-of-range values and totals beyond signed 64-bit minor-unit range are rejected. The quote ID identifies the exact input; it is not a reservation or payment ID.

## Express orchestration

- `POST /api/v1/checkout/quote` requires the customer identity adapter, reads the active cart and current SKU prices from PostgreSQL, rejects mixed currencies and sends the lines to `/pricing/quote`. The browser cannot submit unit prices, discounts or shipping values. The quote is read-only and is not a price lock; checkout still re-reads authoritative cart/SKU data in its own transaction.
- `GET /api/v1/catalog/feed` reads active products, SKUs and available inventory from PostgreSQL, chooses one representative SKU per product (cheapest in-stock variant, or cheapest variant when all are out of stock), then calls `/feed/rank`. Currency is a single requested currency (INR by default). Candidate batches are capped at 500 products.
- Popularity is currently sent as zero because click/order event analytics are not implemented. Search-name relevance is a deterministic Express-side input feature, not a learned model.
- Express communicates with FastAPI using `PROCESSING_SERVICE_URL` (Compose DNS `http://processing:8000`) and `PROCESSING_TIMEOUT_MS`. Timeouts return 504; unavailable or invalid upstream responses return a sanitized 502. Processing failure does not write commerce state.

## POST /feed/rank

The caller supplies up to 500 candidate products with product ID, category, price, available quantity, relevance score, popularity score and age in days.

The version weighted-v1 score uses integer feature values from 0 to 100:

- relevance: 50%
- popularity: 20%
- availability: 20% (100 when available, otherwise 0)
- freshness: 10% (linearly decays from 100 at age 0 to 0 at 3650 days)

The score is an integer from 0 to 10000. By default out-of-stock products are excluded. Optional category filtering is case-insensitive. Ties are broken by available quantity descending, price ascending, then product ID ascending. The response includes the ranking version so later formula changes can be distinguished.

## Boundaries

- No database reads or writes; callers must provide fresh authoritative prices and stock availability.
- The service does not persist quote state or guarantee a price after the response.
- No tax, promotion stacking, shipping carrier calculation or seller-specific pricing rules are inferred.
- Feed ranking is a deterministic catalog ordering baseline, not machine learning or a personalized recommendation system.
- Express orchestration, cache policy, stale-data handling and personalized recommendation signals remain future integration work.

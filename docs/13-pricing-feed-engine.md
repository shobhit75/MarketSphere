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

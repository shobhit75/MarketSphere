# Deterministic recommendation baseline

## POST /recommendations/rank

The caller supplies up to 500 product candidates and optional bounded user signals:
- preferred categories;
- recently viewed categories;
- excluded product IDs;
- maximum price in minor currency units;
- result limit.

The service applies hard filters first: explicitly excluded products, out-of-stock products and products above the optional price ceiling are removed before scoring.

## Personalized category-affinity ranking

The category-affinity-v1 score uses integer feature values from 0 to 100:
- preferred category match: 40%;
- recently viewed category match: 30%;
- popularity: 20%;
- in-stock availability: 10%.

Scores range from 0 to 10000. Category comparisons are case-insensitive. Ties are broken by score descending, available quantity descending, price ascending and product ID ascending.

Each response includes a short machine-readable reason, score, rank and ranking version.

## Fallback

If none of the eligible candidates matches either preferred or recently viewed categories, the service uses popular-availability-fallback-v1: popularity contributes 80% and in-stock availability 20%. Hard filters still apply. This ensures an empty profile match does not cause a random or out-of-stock recommendation.

## Express orchestration

`POST /api/v1/catalog/recommendations` requires the customer identity adapter. Express loads up to 500 current catalog candidates from PostgreSQL, selecting the cheapest in-stock SKU for each product (or the cheapest SKU if all variants are out of stock). It sends category, price and available stock to FastAPI, then enriches ranked product IDs with the selected SKU details. The caller may submit bounded preferred/recent category signals, excluded product IDs, currency, price ceiling and result limit; the endpoint does not currently read or persist a customer profile or event history.

The processing client uses an internal service URL and bounded timeout. An upstream failure returns a sanitized gateway error; no database state is changed.

## Boundaries

- This is a deterministic baseline, not machine learning.
- The processing service does not fetch user history, profile or catalog data.
- Express must supply authorized, consent-appropriate preference signals and current candidates.
- No user-level event tracking, model training, embedding search, collaborative filtering or persistent recommendation history is implemented.
- Express orchestration, privacy/consent policy, cache invalidation and evaluation against click/conversion outcomes remain future work.

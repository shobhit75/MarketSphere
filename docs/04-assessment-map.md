# Assessment Map

Source: the MarketSphere learner project brief, assessment pages 4 to 11 as pasted by the user [BRIEF]. The pasted text ends mid-sentence in the "Data integrity" non-functional requirement, so the last line of section 8 is missing and should be supplied.

## The fifteen assessments

| # | Assessment | Objective (from the brief) | Repo status |
|---|---|---|---|
| 01 | Storefront and seller UI | Discovery, search/filter, product details, cart, checkout, order tracking, seller catalog, inventory, admin dashboards, responsive layouts | Not started |
| 02 | Commerce backend APIs | Seller onboarding, catalog, variants, cart, checkout, orders, promotions, returns, reviews, settlement APIs with clear state transitions | Not started |
| 03 | Commerce database model | Products, SKUs, sellers, warehouses, stock ledger, reservations, carts, orders, line items, discounts, payments, returns, commissions | In progress: migrations 0001 to 0010, tests, seed |
| 04 | Marketplace security | Seller ownership, customer order privacy, admin permissions, secure checkout, validation, rate limits, safe upload handling | Not started |
| 05 | Python pricing and feed engine | Promotion rules, commission calculation, price imports, catalog normalization, bulk feed processing, deterministic results | Not started (design in ADR-002) |
| 06 | FastAPI recommendation service | Recommendation and discovery endpoints on synthetic browsing/purchase data, explainable fallback with no history | Not started (design in ADR-002) |
| 07 | Inventory reservation engine | Reservation, expiry, release, concurrent checkout protection, order transitions, idempotent stock movements | First slice: atomic reserve and release in `src/inventory`; expiry sweep, commit and order transitions to do |
| 08 | Third-party integrations | Payment and shipping sandboxes, email provider, object storage; signatures, provider IDs, retry, event deduplication | Not started |
| 09 | Docker marketplace environment | Containerize frontend, API, recommendation service, PostgreSQL, Redis, workers; internal networks, persistent volumes, health checks | Not started |
| 10 | Git collaboration and reviews | Feature branches, PR templates, protected main, code owners, meaningful commits, reviewed database migrations | In progress |
| 11 | Marketplace CI/CD | UI/API/Python tests, lint/type checks, security scans, Docker builds, registry publishing, staging deploy, production approval and rollback | Started: database CI job |
| 12 | Commerce test suite | Overselling, abandoned carts, discount abuse, duplicate webhooks, refunds, partial fulfilment, seller isolation, concurrent checkout | Partly covered by the database tests |
| 13 | Marketplace API documentation | Catalog, seller, cart, checkout, payment, shipping, order, return, refund, webhook contracts with examples | Not started |
| 14 | Marketplace deployment | Storefront and seller portal with HTTPS, CDN or asset caching, private database access, backups, monitoring, separate environments | Not started |
| 15 | Marketplace incident simulation | Overselling, stale stock, payment/order mismatch, slow search, failed shipping callback, duplicate refund; RCA and verification | Not started |

## Correction to the earlier gap analysis

`docs/01-requirements-register.md` section 3 listed shipping, reviews, settlements, disputes and auth tables as gaps for the database model. The Assessment 03 objective does not include them: they belong to Assessments 02, 04 and 08. Assessment 03's real gaps were the **stock ledger, carts and discounts**, now delivered in migrations 0003, 0009 and 0010. Where the register and this file disagree about Assessment 03 scope, this file wins.

## Common to every assessment [BRIEF]

Checklist: clear module boundaries and readable naming; validate inputs and handle expected failures without exposing stack traces, credentials or sensitive data; automated tests for the main success path, invalid input, authorization or boundary cases, and at least one failure path; setup steps and design decisions documented.

Acceptance: runnable from the documented setup; business behaviour enforced by the backend, not only simulated in the interface; relevant tests pass with results included; invalid input and foreseeable failures handled with useful, safe errors; the learner can explain the design, demonstrate it and **make a small requested change during review**.

Evidence: source in GitHub with meaningful commit history; assessment-specific README or documentation (setup, design, usage); test files and a captured test run or CI result; screenshots, recording, API collection, logs or live URL as appropriate.

Extra checklist items by assessment: concurrency, duplicate requests/events, transaction boundaries and safe retry (03, 04, 07, 08, 12, 15); sample input/output, validation, error handling and a small performance or correctness benchmark (05, 06); reproducible configuration across local, staging and production-like environments without committed secrets (09, 11, 14).

## Capstone challenge [BRIEF]

Two customers try to buy the last item at the same time; only one may reserve it. Duplicate payment events must not create duplicate orders or refunds. The evaluator may introduce a controlled failure or edge case. The learner must reproduce it, inspect logs and data, find the root cause, implement a fix, add a regression test, and explain how recurrence will be prevented.

Where this repo already answers it: the last-unit race and duplicate-key tests (`tests/inventory/reserve.test.ts`), and database uniqueness on payment idempotency keys, provider references and one refund per return (`tests/db/constraints.test.ts`). Still needed: order creation from a verified payment event, with logs to inspect.

## Cross-cutting requirements [BRIEF, section 8]

Security, reliability (do not retry non-idempotent actions blindly), performance (paginate, index measured patterns, avoid N+1, evidence for optimisation claims), accessibility, maintainability (typed contracts, linting, migration discipline), observability (structured logs, request IDs, health checks, basic metrics), data integrity (constraints, transactions, explicit state transitions, audit history).

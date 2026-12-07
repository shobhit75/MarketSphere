# Delivery Roadmap: Assessments 01, 02 and 04

One slice per pull request, each with migrations (where needed), tests, documentation and captured results. Assessments 01, 02 and 04 are built together because the UI, the API and the security layer depend on each other.

| Slice | Backend (Assessment 02) | Security (Assessment 04) | UI (Assessment 01) |
|---|---|---|---|
| 0 | Repo layout decision, config and typed env, error envelope, request IDs, health endpoints, graceful shutdown | Log redaction, security headers | Next.js app shell, API client generation, layouts |
| 1 | Users, register and login, seller application and admin approval | argon2id, access and refresh tokens, revocation, role matrix, scoped-query policy module, authorization matrix test | Login and register, seller apply, admin seller queue |
| 2 | Catalog, variants, stock ledger endpoints | Mass-assignment tests, safe image upload | Seller product and inventory screens |
| 3 | Cart, checkout, sandbox payment | Server-side pricing, idempotency, rate limits on checkout, amount check | Storefront browse and search, product page, cart, checkout |
| 4 | Orders and per-line fulfilment | Order privacy tests | Order list and tracking, seller orders |
| 5 | Returns and refunds | Refund once, ownership on returns | Return flow, admin returns queue |
| 6 | Reviews | Verified-purchase rule, moderation | Review form and list |
| 7 | Settlements | Duplicate-run test, admin audit | Seller settlements, admin dashboards |

Parallel work that lands alongside: CI additions for the API and web app (Assessment 11), Docker Compose for the whole stack (Assessment 09), and OpenAPI plus a Postman collection generated from the same schemas (Assessment 13).

Not scheduled yet: the pricing and feed engine and recommendation service (Assessments 05 and 06), the rest of the reservation engine such as the expiry sweep (Assessment 07), real provider integrations (Assessment 08), deployment (Assessment 14), and the incident simulation (Assessment 15).

## Open decisions across these designs

1. Language for Express: TypeScript (A02 design).
2. Real authentication from slice 1 (A04 design).
3. Sandbox payments now, real provider in Assessment 08 (A02 design).
4. Discount funding and the 7-day return window and settlement hold (A02 design).
5. Tailwind with Radix or Material UI; monorepo layout; same-origin cookie sessions (A01 design).

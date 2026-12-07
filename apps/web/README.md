# MarketSphere web (Assessment 01: Storefront and seller UI)

Next.js (App Router) + TypeScript + Tailwind + TanStack Query + Zod.

## What is real and what is mocked
| Part | Status |
|---|---|
| Pages: storefront, product, cart, checkout, orders and tracking, seller overview/catalog/inventory, admin dashboard | Built |
| Server-side validation and stock/ownership rules | Built in `src/server/mock-store.ts`, reached only over HTTP (`/api/v1/*`) |
| Express API, PostgreSQL, real auth (JWT/RBAC), real payment | **Not built yet.** The mock API is in-memory and resets on restart. "Viewing as" uses a demo header, not real sign-in. |
| Order states after `paid` (packed, shipped, delivered) | Shown in tracking, but nothing moves an order past `paid` yet (needs warehouse/shipping work) |

The UI only talks to the REST contract through `src/lib/api.ts`. To switch to Express, set `NEXT_PUBLIC_API_BASE_URL` and keep the same routes and error shape
(`{ error: { code, message, details? }, requestId }`).

## Run
```bash
cd apps/web
cp .env.example .env.local
npm install
npm run dev        # http://localhost:3000
npm run typecheck && npm run lint && npm test
```
Try it: add "Chanderi cotton stole / Maroon" (1 in stock) in two browsers (or one normal + one private window), check out in both; the second is refused.

## Design decisions
- **Backend owns the rules.** Forms validate for speed; the API re-validates with the same Zod schemas and returns field-level errors the forms display.
- **Reserve at order, deduct at payment.** Checkout holds stock (`reserved`) all-or-nothing; paying converts the hold into a stock deduction, and paying twice is a no-op. This mirrors the planned inventory ledger (Assessments 03 and 07).
- **Unknown vs. not yours returns the same 404** for orders, so IDs can't be probed.
- **TanStack Query** for server state (no Redux: there is no client-only global state worth it).
- **Accessibility:** labelled controls, visible focus, `aria-live` results count, `role="alert"` errors, reduced-motion respected, skip link.

## Tests (Vitest + React Testing Library)
`src/server/mock-store.test.ts` (last-item race, oversell, ownership, idempotent pay, filters), `src/lib/schemas.test.ts`, `src/components/CheckoutForm.test.tsx`.
Playwright end-to-end tests are not included yet.

## Known limitations
Product images are placeholder tiles; no real auth; in-memory data; search is a simple substring match; no discounts/shipping cost; no e2e tests; evidence (test run output, screenshots, recording) still to be captured by you.

# Assessment 01: Storefront and Seller UI (design)

Tags: **[BRIEF]** in the project brief. **[DECIDED]** chosen earlier by the project owner. **[PROPOSED]** our recommendation, awaiting confirmation.

## 1. Scope

Objective [BRIEF]: product discovery, search and filter, product details, cart, checkout, order tracking, seller catalog, inventory, and admin dashboards, with responsive layouts. Acceptance [BRIEF]: the expected business behaviour is enforced by the backend, not only simulated in the interface. The UI therefore never decides a price, a stock level, an ownership rule or a state transition: it shows what the API returns and reports what the API refuses.

Stack [BRIEF]: React, Next.js App Router, TypeScript, Tailwind CSS **or** Material UI; TanStack Query and/or Redux Toolkit; form validation with a schema library; React Testing Library and Playwright. TanStack Query and Zod are already [DECIDED] (ADR-003).

## 2. Stack choices [PROPOSED]

| Concern | Choice | Reason |
|---|---|---|
| Styling | Tailwind CSS with Radix UI primitives | Accessible dialogs, menus and tabs without writing the focus handling ourselves; fastest route to responsive layouts |
| Server state | TanStack Query | Caching, retries, optimistic updates with rollback |
| Forms | react-hook-form with the Zod resolver | Same Zod schemas style as the API; field-level errors map directly from API `details` |
| API client | Types generated from the API's OpenAPI document (`openapi-typescript`) plus a thin fetch wrapper | Request and response types cannot drift from the backend; reused by Assessment 13 |
| Tests | Vitest and React Testing Library for components; Playwright for end-to-end; `@axe-core/playwright` for accessibility | Matches the brief's testing row |

Tailwind or Material UI is the learner's choice per the brief; change this row if you prefer Material UI.

## 3. Route map (App Router)

| Area | Routes | Rendering |
|---|---|---|
| Public storefront | `/` home, `/search`, `/products/[id]` | Server components with revalidation: fast, crawlable, cacheable |
| Auth | `/login`, `/register` | Client forms |
| Customer | `/cart`, `/checkout`, `/orders`, `/orders/[id]`, `/orders/[id]/return` | Client components with TanStack Query, behind login |
| Seller | `/seller/apply`, `/seller` dashboard, `/seller/products`, `/seller/products/new`, `/seller/products/[id]`, `/seller/inventory`, `/seller/orders`, `/seller/settlements` | Client, seller role only |
| Admin | `/admin` dashboard, `/admin/sellers`, `/admin/returns`, `/admin/discounts`, `/admin/settlements`, `/admin/reviews` | Client, admin role only |

Route groups `(storefront)`, `(seller)`, `(admin)` carry separate layouts. Role gating in the UI hides navigation only; the API is what refuses access.

## 4. Behaviour the UI must get right

- **Cart:** quantity changes update optimistically and roll back if the API refuses; inactive or out-of-stock lines are flagged from the API's data.
- **Checkout:** a fresh `Idempotency-Key` is generated per checkout attempt and reused for retries of that attempt, so a double click or a network retry cannot create two orders. The submit button is disabled while pending. After a definite result (success or a non-retryable error) the key is discarded.
- **Stock conflict:** a `409 INSUFFICIENT_STOCK` response is shown against the specific line, with a one-click path back to the cart. The UI never says "reserved" until the API has confirmed it.
- **Payment (sandbox):** the confirm action calls the sandbox endpoint; result and failure states are explicit.
- **Order tracking:** a timeline built from the order status history returned by the API, with per-line fulfilment status for partial fulfilment.
- **Seller inventory:** table of SKUs with on-hand, reserved and available; stock changes are submitted as ledger receipts or adjustments with a reason, never as direct overwrites.
- **Admin:** seller approval queue, returns queue, discount management, settlement run and approval, and a dashboard of sales and queue sizes.
- **Every screen** has loading, empty and error states with a retry action. Error messages come from a map of API error codes to plain language; unknown codes show a generic message and the request ID, never raw server text.

## 5. Session handling [PROPOSED, aligns with Assessment 04]

Tokens are never stored in `localStorage`. The Next.js server acts as a thin same-origin proxy to the Express API: the access and refresh tokens live in `HttpOnly`, `Secure`, `SameSite=Lax` cookies, so page scripts cannot read them and no CORS is needed. State-changing requests carry a CSRF token (double-submit) and the proxy checks the `Origin` header. Details and tests are in `docs/a04-marketplace-security.md`.

## 6. Accessibility and responsiveness [BRIEF section 8]

- Semantic elements first (`button`, `a`, `label`, `table`, landmarks); ARIA only where HTML has no equivalent.
- Everything operable by keyboard with a visible focus ring; dialogs trap and restore focus (Radix).
- Validation errors are visible, associated with their field (`aria-describedby`) and announced politely.
- Mobile first with Tailwind breakpoints; touch targets at least 44 by 44 px; tables collapse to cards on narrow screens; no horizontal scrolling at 360 px wide.
- Colour is never the only signal; contrast meets WCAG AA.

## 7. API support the UI needs beyond Assessment 02 as drafted [PROPOSED]

| Need | Addition |
|---|---|
| Category list and search suggestions | `GET /categories`; search by `q` backed by a `tsvector` or trigram index (slow search is also an Assessment 15 scenario, so measure it) |
| Admin dashboards | `GET /admin/reports/summary` (sales, orders by status, queue sizes) with a date range |
| Seller dashboard | `GET /seller/reports/summary` for that seller only |
| Order timeline | Status history included in `GET /orders/:id` |
| Product images | An upload endpoint with the safety rules in Assessment 04; until then products use image URLs or a placeholder |

## 8. Test plan

- **Component tests (RTL):** cart line quantity rules, checkout form validation messages, error-code mapping, role-based navigation visibility, empty and error states.
- **End-to-end (Playwright), against the real API and database:** browse, add to cart, checkout, sandbox pay, see the order; seller applies, admin approves, seller publishes a product and receives stock; return request through refund; two browser contexts racing for the last unit with exactly one winner and a clear message for the other.
- **Accessibility:** axe scan on the key pages, plus a keyboard-only walkthrough of checkout.
- **Failure paths:** API down, 409 on stock, 422 on validation, expired session redirecting to login.
- **Evidence [BRIEF]:** Playwright traces and screenshots of each key page at desktop and mobile widths, and a short recording of the checkout and seller flows.

## 9. Repository layout [PROPOSED, needs a decision]

The repo currently holds the API at the root. Adding the web app and the Python service argues for npm workspaces now, before more code exists:

```
apps/api/        Express service (moves from src/, tests/, package.json)
apps/web/        Next.js app
services/fastapi/  Python pricing and recommendation service
migrations/      shared SQL migrations (stay at the repo root)
db/              seed data
docs/
```

Moving files is cheap today and expensive later. The move would be its own commit in the first backend slice.

## 10. Decisions needed

1. Tailwind with Radix, or Material UI?
2. Monorepo layout as above, moving the API into `apps/api`?
3. Same-origin proxy with cookie sessions, as in section 5?

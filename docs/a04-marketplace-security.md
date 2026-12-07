# Assessment 04: Marketplace Security (design)

Tags: **[BRIEF]** in the project brief. **[DECIDED]** chosen earlier by the project owner. **[PROPOSED]** our recommendation, awaiting confirmation.

## 1. Scope

Objective [BRIEF]: enforce seller ownership, customer order privacy, admin permissions, secure checkout, validation, rate limits, and safe upload handling. The checklist adds concurrency, duplicate requests and events, transaction boundaries and safe retry [BRIEF]. Cross-cutting security requirements [BRIEF section 8]: authorization enforced server-side, input validated, secrets protected, HTTPS in deployed environments, least privilege, no sensitive records in logs. Stack row [BRIEF]: JWT or session approach, **refresh and revocation**, RBAC and **resource-level authorization**.

## 2. Change to the Assessment 02 plan

The Assessment 02 design deferred refresh, revocation and rate limiting to this assessment and proposed a minimal login first. That would mean building authentication twice. **Recommendation:** build the real authentication (hashed passwords, short-lived access tokens, rotating refresh tokens, revocation) and the central authorization policy in the first backend slice, and let this assessment add the hardening layers and the proof (matrix tests, abuse tests). It keeps one auth design from the start. [PROPOSED]

## 3. Threats and controls

| Threat | Marketplace example | Control | Proof |
|---|---|---|---|
| Broken object-level access (IDOR) | Customer A requests customer B's order id | Every order query is scoped by `customer_id` in SQL; not owned returns 404 | Ownership tests |
| Cross-seller tampering | Seller edits another seller's product or SKU price | Queries scoped by `seller_id`; composite foreign keys already keep seller consistent in the database | Ownership tests |
| Privilege escalation | Register with `role: admin`; a seller approves themselves | Role is never read from request bodies; schemas reject unknown fields; approvals admin only | Mass-assignment tests |
| Price tampering | Client sends a cheaper unit price at checkout | Server prices every line from the database and ignores client prices; payment confirmation checks the paid amount equals the order total | Checkout tests |
| Discount abuse | Same code redeemed repeatedly or concurrently | Usage limits enforced by a database trigger that locks the discount row | Existing concurrency test |
| Replay and duplicates | Repeated checkout, payment event or refund | Idempotency keys; unique constraints on payments, refunds, settlement lines | Duplicate tests |
| Reservation hoarding | Reserve all stock and abandon | Reservation expiry; cap on active reservations per customer | Limit tests |
| Credential attacks | Password guessing, account enumeration | argon2id hashing; per-account and per-IP rate limits; identical response and timing for unknown email and wrong password | Rate-limit and enumeration tests |
| Token theft | XSS reads a token | Tokens only in `HttpOnly` cookies; strict CSP; React output escaping; no `dangerouslySetInnerHTML` | Header tests |
| CSRF | Hostile site posts with the user's cookie | `SameSite=Lax`, CSRF token on state changes, `Origin` check | CSRF test |
| Injection | SQL in the search box | Kysely parameterised queries only; no string-built SQL | Hostile-input test |
| Malicious upload | Script disguised as an image, oversized file, path traversal | Section 6 | Upload tests |
| Information leakage | Stack traces, SQL errors, PII in logs | Safe error envelope; log redaction; request IDs | Leak tests |
| Webhook spoofing | Fake "payment succeeded" request | Signature verification and event deduplication (Assessment 08) | Assessment 08 tests |
| Secrets in source | Keys committed | `.env` ignored, safe `.env.example`, secret scanning in CI (Assessment 11) | CI |

## 4. Authentication and revocation

- Passwords hashed with argon2id; minimum length enforced; never logged.
- **Access token:** JWT, 15 minutes, carries `sub`, `role`, `jti`, `ver`. Signed with a key identified by `kid` so keys can rotate.
- **Refresh token:** opaque random value, only its hash stored. Rotated on every use. Reuse of an already-used refresh token revokes the whole token family and forces re-login (stolen-token detection).
- **Immediate revocation:** each user has a `token_version`. Password change, role change, suspension or admin lock increments it; the auth middleware compares the token's `ver` against the current value (cached in Redis, database as fallback). A suspended seller's token stops working at once, not at expiry.
- Logout revokes the refresh family and denylists the access token's `jti` until it expires.

New tables [PROPOSED]: `refresh_tokens(id, user_id, family_id, token_hash, expires_at, used_at, revoked_at)`, and `users.token_version`.

## 5. Authorization

- One policy module, `can(actor, action, resource)`, used by every service function; routes never make ownership decisions themselves.
- **Role matrix** (customer, seller, admin; warehouse operator and support agent are added with shipping and disputes):

| Capability | Customer | Seller | Admin |
|---|---|---|---|
| Browse catalog | yes | yes | yes |
| Own cart, checkout, own orders | yes | no | no |
| Manage own products, SKUs, stock | no | yes (active seller) | read only |
| See orders | own | lines for own products only | all, audited |
| Approve sellers, moderate reviews | no | no | yes |
| Create discounts | no | own products | any |
| Approve returns | no | own lines | any |
| Run and approve settlements | no | view own | yes |

- **Resource level is enforced in the query:** `WHERE seller_id = :actorSellerId`, so a wrong id simply finds nothing. This is safer than loading a row and then checking it.
- **Customer order privacy:** customers see only their orders; sellers see their lines plus the minimum customer data needed to fulfil (name and shipping address, not email or account details); every admin view of an order is written to the audit log.
- **Least privilege in the database:** the API connects with a role that can read and write application tables but cannot alter schema; the analytics service gets a read-only role. PostgreSQL row-level security is a possible stretch; the trade-off is more moving parts for defence in depth beyond scoped queries.
- Denials are logged as security events.

## 6. Safe uploads (product images)

| Rule | Detail |
|---|---|
| Who | Only the seller who owns the product |
| Allowed types | JPEG, PNG, WebP. **SVG is refused** (it can carry script) |
| Size and count | 5 MB per file, a per-product and per-seller cap |
| Type check | Read the file's magic bytes and decode it; the declared `Content-Type` and the extension are ignored |
| Sanitise | Re-encode the image (strips metadata and any embedded payload) |
| Name and path | Server-generated random name; the client filename is never used in a path |
| Storage | Not under the web root; object storage in Assessment 08 with private access and signed or proxied delivery |
| Delivery | Fixed `Content-Type`, `X-Content-Type-Options: nosniff` |
| Record | `product_images(id, product_id, storage_key, content_type, bytes, sha256, created_by, created_at)` |

Uploads go through the API for validation; direct-to-storage upload can replace this later without changing the rules.

## 7. Rate limiting

Redis-backed limits, with `429` and `Retry-After`:

| Endpoint group | Limit (starting values) |
|---|---|
| Login | 5 failures per 15 minutes per account and per IP, with backoff |
| Register, password reset | 5 per hour per IP |
| Checkout and payment confirm | 10 per minute per user |
| Search and browse | 120 per minute per IP |
| Everything else | 600 per 10 minutes per user |

If Redis is unavailable, authentication endpoints fall back to a stricter in-process limiter (fail closed), while browse endpoints fail open and log it. [PROPOSED]

## 8. Transport, headers and secrets

- HTTPS only in deployed environments, with HSTS (hosting is Assessments 11 and 14).
- `helmet` defaults on the API; a strict Content Security Policy on the web app; CORS allow-list on the API (not needed for the same-origin proxy).
- Request size limits and a content-type allow-list on every route.
- Environment validated at startup; the process refuses to start with a missing or weak secret. No secrets in logs, images or the repository; secret scanning in CI.
- Logs are structured with a request ID and a redaction list (authorization, cookie, password, token, card-like values). A test asserts that logged output never contains a test secret.

## 9. Test plan

- **Authorization matrix, generated from the table above:** every endpoint, every role, owned and not-owned resource, with the expected status. One failing row fails the build.
- **IDOR and ownership:** cross-customer order reads, cross-seller edits, seller viewing other sellers' lines.
- **Mass assignment:** register with `role=admin`, patch with `sellerId`, extra fields on every write.
- **Price tampering and amount mismatch:** client price ignored; confirming a payment with the wrong amount is rejected.
- **Authentication:** refresh rotation, reuse revokes the family, logout, suspended seller's token rejected immediately, expired token, tampered signature, `alg=none`.
- **Enumeration:** login and register responses identical for unknown and known emails.
- **Rate limits:** the sixth failed login gets 429 with `Retry-After`; limits reset; Redis outage behaviour (failure path).
- **Uploads:** spoofed content type, polyglot file, oversized file, traversal filename, SVG, truncated image, upload to a product the seller does not own.
- **Injection:** hostile strings in search and ids return safe results or 422, never a database error.
- **Leakage:** error bodies contain no stack, SQL or table names; logs redact secrets.
- **CSRF and headers:** state change without the token is refused; security headers present.
- **Evidence [BRIEF]:** the matrix test output, a short recording of an attempted cross-account access being refused, and the CI result.

## 10. Decisions needed

1. Build real auth (rotation and revocation) in the first backend slice rather than a minimal version first? [PROPOSED: yes]
2. Same-origin proxy with cookie sessions (see the UI design)? [PROPOSED: yes]
3. Redis outage policy as in section 7?
4. Is row-level security wanted as a stretch goal, or are scoped queries plus tests enough?

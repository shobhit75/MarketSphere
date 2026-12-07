# Authentication and role-based access control

## Authentication provider

MarketSphere uses Clerk for customer sign-in and sign-up with email verification codes. The Next.js UI calls Clerk's email-code methods; Clerk sends and verifies the code and manages the browser session. MarketSphere never stores passwords or OTP values.

The Clerk SDK is optional in local development while its environment keys are blank. In that mode, the storefront keeps the existing demo identity selector. Once a Clerk publishable key is configured, the application uses Clerk controls and does not fall back to demo identity headers.

## Email-code flow

1. A visitor enters an email address and selects **Send OTP**.
2. The frontend starts Clerk's `signUpIfMissing` email-code flow, so it can handle sign-in and new account creation without revealing whether the email is already registered.
3. The visitor enters the six-digit code. Existing users complete sign-in; a verified new user is transferred to Clerk sign-up and completes the account.
4. The frontend gets a Clerk session token and calls `POST /api/v1/auth/bootstrap`.
5. The API independently verifies the token, retrieves the user from Clerk's Backend API, and requires the primary email address to have `verified` status.
6. If the Clerk subject is not mapped yet, the API creates or matches a local customer row and inserts a `customer` role mapping. Existing seller and staff mappings are preserved. No role, party ID or user email supplied by the browser is trusted.

The dedicated Clerk application **MarketSphere** has been created in the connected workspace. Its development instance is configured for email-code sign-in and sign-up, with password authentication disabled. The public publishable key and issuer are prefilled in `.env.example`. Add the instance's server secret key to your ignored local `.env` file before testing the complete API flow. Do not commit secret keys or session tokens.

## Runtime configuration

Configure these values from the **same Clerk application instance**:

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Public development publishable key used by Next.js |
| `CLERK_SECRET_KEY` | Server-only Clerk Backend API and JWKS verification key |
| `CLERK_ISSUER` | Exact session-token issuer for the selected Clerk instance |
| `CLERK_AUTHORIZED_PARTIES` | Comma-separated trusted frontend origins, including scheme and port |

The backend uses Clerk's `verifyToken` with the secret key, exact issuer and authorized-party allow-list. Clerk's JWKS is resolved by the SDK; do not replace this with an unverified JWT decode or a client-supplied role. Production API startup fails when the secret key, issuer or trusted origin list is missing.

For local Compose development, copy `.env.example` to `.env` and add `CLERK_SECRET_KEY` from the MarketSphere development instance's Clerk Dashboard API keys. The app ID is `app_3NA8ez5jA4VHbvKgzIvDy1Z70p3`; the development instance ID is `ins_3NA8f3h3bvD7TlQbuLG8diYVNrC`. For production, store them as host secrets. Never place `CLERK_SECRET_KEY` in a `NEXT_PUBLIC_*` variable, Docker build argument, client bundle or source control. Only the publishable key belongs in the frontend build.

## Database role mapping

Migration `0013_auth_identities.sql` creates `auth_identities`. Each row maps a Clerk `sub` to a role and, for customer/seller roles, the corresponding local party record.

Supported roles:
- `customer`: must reference exactly one customer row
- `seller`: must reference exactly one seller row
- `support_agent`
- `operations_analyst`
- `finance_admin`
- `platform_admin`

Internal staff roles must not reference customer or seller rows. A customer or seller can have at most one mapped identity. Database constraints enforce the role-to-party shape and foreign-key ownership. The API loads role and party IDs from this table; JWT role, email, customer-ID and seller-ID claims are ignored.

A newly verified Clerk user is provisioned as a **customer only**. A matching local customer email can be linked only when that customer is not already mapped to another subject. The endpoint is idempotent for an already mapped active identity. Disabled identities are not reactivated automatically. Seller and staff role mappings remain controlled operator actions.

Example for a reviewed existing customer mapping:

~~~sql
INSERT INTO auth_identities (subject, role, customer_id)
SELECT 'clerk-user-subject', 'customer', id
FROM customers
WHERE id = 1;
~~~

Example for internal staff:

~~~sql
INSERT INTO auth_identities (subject, role)
VALUES ('clerk-staff-subject', 'support_agent');
~~~

Disable access immediately without deleting the mapping:

~~~sql
UPDATE auth_identities
SET is_active = false, updated_at = now()
WHERE subject = 'clerk-user-subject';
~~~

Do not allow customers or sellers to change their own role or subject mapping.

## Current route enforcement

| Route group | Required role |
|---|---|
| `POST /api/v1/auth/bootstrap` | Verified Clerk session; provisions or resolves identity |
| `GET /api/v1/auth/me` | Any active mapped identity |
| `/api/v1/cart` | customer |
| `/api/v1/checkout` | customer |
| `/api/v1/orders` | customer |
| Customer payment-intent and sandbox-completion routes | customer |
| `POST /api/v1/catalog/recommendations` | customer |
| `/api/v1/seller` | seller |

The seller guard also requires the linked seller record to remain active. Customer and seller IDs placed in `res.locals` come from the verified database identity or the explicitly enabled local demo adapter, never from untrusted bearer-token claims.

The generic `requireRoles(...roles)` middleware is available for future staff routers. The repository does not yet expose support, operations, finance or platform-admin business endpoints; those roles can authenticate and inspect `/auth/me`, but they are not granted access to customer or seller routes.

Public catalog reads and health endpoints remain public. The sandbox payment webhook remains protected by its existing raw-body HMAC verification and is not a bearer-token route.

## Local demo mode

The existing `X-Demo-Customer-ID` and `X-Demo-Seller-ID` headers remain available only when both conditions hold:
- `NODE_ENV` is not `production`
- `DEMO_AUTH_ENABLED=true`

The adapter validates that the referenced customer exists and that the seller is active. It rejects a request containing both demo identity headers. A supplied bearer token takes precedence over demo headers. Production mode always rejects demo headers.

## Verification

The PostgreSQL auth tests cover Clerk JWT signatures, issuer mismatch, expiry, disabled identities, role mismatch, ignored token-supplied role claims, idempotent customer bootstrap, and production rejection of demo headers. CI also runs migration round-trip, database, web type-check, FastAPI and Docker Compose checks.

## Remaining security work

- Add the MarketSphere Clerk development secret to local/runtime secrets; configure a separate production Clerk instance and production domain before deployment.
- Add audited operator workflows for seller/staff provisioning and role changes.
- Add support, operations, finance and platform-admin routers with narrowly scoped permissions.
- Add browser-session renewal/logout/revocation tests, auth rate limiting, abuse monitoring and production end-to-end tests.
- Restrict allowed origins to the exact local and production frontend URLs in each environment.

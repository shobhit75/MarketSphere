# Authentication and role-based access control

## Scope

The Express API accepts RS256-signed JWT access tokens from a trusted external identity provider. The API verifies the signature and standard access-token claims, then resolves the user's current role and marketplace-party binding from PostgreSQL.

This is API authentication and authorization, not a complete login product. The application does not collect passwords, issue tokens, implement password reset/MFA, or expose an endpoint that can assign roles. Those functions remain with the chosen identity provider and a controlled operator provisioning process.

## Token contract

Send the token on protected routes:

~~~http
Authorization: Bearer <access-token>
~~~

The verifier accepts only RS256 and requires:
- iss to exactly match AUTH_JWT_ISSUER
- aud to contain AUTH_JWT_AUDIENCE
- a non-empty sub no longer than 255 characters
- integer iat and exp claims, with a maximum token lifetime of one hour
- an optional nbf claim that is already valid, allowing at most 60 seconds of clock skew

The verifier reads a base64-encoded PEM SubjectPublicKeyInfo RSA public key from AUTH_JWT_PUBLIC_KEY_BASE64. The key must be at least 2048 bits. The API never receives the issuer's private signing key. This release uses one configured public key; JWKS discovery, key-ID rotation and multi-key rollover are future work.

In production, the API process runs with NODE_ENV=production (set API_NODE_ENV=production when using the supplied Compose file), causing startup to fail unless issuer, audience and public-key configuration are present and valid. Keep the public key and issuer settings aligned with the trusted token issuer. Do not place private keys, access tokens or production credentials in source control.

## Database role mapping

Migration 0013_auth_identities.sql creates auth_identities. Each row maps one identity-provider sub to a role and, for customer/seller roles, the corresponding local party record.

Supported roles:
- customer: must reference exactly one customer row
- seller: must reference exactly one seller row
- support_agent
- operations_analyst
- finance_admin
- platform_admin

Internal staff roles must not reference customer or seller rows. A customer or seller can have at most one mapped identity. Database constraints enforce the role-to-party shape and foreign-key ownership. The API loads role and party IDs from this table; JWT role, email, customer-ID and seller-ID claims are ignored.

Provision identities through a reviewed, privileged database operation after the external identity has been verified. Example for an existing customer:

~~~sql
INSERT INTO auth_identities (subject, role, customer_id)
SELECT 'issuer-specific-subject', 'customer', id
FROM customers
WHERE id = 1;
~~~

Example for internal staff:

~~~sql
INSERT INTO auth_identities (subject, role)
VALUES ('issuer-specific-staff-subject', 'support_agent');
~~~

Disable access immediately without deleting the audit mapping:

~~~sql
UPDATE auth_identities
SET is_active = false, updated_at = now()
WHERE subject = 'issuer-specific-subject';
~~~

Role changes and provisioning should use an audited operator workflow. Do not allow customers or sellers to change their own role or subject mapping.

## Current route enforcement

| Route group | Required role |
|---|---|
| /api/v1/cart | customer |
| /api/v1/checkout | customer |
| /api/v1/orders | customer |
| Customer payment-intent and sandbox-completion routes | customer |
| POST /api/v1/catalog/recommendations | customer |
| /api/v1/seller | seller |
| GET /api/v1/auth/me | Any valid mapped identity |

The seller guard also requires the linked seller record to remain active. Customer and seller IDs placed in res.locals come from the verified database identity or the explicitly enabled local demo adapter, never from untrusted bearer-token claims.

The generic requireRoles(...roles) middleware is available for future staff routers. The current repository does not yet expose support, operations, finance or platform-admin business endpoints; those roles can authenticate and inspect /auth/me, but are not granted access to customer or seller routes.

Public catalog reads and health endpoints remain public. The sandbox payment webhook remains protected by its existing raw-body HMAC verification and is not a bearer-token route.

## Local development

The existing X-Demo-Customer-ID and X-Demo-Seller-ID headers remain available only when both conditions hold:
- NODE_ENV is not production
- DEMO_AUTH_ENABLED=true

The adapter validates that the referenced customer exists and that the seller is active. It rejects a request containing both demo identity headers. A supplied bearer token takes precedence over demo headers. Production mode always rejects demo headers.

## Verification

The API test suite covers valid RS256 access, invalid signatures, expired tokens, disabled identities, role mismatch, ignoring token-supplied role claims, and production rejection of demo headers. CI also runs the existing migration round-trip and full service tests.

## Remaining work

- Integrate the selected identity provider's login, enrollment, MFA and token-issuance flow.
- Add JWKS discovery and key rotation if the provider requires rotating signing keys.
- Add reviewed staff provisioning and role-change audit workflows.
- Add support, operations, finance and platform-admin routers with narrowly scoped permissions.
- Add end-to-end browser session/token renewal and logout/revocation behavior.
- Add rate limiting and security monitoring at the authentication boundary.

import { createClerkClient, verifyToken } from '@clerk/backend';
import type { RequestHandler } from 'express';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import type { Database, AuthRole } from '../../database/types.js';

export interface AuthenticatedPrincipal {
  subject: string;
  role: AuthRole;
  customerId: string | null;
  sellerId: string | null;
  authMethod: 'clerk' | 'demo';
}

interface ClerkSessionClaims {
  sub: string;
  iss: string;
  exp: number;
  iat: number;
  azp?: string;
}

function authorizedParties(): string[] {
  return (process.env.CLERK_AUTHORIZED_PARTIES ?? process.env.FRONTEND_ORIGIN ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export function assertAuthenticationConfiguration(): void {
  if (!process.env.CLERK_SECRET_KEY?.trim()) {
    throw new Error('CLERK_SECRET_KEY is required when NODE_ENV=production');
  }
  if (!process.env.CLERK_ISSUER?.trim()) {
    throw new Error('CLERK_ISSUER is required when NODE_ENV=production');
  }
  if (authorizedParties().length === 0) {
    throw new Error('CLERK_AUTHORIZED_PARTIES must contain at least one trusted frontend origin');
  }
}

async function verifyClerkSessionToken(token: string): Promise<ClerkSessionClaims | null> {
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  const jwtKey = process.env.CLERK_JWT_KEY?.trim();
  const issuer = process.env.CLERK_ISSUER?.trim();
  const parties = authorizedParties();
  if ((!secretKey && !jwtKey) || !issuer || parties.length === 0) return null;

  try {
    const verification = await verifyToken(token, {
      ...(jwtKey ? { jwtKey } : { secretKey: secretKey! }),
      issuer,
      authorizedParties: parties,
      clockSkewInMs: 60_000,
    }) as unknown;

    // @clerk/backend 3.36.x returns the verified claims directly. Newer SDK
    // releases wrap them in { data, errors }; accept either documented shape.
    let verifiedPayload: unknown = verification;
    if (verification !== null && typeof verification === 'object'
      && !('sub' in verification)
      && ('data' in verification || 'errors' in verification)) {
      const result = verification as { data?: unknown; errors?: unknown };
      if (result.errors || !result.data) return null;
      verifiedPayload = result.data;
    }
    if (verifiedPayload === null || typeof verifiedPayload !== 'object' || Array.isArray(verifiedPayload)) {
      return null;
    }

    // The signature, issuer and authorized party are verified by Clerk above.
    // Narrow the SDK's generic payload to the claims this API relies on.
    const claims = verifiedPayload as Record<string, unknown>;
    const sub = claims.sub;
    const iss = claims.iss;
    const exp = claims.exp;
    const iat = claims.iat;
    const azp = claims.azp;
    if (
      typeof sub !== 'string' || !sub.trim() || sub.length > 255
      || typeof iss !== 'string'
      || typeof exp !== 'number' || !Number.isSafeInteger(exp)
      || typeof iat !== 'number' || !Number.isSafeInteger(iat)
    ) {
      return null;
    }
    return {
      sub,
      iss,
      exp,
      iat,
      ...(typeof azp === 'string' ? { azp } : {}),
    };
  } catch {
    return null;
  }
}

function unauthorized(res: Parameters<RequestHandler>[1], message = 'A valid Clerk session token is required.'): void {
  res.status(401).json({
    error: {
      code: 'UNAUTHENTICATED',
      message,
      requestId: res.locals.requestId,
    },
  });
}

function setPrincipal(res: Parameters<RequestHandler>[1], principal: AuthenticatedPrincipal): void {
  res.locals.authPrincipal = principal;
  if (principal.customerId) res.locals.customerId = principal.customerId;
  if (principal.sellerId) res.locals.sellerId = principal.sellerId;
}

async function resolveClerkPrincipal(
  db: Kysely<Database>,
  claims: ClerkSessionClaims,
): Promise<AuthenticatedPrincipal | null> {
  const identity = await db
    .selectFrom('auth_identities')
    .select(['subject', 'role', 'customer_id as customerId', 'seller_id as sellerId', 'is_active as isActive'])
    .where('subject', '=', claims.sub)
    .executeTakeFirst();

  if (!identity || !identity.isActive) return null;

  if (identity.role === 'seller') {
    const seller = await db
      .selectFrom('sellers')
      .select(['status'])
      .where('id', '=', identity.sellerId!)
      .executeTakeFirst();

    if (!seller || seller.status !== 'active') {
      throw new Error('SELLER_NOT_ACTIVE');
    }
  }

  return {
    subject: identity.subject,
    role: identity.role,
    customerId: identity.customerId,
    sellerId: identity.sellerId,
    authMethod: 'clerk',
  };
}

export function authenticate(db: Kysely<Database>): RequestHandler {
  return async (req, res, next) => {
    const authorization = req.get('authorization');

    if (authorization !== undefined) {
      const match = /^Bearer ([^\s]+)$/i.exec(authorization);
      if (!match) {
        unauthorized(res);
        return;
      }

      const claims = await verifyClerkSessionToken(match[1]!);
      if (!claims) {
        unauthorized(res, 'The Clerk session token is invalid, expired, or from an untrusted origin.');
        return;
      }

      try {
        const principal = await resolveClerkPrincipal(db, claims);
        if (!principal) {
          unauthorized(res, 'The verified Clerk identity has not been provisioned or is disabled.');
          return;
        }
        setPrincipal(res, principal);
        next();
      } catch (error) {
        if (error instanceof Error && error.message === 'SELLER_NOT_ACTIVE') {
          res.status(403).json({
            error: {
              code: 'SELLER_NOT_ACTIVE',
              message: 'This seller account is not active.',
              requestId: res.locals.requestId,
            },
          });
          return;
        }
        next(error);
      }
      return;
    }

    const demoEnabled =
      process.env.NODE_ENV !== 'production' && process.env.DEMO_AUTH_ENABLED === 'true';
    const demoCustomerId = req.header('x-demo-customer-id');
    const demoSellerId = req.header('x-demo-seller-id');

    if (!demoEnabled || (demoCustomerId && demoSellerId)) {
      unauthorized(res);
      return;
    }

    if (demoCustomerId !== undefined) {
      if (!/^[1-9]\d{0,18}$/.test(demoCustomerId) || BigInt(demoCustomerId) > 9_223_372_036_854_775_807n) {
        unauthorized(res, 'Supply a valid X-Demo-Customer-ID for local development.');
        return;
      }
      const customer = await db
        .selectFrom('customers')
        .select('id')
        .where('id', '=', demoCustomerId)
        .executeTakeFirst();
      if (!customer) {
        unauthorized(res, 'The development customer identity was not found.');
        return;
      }
      setPrincipal(res, {
        subject: 'demo:customer:' + customer.id,
        role: 'customer',
        customerId: customer.id,
        sellerId: null,
        authMethod: 'demo',
      });
      next();
      return;
    }

    if (demoSellerId !== undefined) {
      if (!/^[1-9]\d{0,18}$/.test(demoSellerId) || BigInt(demoSellerId) > 9_223_372_036_854_775_807n) {
        unauthorized(res, 'Supply a valid X-Demo-Seller-ID for local development.');
        return;
      }
      const seller = await db
        .selectFrom('sellers')
        .select(['id', 'status'])
        .where('id', '=', demoSellerId)
        .executeTakeFirst();
      if (!seller) {
        unauthorized(res, 'The development seller identity was not found.');
        return;
      }
      if (seller.status !== 'active') {
        res.status(403).json({
          error: {
            code: 'SELLER_NOT_ACTIVE',
            message: 'This seller account is not active.',
            requestId: res.locals.requestId,
          },
        });
        return;
      }
      setPrincipal(res, {
        subject: 'demo:seller:' + seller.id,
        role: 'seller',
        customerId: null,
        sellerId: seller.id,
        authMethod: 'demo',
      });
      next();
      return;
    }

    unauthorized(res);
  };
}

/**
 * The first verified Clerk sign-in creates a customer mapping when none exists.
 * An existing seller or staff identity is preserved; role assignment never comes
 * from browser input, public metadata, or JWT custom claims.
 */
export function bootstrapClerkCustomer(db: Kysely<Database>): RequestHandler {
  return async (req, res, next) => {
    const authorization = req.get('authorization');
    const match = authorization ? /^Bearer ([^\s]+)$/i.exec(authorization) : null;
    if (!match) {
      unauthorized(res);
      return;
    }

    const claims = await verifyClerkSessionToken(match[1]!);
    if (!claims) {
      unauthorized(res, 'The Clerk session token is invalid, expired, or from an untrusted origin.');
      return;
    }

    const secretKey = process.env.CLERK_SECRET_KEY?.trim();
    if (!secretKey) {
      res.status(503).json({
        error: {
          code: 'AUTH_PROVIDER_NOT_CONFIGURED',
          message: 'Clerk account provisioning is not configured on this API.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }

    try {
      const clerk = createClerkClient({ secretKey });
      const user = await clerk.users.getUser(claims.sub);
      const primaryEmail = user.emailAddresses.find(
        (address) => address.id === user.primaryEmailAddressId,
      );

      if (!primaryEmail || primaryEmail.verification?.status !== 'verified') {
        res.status(403).json({
          error: {
            code: 'VERIFIED_EMAIL_REQUIRED',
            message: 'Verify your primary email address with Clerk before entering MarketSphere.',
            requestId: res.locals.requestId,
          },
        });
        return;
      }

      const email = primaryEmail.emailAddress.trim().toLowerCase();
      const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || email;

      const principal = await db.transaction().execute(async (trx) => {
        const existingIdentity = await trx
          .selectFrom('auth_identities')
          .select(['subject', 'role', 'customer_id as customerId', 'seller_id as sellerId', 'is_active as isActive'])
          .where('subject', '=', claims.sub)
          .executeTakeFirst();

        if (existingIdentity) {
          if (!existingIdentity.isActive) throw new Error('IDENTITY_DISABLED');
          return {
            subject: existingIdentity.subject,
            role: existingIdentity.role,
            customerId: existingIdentity.customerId,
            sellerId: existingIdentity.sellerId,
            authMethod: 'clerk' as const,
          };
        }

        const matchedCustomer = await trx
          .selectFrom('customers')
          .select('id')
          .where(sql<boolean>`lower(email) = ${email}`)
          .executeTakeFirst();

        let customerId = matchedCustomer?.id ?? null;

        if (customerId) {
          const existingCustomerMapping = await trx
            .selectFrom('auth_identities')
            .select('subject')
            .where('customer_id', '=', customerId)
            .executeTakeFirst();
          if (existingCustomerMapping && existingCustomerMapping.subject !== claims.sub) {
            throw new Error('CUSTOMER_ALREADY_LINKED');
          }
        } else {
          const insertedCustomer = await trx
            .insertInto('customers')
            .values({ email, full_name: fullName })
            .returning('id')
            .executeTakeFirstOrThrow();
          customerId = insertedCustomer.id;
        }

        await trx
          .insertInto('auth_identities')
          .values({
            subject: claims.sub,
            role: 'customer',
            customer_id: customerId,
            seller_id: null,
            is_active: true,
          })
          .execute();

        return {
          subject: claims.sub,
          role: 'customer' as const,
          customerId,
          sellerId: null,
          authMethod: 'clerk' as const,
        };
      });

      if (principal.role === 'seller') {
        const seller = await db
          .selectFrom('sellers')
          .select('status')
          .where('id', '=', principal.sellerId!)
          .executeTakeFirst();
        if (!seller || seller.status !== 'active') {
          res.status(403).json({
            error: {
              code: 'SELLER_NOT_ACTIVE',
              message: 'This seller account is not active.',
              requestId: res.locals.requestId,
            },
          });
          return;
        }
      }

      setPrincipal(res, principal);
      res.status(200).json({
        data: {
          subject: principal.subject,
          role: principal.role,
          customerId: principal.customerId,
          sellerId: principal.sellerId,
          authMethod: principal.authMethod,
        },
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'IDENTITY_DISABLED') {
        unauthorized(res, 'This MarketSphere identity has been disabled. Contact support.');
        return;
      }
      if (error instanceof Error && error.message === 'CUSTOMER_ALREADY_LINKED') {
        res.status(409).json({
          error: {
            code: 'CUSTOMER_IDENTITY_CONFLICT',
            message: 'This customer record is already linked to another sign-in identity.',
            requestId: res.locals.requestId,
          },
        });
        return;
      }
      const postgresError = error as { code?: string };
      if (postgresError.code === '23505') {
        res.status(409).json({
          error: {
            code: 'IDENTITY_PROVISIONING_CONFLICT',
            message: 'This customer identity was linked by another request. Please retry sign-in.',
            requestId: res.locals.requestId,
          },
        });
        return;
      }
      next(error);
    }
  };
}

export function requireRoles(...allowedRoles: AuthRole[]): RequestHandler {
  return (_req, res, next) => {
    const principal = res.locals.authPrincipal as AuthenticatedPrincipal | undefined;
    if (!principal) {
      unauthorized(res);
      return;
    }
    if (!allowedRoles.includes(principal.role)) {
      res.status(403).json({
        error: {
          code: 'ROLE_FORBIDDEN',
          message: 'This role is not allowed to access the requested resource.',
          requestId: res.locals.requestId,
        },
      });
      return;
    }
    next();
  };
}

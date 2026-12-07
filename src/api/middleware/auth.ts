import { createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Kysely } from 'kysely';
import type { Database, AuthRole } from '../../database/types.js';

export interface AuthenticatedPrincipal {
  subject: string;
  role: AuthRole;
  customerId: string | null;
  sellerId: string | null;
  authMethod: 'jwt' | 'demo';
}

interface JwtClaims {
  sub: string;
  iss: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nbf?: number;
}

const CLOCK_SKEW_SECONDS = 60;
const MAX_TOKEN_TTL_SECONDS = 60 * 60;

function publicKeyFromEnvironment(): KeyObject | null {
  const encoded = process.env.AUTH_JWT_PUBLIC_KEY_BASE64?.trim();
  if (!encoded) return null;

  const pem = Buffer.from(encoded, 'base64').toString('utf8').trim();
  if (!pem.startsWith('-----BEGIN PUBLIC KEY-----')) {
    throw new Error('AUTH_JWT_PUBLIC_KEY_BASE64 must contain a base64-encoded PEM SubjectPublicKeyInfo key');
  }

  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('AUTH_JWT_PUBLIC_KEY_BASE64 must contain an RSA public key of at least 2048 bits');
  }
  return key;
}

export function assertAuthenticationConfiguration(): void {
  if (!process.env.AUTH_JWT_ISSUER?.trim()) {
    throw new Error('AUTH_JWT_ISSUER is required when NODE_ENV=production');
  }
  if (!process.env.AUTH_JWT_AUDIENCE?.trim()) {
    throw new Error('AUTH_JWT_AUDIENCE is required when NODE_ENV=production');
  }
  if (!publicKeyFromEnvironment()) {
    throw new Error('AUTH_JWT_PUBLIC_KEY_BASE64 is required when NODE_ENV=production');
  }
}

function decodeJsonSegment(segment: string): Record<string, unknown> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
    return decoded as Record<string, unknown>;
  } catch {
    return null;
  }
}

function verifyAccessToken(token: string): JwtClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];
  const header = decodeJsonSegment(encodedHeader);
  const payload = decodeJsonSegment(encodedPayload);
  if (!header || !payload || header.alg !== 'RS256' || (header.typ !== undefined && header.typ !== 'JWT') || header.crit !== undefined || header.b64 === false) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(encodedSignature)) return null;

  const issuer = process.env.AUTH_JWT_ISSUER?.trim();
  const audience = process.env.AUTH_JWT_AUDIENCE?.trim();
  const key = publicKeyFromEnvironment();
  if (!issuer || !audience || !key) return null;

  const signingInput = encodedHeader + '.' + encodedPayload;
  const signature = Buffer.from(encodedSignature, 'base64url');
  const signatureValid = verifySignature(
    'RSA-SHA256',
    Buffer.from(signingInput, 'utf8'),
    key,
    signature,
  );
  if (!signatureValid) return null;

  const now = Math.floor(Date.now() / 1000);
  const sub = payload.sub;
  const aud = payload.aud;
  const exp = payload.exp;
  const iat = payload.iat;
  const nbf = payload.nbf;

  if (
    typeof sub !== 'string' || !sub.trim() || sub.length > 255
    || payload.iss !== issuer
    || !(aud === audience || (Array.isArray(aud) && aud.includes(audience)))
    || typeof exp !== 'number' || !Number.isSafeInteger(exp)
    || typeof iat !== 'number' || !Number.isSafeInteger(iat)
    || exp <= now - CLOCK_SKEW_SECONDS
    || iat > now + CLOCK_SKEW_SECONDS
    || exp <= iat
    || exp - iat > MAX_TOKEN_TTL_SECONDS
    || (nbf !== undefined && (typeof nbf !== 'number' || !Number.isSafeInteger(nbf) || nbf > now + CLOCK_SKEW_SECONDS))
  ) {
    return null;
  }

  return {
    sub,
    iss: issuer,
    aud: aud as string | string[],
    exp,
    iat,
    ...(typeof nbf === 'number' ? { nbf } : {}),
  };
}

function unauthorized(res: Parameters<RequestHandler>[1], message = 'A valid bearer access token is required.'): void {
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

export function authenticate(db: Kysely<Database>): RequestHandler {
  return async (req, res, next) => {
    const authorization = req.get('authorization');

    if (authorization !== undefined) {
      const match = /^Bearer ([^\s]+)$/i.exec(authorization);
      if (!match) {
        unauthorized(res);
        return;
      }

      let claims: JwtClaims | null;
      try {
        claims = verifyAccessToken(match[1]!);
      } catch {
        claims = null;
      }
      if (!claims) {
        unauthorized(res, 'The access token is invalid or expired.');
        return;
      }

      const identity = await db
        .selectFrom('auth_identities')
        .select(['subject', 'role', 'customer_id as customerId', 'seller_id as sellerId'])
        .where('subject', '=', claims.sub)
        .where('is_active', '=', true)
        .executeTakeFirst();

      if (!identity) {
        unauthorized(res, 'The authenticated identity is not provisioned or is disabled.');
        return;
      }

      if (identity.role === 'seller') {
        const seller = await db
          .selectFrom('sellers')
          .select(['status'])
          .where('id', '=', identity.sellerId!)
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

      setPrincipal(res, {
        subject: identity.subject,
        role: identity.role,
        customerId: identity.customerId,
        sellerId: identity.sellerId,
        authMethod: 'jwt',
      });
      next();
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

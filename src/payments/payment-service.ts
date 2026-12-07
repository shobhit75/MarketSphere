import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import {
  DomainError,
  IdempotencyConflictError,
  InvalidRequestError,
  ReservationExpiredError,
  commitOrderReservations,
} from '../inventory/reservations.js';

const MAX_BIGINT = 9_223_372_036_854_775_807n;

export type SandboxPaymentOutcome = 'succeeded' | 'failed';

export class PaymentNotFoundError extends DomainError {
  constructor() {
    super('Payment was not found.', 'PAYMENT_NOT_FOUND');
  }
}

export class PaymentOrderNotFoundError extends DomainError {
  constructor() {
    super('Order was not found.', 'ORDER_NOT_FOUND');
  }
}

export class PaymentStateConflictError extends DomainError {
  constructor(message = 'Payment or order is no longer in a payable state.') {
    super(message, 'PAYMENT_STATE_CONFLICT');
  }
}

export class PaymentSignatureError extends DomainError {
  constructor() {
    super('Payment webhook signature is invalid.', 'INVALID_WEBHOOK_SIGNATURE');
  }
}

export class PaymentWebhookConfigurationError extends DomainError {
  constructor() {
    super('Payment webhook secret is not configured.', 'PAYMENT_WEBHOOK_NOT_CONFIGURED');
  }
}

export interface PaymentIntentResult {
  paymentId: string;
  orderId: string;
  providerRef: string;
  amountMinor: string;
  currency: string;
  status: 'pending' | 'succeeded' | 'failed';
  mode: 'sandbox';
  replayed: boolean;
}

export interface SandboxWebhookEvent {
  eventId: string;
  paymentId: string;
  providerRef: string;
  amountMinor: string;
  currency: string;
  status: SandboxPaymentOutcome;
}

export interface PaymentEventResult {
  duplicate: boolean;
  alreadyProcessed: boolean;
  paymentId: string;
  orderId: string;
  paymentStatus: SandboxPaymentOutcome;
  orderStatus: string;
  committedReservations: number;
  committedQuantity: number;
}

type DbExecutor = Kysely<Database> | Transaction<Database>;

function validateBigId(value: string, label: string): string {
  if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > MAX_BIGINT) {
    throw new InvalidRequestError(label + ' must be a positive database ID');
  }
  return value;
}

function validateIdempotencyKey(value: string): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 200) {
    throw new InvalidRequestError('Idempotency-Key must be a non-empty string of at most 200 characters');
  }
  return value.trim();
}

function toIntent(row: {
  id: string;
  order_id: string;
  provider_ref: string | null;
  amount_minor: string;
  currency: string;
  status: 'pending' | 'succeeded' | 'failed';
}, replayed: boolean): PaymentIntentResult {
  if (!row.provider_ref) throw new PaymentStateConflictError('Payment intent has no provider reference.');
  return {
    paymentId: row.id,
    orderId: row.order_id,
    providerRef: row.provider_ref,
    amountMinor: row.amount_minor,
    currency: row.currency.trim(),
    status: row.status,
    mode: 'sandbox',
    replayed,
  };
}

async function findPaymentByIdempotencyKey(db: DbExecutor, key: string) {
  return db
    .selectFrom('payments')
    .select(['id', 'order_id', 'return_id', 'provider_ref', 'amount_minor', 'currency', 'status', 'kind'])
    .where('idempotency_key', '=', key)
    .executeTakeFirst();
}

/**
 * Creates a local sandbox charge intent. No external provider is contacted.
 * The order total and currency are read from PostgreSQL, never supplied by the
 * browser. Zero-value orders need a separate free-order transition.
 */
export async function createSandboxPaymentIntent(
  db: Kysely<Database>,
  customerIdInput: string,
  orderIdInput: string,
  idempotencyKeyInput: string,
): Promise<PaymentIntentResult> {
  const customerId = validateBigId(customerIdInput, 'customerId');
  const orderId = validateBigId(orderIdInput, 'orderId');
  const idempotencyKey = validateIdempotencyKey(idempotencyKeyInput);

  return db.transaction().execute(async (trx) => {
    const prior = await findPaymentByIdempotencyKey(trx, idempotencyKey);
    if (prior) {
      if (prior.kind !== 'charge' || prior.order_id !== orderId) {
        throw new IdempotencyConflictError();
      }
      const owner = await trx
        .selectFrom('orders')
        .select('customer_id')
        .where('id', '=', prior.order_id)
        .executeTakeFirst();
      if (!owner || owner.customer_id !== customerId) throw new PaymentOrderNotFoundError();
      return toIntent(prior, true);
    }

    const order = await trx
      .selectFrom('orders')
      .select(['id', 'customer_id', 'status', 'currency', 'total_minor'])
      .where('id', '=', orderId)
      .where('customer_id', '=', customerId)
      .forUpdate()
      .executeTakeFirst();

    if (!order) throw new PaymentOrderNotFoundError();
    if (order.status !== 'pending') throw new PaymentStateConflictError();
    if (BigInt(order.total_minor) <= 0n) {
      throw new PaymentStateConflictError('No positive payment amount is due for this order.');
    }

    const expected = await trx
      .selectFrom('order_items')
      .select(sql<string>`coalesce(sum(quantity), 0)::text`.as('quantity'))
      .where('order_id', '=', orderId)
      .executeTakeFirstOrThrow();

    const active = await trx
      .selectFrom('reservations')
      .select(sql<string>`coalesce(sum(quantity), 0)::text`.as('quantity'))
      .where('order_id', '=', orderId)
      .where('status', '=', 'active')
      .where('expires_at', '>', sql<Date>`now()`)
      .executeTakeFirstOrThrow();

    if (BigInt(active.quantity) === 0n || BigInt(active.quantity) !== BigInt(expected.quantity)) {
      throw new ReservationExpiredError();
    }

    const inserted = await trx
      .insertInto('payments')
      .values({
        order_id: orderId,
        return_id: null,
        kind: 'charge',
        amount_minor: order.total_minor,
        currency: order.currency,
        status: 'pending',
        provider_ref: 'marketsphere_sandbox_' + randomUUID(),
        idempotency_key: idempotencyKey,
      })
      .onConflict((oc) => oc.column('idempotency_key').doNothing())
      .returning(['id', 'order_id', 'provider_ref', 'amount_minor', 'currency', 'status'])
      .executeTakeFirst();

    if (inserted) return toIntent(inserted, false);

    const raced = await findPaymentByIdempotencyKey(trx, idempotencyKey);
    if (raced && raced.kind === 'charge' && raced.order_id === orderId) {
      return toIntent(raced, true);
    }
    throw new IdempotencyConflictError();
  });
}


async function recordSaleCommissionAccruals(trx: Transaction<Database>, orderId: string): Promise<void> {
  const lines = await trx
    .selectFrom('order_items')
    .innerJoin('skus', 'skus.id', 'order_items.sku_id')
    .innerJoin('products', 'products.id', 'skus.product_id')
    .select([
      'order_items.id as orderItemId',
      'order_items.seller_id as sellerId',
      'order_items.line_total_minor as lineTotalMinor',
      'products.category as category',
    ])
    .where('order_items.order_id', '=', orderId)
    .orderBy('order_items.id')
    .execute();

  for (const line of lines) {
    const rule = await trx
      .selectFrom('commission_rules')
      .select('rate_bps')
      .where((eb) => eb.or([
        eb('seller_id', '=', line.sellerId),
        eb('seller_id', 'is', null),
      ]))
      .where((eb) => eb.or([
        eb('category', '=', line.category),
        eb('category', 'is', null),
      ]))
      .where('effective_from', '<=', sql<Date>`current_date`)
      .where((eb) => eb.or([
        eb('effective_to', 'is', null),
        eb('effective_to', '>', sql<Date>`current_date`),
      ]))
      .orderBy(sql<number>`case when seller_id is null then 1 else 0 end`, 'asc')
      .orderBy('seller_id', 'desc')
      .orderBy(sql<number>`case when category is null then 1 else 0 end`, 'asc')
      .orderBy('category', 'desc')
      .orderBy('effective_from', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();

    const rateBps = rule?.rate_bps ?? 0;
    const baseMinor = BigInt(line.lineTotalMinor);
    const amountMinor = (baseMinor * BigInt(rateBps)) / 10_000n;
    await trx.insertInto('commissions').values({
      seller_id: line.sellerId,
      order_item_id: line.orderItemId,
      return_item_id: null,
      kind: 'accrual',
      base_minor: baseMinor.toString(),
      rate_bps: rateBps,
      amount_minor: amountMinor.toString(),
    }).execute();
  }
}

async function recordReturnCommissionReversals(
  trx: Transaction<Database>,
  returnId: string,
): Promise<void> {
  const items = await trx
    .selectFrom('return_items')
    .innerJoin('order_items', 'order_items.id', 'return_items.order_item_id')
    .select([
      'return_items.id as returnItemId',
      'return_items.quantity as quantity',
      'order_items.id as orderItemId',
      'order_items.seller_id as sellerId',
      'order_items.unit_price_minor as unitPriceMinor',
    ])
    .where('return_items.return_id', '=', returnId)
    .orderBy('return_items.id')
    .execute();

  for (const item of items) {
    const accrual = await trx
      .selectFrom('commissions')
      .select(['rate_bps'])
      .where('order_item_id', '=', item.orderItemId)
      .where('kind', '=', 'accrual')
      .executeTakeFirst();
    if (!accrual) {
      throw new PaymentStateConflictError('The original sale has no commission accrual; refund cannot be finalized.');
    }

    const baseMinor = BigInt(item.unitPriceMinor) * BigInt(item.quantity);
    const amountMinor = (baseMinor * BigInt(accrual.rate_bps)) / 10_000n;
    await trx.insertInto('commissions').values({
      seller_id: item.sellerId,
      order_item_id: item.orderItemId,
      return_item_id: item.returnItemId,
      kind: 'reversal',
      base_minor: baseMinor.toString(),
      rate_bps: accrual.rate_bps,
      amount_minor: amountMinor.toString(),
    }).execute();
  }
}


export async function createSandboxRefundIntent(
  db: Kysely<Database>,
  customerIdInput: string,
  returnIdInput: string,
  idempotencyKeyInput: string,
): Promise<PaymentIntentResult> {
  const customerId = validateBigId(customerIdInput, 'customerId');
  const returnId = validateBigId(returnIdInput, 'returnId');
  const idempotencyKey = validateIdempotencyKey(idempotencyKeyInput);

  return db.transaction().execute(async (trx) => {
    const prior = await findPaymentByIdempotencyKey(trx, idempotencyKey);
    if (prior) {
      if (prior.kind !== 'refund' || prior.return_id !== returnId) throw new IdempotencyConflictError();
      const owner = await trx.selectFrom('orders').select('customer_id')
        .where('id', '=', prior.order_id).executeTakeFirst();
      if (!owner || owner.customer_id !== customerId) throw new PaymentOrderNotFoundError();
      return toIntent(prior, true);
    }

    const returned = await trx
      .selectFrom('returns')
      .innerJoin('orders', 'orders.id', 'returns.order_id')
      .select(['returns.id as returnId', 'returns.order_id as orderId', 'returns.status as returnStatus',
        'orders.customer_id as customerId', 'orders.currency as currency'])
      .where('returns.id', '=', returnId)
      .where('orders.customer_id', '=', customerId)
      .forUpdate()
      .executeTakeFirst();
    if (!returned) throw new PaymentOrderNotFoundError();
    if (returned.returnStatus !== 'received') {
      throw new PaymentStateConflictError('Only a physically received return can be refunded.');
    }
    const existingRefund = await trx.selectFrom('payments').select('id')
      .where('return_id', '=', returnId).where('kind', '=', 'refund').executeTakeFirst();
    if (existingRefund) throw new IdempotencyConflictError();

    const amount = await trx
      .selectFrom('return_items')
      .innerJoin('order_items', 'order_items.id', 'return_items.order_item_id')
      .select(sql<string>`coalesce(sum(return_items.quantity::bigint * order_items.unit_price_minor::bigint), 0)::text`.as('amountMinor'))
      .where('return_items.return_id', '=', returnId)
      .executeTakeFirstOrThrow();
    if (BigInt(amount.amountMinor) <= 0n) throw new PaymentStateConflictError('Refund amount must be positive.');

    const inserted = await trx.insertInto('payments').values({
      order_id: returned.orderId,
      return_id: returnId,
      kind: 'refund',
      amount_minor: amount.amountMinor,
      currency: returned.currency,
      status: 'pending',
      provider_ref: 'marketsphere_sandbox_refund_' + randomUUID(),
      idempotency_key: idempotencyKey,
    }).onConflict((oc) => oc.column('idempotency_key').doNothing())
      .returning(['id', 'order_id', 'provider_ref', 'amount_minor', 'currency', 'status'])
      .executeTakeFirst();

    if (inserted) return toIntent(inserted, false);
    const raced = await findPaymentByIdempotencyKey(trx, idempotencyKey);
    if (raced && raced.kind === 'refund' && raced.return_id === returnId) return toIntent(raced, true);
    throw new IdempotencyConflictError();
  });
}

function parseWebhookEvent(value: unknown): SandboxWebhookEvent {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidRequestError('Payment webhook body must be a JSON object');
  }
  const body = value as Record<string, unknown>;

  const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
  const paymentId = typeof body.paymentId === 'string' ? body.paymentId : '';
  const providerRef = typeof body.providerRef === 'string' ? body.providerRef.trim() : '';
  const amountMinor = typeof body.amountMinor === 'string' ? body.amountMinor : '';
  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
  const status = body.status;

  if (!eventId || eventId.length > 200) throw new InvalidRequestError('eventId must contain 1 to 200 characters');
  validateBigId(paymentId, 'paymentId');
  if (!providerRef || providerRef.length > 200) throw new InvalidRequestError('providerRef must contain 1 to 200 characters');
  if (!/^(0|[1-9]\d{0,17})$/.test(amountMinor)) throw new InvalidRequestError('amountMinor must be a non-negative integer string');
  if (!/^[A-Z]{3}$/.test(currency)) throw new InvalidRequestError('currency must be a three-letter currency code');
  if (status !== 'succeeded' && status !== 'failed') throw new InvalidRequestError('status must be succeeded or failed');

  return { eventId, paymentId, providerRef, amountMinor, currency, status };
}

function verifySignature(rawBody: Buffer, signature: string | undefined, secret: string): void {
  if (!secret || secret.length < 32) throw new PaymentWebhookConfigurationError();
  if (!signature || !/^sha256=[0-9a-f]{64}$/i.test(signature)) throw new PaymentSignatureError();

  const supplied = Buffer.from(signature.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new PaymentSignatureError();
  }
}

export function signSandboxWebhook(rawBody: Buffer, secret: string): string {
  if (!secret || secret.length < 32) throw new PaymentWebhookConfigurationError();
  return 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
}

/**
 * Verifies and handles a provider webhook. Event receipt, payment status,
 * reservation commit and order state are one PostgreSQL transaction. A crash
 * rolls everything back; a repeated provider event is recognized by its ID.
 */
export async function processSandboxPaymentWebhook(
  db: Kysely<Database>,
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): Promise<PaymentEventResult> {
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0 || rawBody.length > 64 * 1024) {
    throw new InvalidRequestError('Payment webhook body must contain 1 to 65536 bytes');
  }
  verifySignature(rawBody, signature, secret);

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new InvalidRequestError('Payment webhook body must contain valid JSON');
  }
  const event = parseWebhookEvent(parsed);
  const payloadHash = createHash('sha256').update(rawBody).digest('hex');

  return db.transaction().execute(async (trx) => {
    // Check and lock the payment before inserting the event row so an unknown
    // payment ID maps to a domain 404, not a leaked FK error.
    const knownPayment = await trx
      .selectFrom('payments')
      .select('id')
      .where('id', '=', event.paymentId)
      .forUpdate()
      .executeTakeFirst();
    if (!knownPayment) throw new PaymentNotFoundError();

    const insertedEvent = await trx
      .insertInto('payment_webhook_events')
      .values({
        provider: 'marketsphere-sandbox',
        event_id: event.eventId,
        payload_sha256: payloadHash,
        payment_id: event.paymentId,
      })
      .onConflict((oc) => oc.columns(['provider', 'event_id']).doNothing())
      .returning('id')
      .executeTakeFirst();

    if (!insertedEvent) {
      const previous = await trx
        .selectFrom('payment_webhook_events')
        .select('payload_sha256')
        .where('provider', '=', 'marketsphere-sandbox')
        .where('event_id', '=', event.eventId)
        .executeTakeFirst();

      if (previous?.payload_sha256.trim() === payloadHash) {
        const payment = await trx
          .selectFrom('payments')
          .innerJoin('orders', 'orders.id', 'payments.order_id')
          .select([
            'payments.id as paymentId',
            'payments.order_id as orderId',
            'payments.status as paymentStatus',
            'orders.status as orderStatus',
          ])
          .where('payments.id', '=', event.paymentId)
          .executeTakeFirst();

        if (!payment) throw new PaymentNotFoundError();
        return {
          duplicate: true,
          alreadyProcessed: true,
          paymentId: payment.paymentId,
          orderId: payment.orderId,
          paymentStatus: payment.paymentStatus as SandboxPaymentOutcome,
          orderStatus: payment.orderStatus,
          committedReservations: 0,
          committedQuantity: 0,
        };
      }
      throw new IdempotencyConflictError();
    }

    const payment = await trx
      .selectFrom('payments')
      .select(['id', 'order_id', 'return_id', 'kind', 'amount_minor', 'currency', 'status', 'provider_ref'])
      .where('id', '=', event.paymentId)
      .forUpdate()
      .executeTakeFirst();

    if (!payment) throw new PaymentNotFoundError();
    if (payment.provider_ref !== event.providerRef) {
      throw new PaymentStateConflictError('Payment reference does not match the sandbox payment attempt.');
    }
    if (payment.amount_minor !== event.amountMinor || payment.currency.trim() !== event.currency) {
      throw new PaymentStateConflictError('Payment amount or currency does not match the stored order amount.');
    }

    const order = await trx
      .selectFrom('orders')
      .select(['id', 'customer_id', 'status'])
      .where('id', '=', payment.order_id)
      .forUpdate()
      .executeTakeFirst();

    if (!order) throw new PaymentOrderNotFoundError();

    if (payment.status !== 'pending') {
      if (payment.status === event.status) {
        return {
          duplicate: false,
          alreadyProcessed: true,
          paymentId: payment.id,
          orderId: order.id,
          paymentStatus: payment.status,
          orderStatus: order.status,
          committedReservations: 0,
          committedQuantity: 0,
        };
      }
      throw new PaymentStateConflictError('A terminal payment result cannot be changed by a later webhook.');
    }

    if (payment.kind === 'refund') {
      if (!payment.return_id) throw new PaymentStateConflictError('Refund payment is not linked to a return.');
      const returned = await trx.selectFrom('returns').select(['id', 'status'])
        .where('id', '=', payment.return_id).forUpdate().executeTakeFirst();
      if (!returned) throw new PaymentStateConflictError('Refund return record was not found.');
      if (returned.status !== 'received') {
        throw new PaymentStateConflictError('Only received returns can complete a refund.');
      }

      if (event.status === 'failed') {
        await trx.updateTable('payments').set({ status: 'failed' })
          .where('id', '=', payment.id).where('status', '=', 'pending').execute();
        return {
          duplicate: false, alreadyProcessed: false, paymentId: payment.id, orderId: order.id,
          paymentStatus: 'failed', orderStatus: order.status, committedReservations: 0, committedQuantity: 0,
        };
      }

      await recordReturnCommissionReversals(trx, payment.return_id);
      await trx.updateTable('payments').set({ status: 'succeeded' })
        .where('id', '=', payment.id).where('status', '=', 'pending').execute();
      await trx.updateTable('returns').set({ status: 'refunded' })
        .where('id', '=', payment.return_id).where('status', '=', 'received').execute();
      return {
        duplicate: false, alreadyProcessed: false, paymentId: payment.id, orderId: order.id,
        paymentStatus: 'succeeded', orderStatus: order.status, committedReservations: 0, committedQuantity: 0,
      };
    }

    if (order.status !== 'pending') throw new PaymentStateConflictError();

    if (event.status === 'failed') {
      await trx
        .updateTable('payments')
        .set({ status: 'failed' })
        .where('id', '=', payment.id)
        .where('status', '=', 'pending')
        .execute();

      return {
        duplicate: false,
        alreadyProcessed: false,
        paymentId: payment.id,
        orderId: order.id,
        paymentStatus: 'failed',
        orderStatus: 'pending',
        committedReservations: 0,
        committedQuantity: 0,
      };
    }

    const committed = await commitOrderReservations(trx, order.id);
    await recordSaleCommissionAccruals(trx, order.id);

    await trx
      .updateTable('payments')
      .set({ status: 'succeeded' })
      .where('id', '=', payment.id)
      .where('status', '=', 'pending')
      .execute();

    await trx
      .updateTable('orders')
      .set({ status: 'paid' })
      .where('id', '=', order.id)
      .where('status', '=', 'pending')
      .execute();

    return {
      duplicate: false,
      alreadyProcessed: false,
      paymentId: payment.id,
      orderId: order.id,
      paymentStatus: 'succeeded',
      orderStatus: 'paid',
      committedReservations: committed.committedReservations,
      committedQuantity: committed.committedQuantity,
    };
  });
}

/**
 * Local-only helper for the UI. It constructs a signed sandbox event and sends
 * it through the same verifier and transaction as an inbound webhook.
 */
export async function simulateSandboxPayment(
  db: Kysely<Database>,
  customerIdInput: string,
  paymentIdInput: string,
  status: SandboxPaymentOutcome,
  secret: string,
): Promise<PaymentEventResult> {
  const customerId = validateBigId(customerIdInput, 'customerId');
  const paymentId = validateBigId(paymentIdInput, 'paymentId');

  const payment = await db
    .selectFrom('payments')
    .innerJoin('orders', 'orders.id', 'payments.order_id')
    .select([
      'payments.id as paymentId',
      'payments.order_id as orderId',
      'payments.provider_ref as providerRef',
      'payments.amount_minor as amountMinor',
      'payments.currency as currency',
      'orders.customer_id as customerId',
    ])
    .where('payments.id', '=', paymentId)
    .executeTakeFirst();

  if (!payment || payment.customerId !== customerId) throw new PaymentNotFoundError();
  if (!payment.providerRef) throw new PaymentStateConflictError();

  const event: SandboxWebhookEvent = {
    eventId: 'sandbox-payment-' + paymentId + '-' + status,
    paymentId,
    providerRef: payment.providerRef,
    amountMinor: payment.amountMinor,
    currency: payment.currency.trim(),
    status,
  };
  const rawBody = Buffer.from(JSON.stringify(event), 'utf8');
  return processSandboxPaymentWebhook(db, rawBody, signSandboxWebhook(rawBody, secret), secret);
}

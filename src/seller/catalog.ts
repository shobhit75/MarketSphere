import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { DomainError, IdempotencyConflictError, InvalidRequestError } from '../inventory/reservations.js';

type DbExecutor = Kysely<Database> | Transaction<Database>;

export class SellerResourceNotFoundError extends DomainError {
  constructor() {
    super('Seller resource was not found.', 'SELLER_RESOURCE_NOT_FOUND');
  }
}

export class WarehouseNotFoundError extends DomainError {
  constructor() {
    super('Warehouse was not found.', 'WAREHOUSE_NOT_FOUND');
  }
}

export class SkuCodeConflictError extends DomainError {
  constructor() {
    super('SKU code is already in use.', 'SKU_CODE_TAKEN');
  }
}

export interface SellerProductInput {
  name: string;
  description: string | null;
  category: string;
  skuCode: string;
  attributes: Record<string, string | number | boolean>;
  priceMinor: string;
  currency: string;
}

export interface SellerSkuInput {
  skuCode: string;
  attributes: Record<string, string | number | boolean>;
  priceMinor: string;
  currency: string;
}

function asObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidRequestError('Request body must be a JSON object');
  }
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== 'string') throw new InvalidRequestError(label + ' must be a string');
  const result = value.trim();
  if (!result || result.length > maxLength) {
    throw new InvalidRequestError(label + ' must contain 1 to ' + maxLength + ' characters');
  }
  return result;
}

function parseSkuCode(value: unknown): string {
  const code = requiredText(value, 'skuCode', 64).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,63}$/.test(code)) {
    throw new InvalidRequestError('skuCode must be 2 to 64 letters, numbers, dots, underscores or hyphens');
  }
  return code;
}

function parseAttributes(value: unknown): Record<string, string | number | boolean> {
  if (value === undefined) return {};
  const input = asObject(value);
  const entries = Object.entries(input);
  if (entries.length > 20) throw new InvalidRequestError('attributes may contain at most 20 entries');

  const output: Record<string, string | number | boolean> = {};
  for (const [key, item] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,29}$/.test(key)) {
      throw new InvalidRequestError('Attribute names must be simple identifiers of at most 30 characters');
    }
    if (typeof item === 'string') {
      if (item.length > 100) throw new InvalidRequestError('Attribute text values may contain at most 100 characters');
      output[key] = item;
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      output[key] = item;
    } else if (typeof item === 'boolean') {
      output[key] = item;
    } else {
      throw new InvalidRequestError('Attribute values must be strings, finite numbers or booleans');
    }
  }
  return output;
}

function parseMoney(value: unknown): string {
  if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isSafeInteger(value))) {
    throw new InvalidRequestError('priceMinor must be a safe integer or an integer string in the smallest currency unit');
  }
  const amount = String(value);
  if (!/^(0|[1-9]\d{0,17})$/.test(amount)) {
    throw new InvalidRequestError('priceMinor must be a non-negative integer with at most 18 digits');
  }
  return amount;
}

function parseCurrency(value: unknown): string {
  const currency = requiredText(value, 'currency', 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new InvalidRequestError('currency must be a three-letter ISO currency code');
  return currency;
}

function parseSkuInput(input: unknown): SellerSkuInput {
  const body = asObject(input);
  return {
    skuCode: parseSkuCode(body.skuCode),
    attributes: parseAttributes(body.attributes),
    priceMinor: parseMoney(body.priceMinor),
    currency: parseCurrency(body.currency),
  };
}

function parseProductInput(input: unknown): SellerProductInput {
  const body = asObject(input);
  let description: string | null = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.length > 2000) {
      throw new InvalidRequestError('description must be text with at most 2000 characters');
    }
    description = body.description.trim() || null;
  }
  return {
    name: requiredText(body.name, 'name', 120),
    description,
    category: requiredText(body.category, 'category', 80),
    ...parseSkuInput(body),
  };
}

function parseProductPatch(input: unknown): {
  name?: string;
  description?: string | null;
  category?: string;
} {
  const body = asObject(input);
  const patch: { name?: string; description?: string | null; category?: string } = {};
  if (body.name !== undefined) patch.name = requiredText(body.name, 'name', 120);
  if (body.category !== undefined) patch.category = requiredText(body.category, 'category', 80);
  if (body.description !== undefined) {
    if (body.description !== null && (typeof body.description !== 'string' || body.description.length > 2000)) {
      throw new InvalidRequestError('description must be text with at most 2000 characters');
    }
    patch.description = typeof body.description === 'string' ? (body.description.trim() || null) : null;
  }
  if (Object.keys(patch).length === 0) throw new InvalidRequestError('At least one editable product field is required');
  return patch;
}

function parsePositiveId(value: string | number, label: string): string {
  const id = String(value);
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9_223_372_036_854_775_807n) {
    throw new InvalidRequestError(label + ' must be a positive database ID');
  }
  return id;
}

function parseReceipt(input: unknown): { warehouseId: string; quantity: number } {
  const body = asObject(input);
  const warehouseId = parsePositiveId(String(body.warehouseId ?? ''), 'warehouseId');
  if (!Number.isSafeInteger(body.quantity) || Number(body.quantity) < 1 || Number(body.quantity) > 100_000) {
    throw new InvalidRequestError('quantity must be a whole number between 1 and 100000');
  }
  return { warehouseId, quantity: Number(body.quantity) };
}

async function productRows(db: DbExecutor, sellerId: string, productId?: string) {
  let query = db
    .selectFrom('products')
    .innerJoin('skus', (join) =>
      join.onRef('skus.product_id', '=', 'products.id').onRef('skus.seller_id', '=', 'products.seller_id'),
    )
    .leftJoin('inventory', 'inventory.sku_id', 'skus.id')
    .select([
      'products.id as productId',
      'products.seller_id as sellerId',
      'products.name as name',
      'products.description as description',
      'products.category as category',
      'products.status as status',
      'products.created_at as createdAt',
      'skus.id as skuId',
      'skus.sku_code as skuCode',
      'skus.attributes as attributes',
      'skus.price_minor as priceMinor',
      'skus.currency as currency',
      sql<number>`coalesce(sum(inventory.on_hand), 0)::integer`.as('onHand'),
      sql<number>`coalesce(sum(inventory.reserved), 0)::integer`.as('reserved'),
      sql<number>`coalesce(sum(inventory.on_hand - inventory.reserved), 0)::integer`.as('available'),
    ])
    .where('products.seller_id', '=', sellerId)
    .groupBy([
      'products.id',
      'products.seller_id',
      'products.name',
      'products.description',
      'products.category',
      'products.status',
      'products.created_at',
      'skus.id',
      'skus.sku_code',
      'skus.attributes',
      'skus.price_minor',
      'skus.currency',
    ])
    .orderBy('products.id')
    .orderBy('skus.id');

  if (productId) query = query.where('products.id', '=', productId);
  return query.execute();
}

function groupProductRows(rows: Awaited<ReturnType<typeof productRows>>) {
  const grouped = new Map<string, {
    id: string;
    sellerId: string;
    name: string;
    description: string | null;
    category: string;
    status: string;
    createdAt: Date;
    skus: Array<{
      id: string;
      skuCode: string;
      attributes: Record<string, unknown>;
      priceMinor: string;
      currency: string;
      onHand: number;
      reserved: number;
      available: number;
    }>;
  }>();

  for (const row of rows) {
    let product = grouped.get(row.productId);
    if (!product) {
      product = {
        id: row.productId,
        sellerId: row.sellerId,
        name: row.name,
        description: row.description,
        category: row.category,
        status: row.status,
        createdAt: row.createdAt,
        skus: [],
      };
      grouped.set(row.productId, product);
    }
    product.skus.push({
      id: row.skuId,
      skuCode: row.skuCode,
      attributes: row.attributes,
      priceMinor: row.priceMinor,
      currency: row.currency.trim(),
      onHand: row.onHand,
      reserved: row.reserved,
      available: row.available,
    });
  }
  return [...grouped.values()];
}

export async function listSellerProducts(db: Kysely<Database>, sellerId: string) {
  return groupProductRows(await productRows(db, sellerId));
}

export async function getSellerProduct(db: DbExecutor, sellerId: string, productId: string) {
  const rows = await productRows(db, sellerId, productId);
  return groupProductRows(rows)[0] ?? null;
}

async function insertSku(
  trx: DbExecutor,
  sellerId: string,
  productId: string,
  input: SellerSkuInput,
) {
  return trx
    .insertInto('skus')
    .values({
      product_id: productId,
      seller_id: sellerId,
      sku_code: input.skuCode,
      attributes: input.attributes,
      price_minor: input.priceMinor,
      currency: input.currency,
      status: 'active',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
}

function mapSkuUniqueError(error: unknown): never {
  const pgError = error as { code?: string; constraint?: string };
  if (pgError.code === '23505' && pgError.constraint === 'skus_sku_code_key') {
    throw new SkuCodeConflictError();
  }
  throw error;
}

export async function createSellerProduct(db: Kysely<Database>, sellerId: string, input: unknown) {
  const parsed = parseProductInput(input);
  let productId: string;
  try {
    productId = await db.transaction().execute(async (trx) => {
      const product = await trx
        .insertInto('products')
        .values({
          seller_id: sellerId,
          name: parsed.name,
          description: parsed.description,
          category: parsed.category,
          status: 'active',
        })
        .returning('id')
        .executeTakeFirstOrThrow();

      await insertSku(trx, sellerId, product.id, parsed);
      return product.id;
    });
  } catch (error) {
    mapSkuUniqueError(error);
  }

  return getSellerProduct(db, sellerId, productId!);
}

export async function updateSellerProduct(
  db: Kysely<Database>,
  sellerId: string,
  productId: string,
  input: unknown,
) {
  const patch = parseProductPatch(input);
  const updated = await db
    .updateTable('products')
    .set(patch)
    .where('id', '=', productId)
    .where('seller_id', '=', sellerId)
    .returning('id')
    .executeTakeFirst();

  if (!updated) throw new SellerResourceNotFoundError();
  return getSellerProduct(db, sellerId, updated.id);
}

export async function addSellerSku(
  db: Kysely<Database>,
  sellerId: string,
  productId: string,
  input: unknown,
) {
  const parsed = parseSkuInput(input);
  const product = await db
    .selectFrom('products')
    .select('id')
    .where('id', '=', productId)
    .where('seller_id', '=', sellerId)
    .executeTakeFirst();
  if (!product) throw new SellerResourceNotFoundError();

  try {
    await db.transaction().execute((trx) => insertSku(trx, sellerId, productId, parsed));
  } catch (error) {
    mapSkuUniqueError(error);
  }

  return getSellerProduct(db, sellerId, productId);
}

async function findReceiptReplay(
  db: DbExecutor,
  input: { skuId: string; warehouseId: string; quantity: number; idempotencyKey: string },
) {
  const prior = await db
    .selectFrom('stock_movements')
    .select(['kind', 'sku_id', 'warehouse_id', 'delta_on_hand', 'delta_reserved'])
    .where('idempotency_key', '=', input.idempotencyKey)
    .executeTakeFirst();
  if (!prior) return false;

  const sameRequest =
    prior.kind === 'receipt' &&
    prior.sku_id === input.skuId &&
    prior.warehouse_id === input.warehouseId &&
    prior.delta_on_hand === input.quantity &&
    prior.delta_reserved === 0;
  if (!sameRequest) throw new IdempotencyConflictError();
  return true;
}

export async function receiveSellerStock(
  db: Kysely<Database>,
  sellerId: string,
  skuIdInput: string,
  input: unknown,
  idempotencyKeyInput: string | undefined,
): Promise<{ skuId: string; warehouseId: string; quantity: number; replayed: boolean }> {
  const skuId = parsePositiveId(skuIdInput, 'skuId');
  const parsed = parseReceipt(input);
  const idempotencyKey = idempotencyKeyInput?.trim();
  if (!idempotencyKey || idempotencyKey.length > 200) {
    throw new InvalidRequestError('Idempotency-Key must be a non-empty string of at most 200 characters');
  }

  const receiptInput = { skuId, warehouseId: parsed.warehouseId, quantity: parsed.quantity, idempotencyKey };
  const applyReceipt = async (trx: Transaction<Database>) => {
    const ownedSku = await trx
      .selectFrom('skus')
      .select('id')
      .where('id', '=', skuId)
      .where('seller_id', '=', sellerId)
      .executeTakeFirst();
    if (!ownedSku) throw new SellerResourceNotFoundError();

    const warehouse = await trx
      .selectFrom('warehouses')
      .select('id')
      .where('id', '=', parsed.warehouseId)
      .executeTakeFirst();
    if (!warehouse) throw new WarehouseNotFoundError();

    if (await findReceiptReplay(trx, receiptInput)) {
      return { skuId, warehouseId: parsed.warehouseId, quantity: parsed.quantity, replayed: true };
    }

    await trx
      .insertInto('inventory')
      .values({ sku_id: skuId, warehouse_id: parsed.warehouseId, on_hand: 0, reserved: 0 })
      .onConflict((oc) => oc.columns(['sku_id', 'warehouse_id']).doNothing())
      .execute();

    await trx
      .updateTable('inventory')
      .set({ on_hand: sql<number>`on_hand + ${parsed.quantity}`, updated_at: sql<Date>`now()` })
      .where('sku_id', '=', skuId)
      .where('warehouse_id', '=', parsed.warehouseId)
      .execute();

    await trx
      .insertInto('stock_movements')
      .values({
        sku_id: skuId,
        warehouse_id: parsed.warehouseId,
        kind: 'receipt',
        delta_on_hand: parsed.quantity,
        delta_reserved: 0,
        note: 'seller stock receipt',
        idempotency_key: idempotencyKey,
      })
      .execute();

    return { skuId, warehouseId: parsed.warehouseId, quantity: parsed.quantity, replayed: false };
  };

  try {
    return await db.transaction().execute(applyReceipt);
  } catch (error) {
    const pgError = error as { code?: string; constraint?: string };
    if (pgError.code === '23505' && pgError.constraint === 'stock_movements_idempotency_key_uq') {
      const replayed = await findReceiptReplay(db, receiptInput);
      if (replayed) {
        return { skuId, warehouseId: parsed.warehouseId, quantity: parsed.quantity, replayed: true };
      }
    }
    throw error;
  }
}

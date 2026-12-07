import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { InvalidRequestError } from '../inventory/reservations.js';

type DbExecutor = Kysely<Database> | Transaction<Database>;

export interface CartView {
  id: string;
  status: 'active';
  items: Array<{
    skuId: string;
    skuCode: string;
    productId: string;
    productName: string;
    sellerId: string;
    quantity: number;
    unitPriceMinor: string;
    currency: string;
    availableQuantity: number;
  }>;
}

async function getOrCreateActiveCart(db: DbExecutor, customerId: string): Promise<string> {
  const result = await sql<{ id: string }>`
    INSERT INTO carts (customer_id, status)
    VALUES (${customerId}, 'active')
    ON CONFLICT (customer_id) WHERE status = 'active'
    DO UPDATE SET updated_at = now()
    RETURNING id
  `.execute(db);

  return result.rows[0]!.id;
}

export async function getActiveCart(
  db: DbExecutor,
  customerId: string,
): Promise<CartView | null> {
  const cart = await db
    .selectFrom('carts')
    .select(['id', 'status'])
    .where('customer_id', '=', customerId)
    .where('status', '=', 'active')
    .executeTakeFirst();

  if (!cart) return null;

  const items = await db
    .selectFrom('cart_items')
    .innerJoin('skus', 'skus.id', 'cart_items.sku_id')
    .innerJoin('products', 'products.id', 'skus.product_id')
    .leftJoin('inventory', 'inventory.sku_id', 'skus.id')
    .select([
      'skus.id as skuId',
      'skus.sku_code as skuCode',
      'products.id as productId',
      'products.name as productName',
      'skus.seller_id as sellerId',
      'cart_items.quantity as quantity',
      'skus.price_minor as unitPriceMinor',
      'skus.currency as currency',
      sql<number>`coalesce(sum(inventory.on_hand - inventory.reserved), 0)::integer`.as('availableQuantity'),
    ])
    .where('cart_items.cart_id', '=', cart.id)
    .groupBy([
      'skus.id',
      'skus.sku_code',
      'products.id',
      'products.name',
      'skus.seller_id',
      'cart_items.quantity',
      'skus.price_minor',
      'skus.currency',
    ])
    .orderBy('skus.id')
    .execute();

  return { id: cart.id, status: 'active', items };
}

export async function putCartItem(
  db: Kysely<Database>,
  customerId: string,
  skuId: string,
  quantity: number,
): Promise<CartView> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
    throw new InvalidRequestError('quantity must be a whole number between 1 and 1000');
  }

  const sku = await db
    .selectFrom('skus')
    .innerJoin('products', 'products.id', 'skus.product_id')
    .innerJoin('sellers', 'sellers.id', 'skus.seller_id')
    .select('skus.id')
    .where('skus.id', '=', skuId)
    .where('skus.status', '=', 'active')
    .where('products.status', '=', 'active')
    .where('sellers.status', '=', 'active')
    .executeTakeFirst();

  if (!sku) {
    throw new InvalidRequestError('SKU is not available for sale');
  }

  return db.transaction().execute(async (trx) => {
    // The upsert takes a row lock on the active cart. Checkout locks the same
    // row before reading its items, preventing cart edits during conversion.
    const cartId = await getOrCreateActiveCart(trx, customerId);

    await trx
      .insertInto('cart_items')
      .values({ cart_id: cartId, sku_id: skuId, quantity })
      .onConflict((oc) =>
        oc.columns(['cart_id', 'sku_id']).doUpdateSet({
          quantity,
          added_at: sql<Date>`now()`,
        }),
      )
      .execute();

    return (await getActiveCart(trx, customerId))!;
  });
}

export async function removeCartItem(
  db: Kysely<Database>,
  customerId: string,
  skuId: string,
): Promise<CartView | null> {
  return db.transaction().execute(async (trx) => {
    const cart = await trx
      .selectFrom('carts')
      .select('id')
      .where('customer_id', '=', customerId)
      .where('status', '=', 'active')
      .forUpdate()
      .executeTakeFirst();

    if (!cart) return null;

    await trx
      .deleteFrom('cart_items')
      .where('cart_id', '=', cart.id)
      .where('sku_id', '=', skuId)
      .execute();

    await trx.updateTable('carts').set({ updated_at: sql<Date>`now()` }).where('id', '=', cart.id).execute();
    return getActiveCart(trx, customerId);
  });
}

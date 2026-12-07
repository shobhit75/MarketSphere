import pg from 'pg';
import { databaseUrl } from './env';

export function newPool(): pg.Pool {
  return new pg.Pool({ connectionString: databaseUrl(), max: 30 });
}

export async function resetDatabase(pool: pg.Pool): Promise<void> {
  // TRUNCATE does not fire the append-only row triggers, so tests can start clean.
  await pool.query(`
    TRUNCATE auth_identities, customers, sellers, products, skus, warehouses, inventory, stock_movements,
             orders, order_items, reservations, returns, return_items, payments, payment_webhook_events,
             commission_rules, commissions, carts, cart_items, discounts, discount_redemptions
    RESTART IDENTITY CASCADE`);
}

export interface Fixture {
  sellerId: string;
  productId: string;
  skuId: string;
  warehouseId: string;
  customerId: string;
}

async function insertId(pool: pg.Pool, text: string, params: unknown[] = []): Promise<string> {
  const res = await pool.query<{ id: string }>(`${text} RETURNING id`, params);
  return res.rows[0]!.id;
}

/** One seller, product, SKU, warehouse and customer, with `onHand` units received into stock via the ledger. */
export async function seedBasics(pool: pg.Pool, onHand = 1): Promise<Fixture> {
  const sellerId = await insertId(
    pool,
    `INSERT INTO sellers(legal_name, email, status) VALUES ('Acme Traders', 'acme@example.com', 'active')`,
  );
  const customerId = await insertId(
    pool,
    `INSERT INTO customers(email, full_name) VALUES ('buyer@example.com', 'Test Buyer')`,
  );
  const warehouseId = await insertId(pool, `INSERT INTO warehouses(code, name) VALUES ('WH-1', 'Main warehouse')`);
  const productId = await insertId(
    pool,
    `INSERT INTO products(seller_id, name, category, status) VALUES ($1, 'Widget', 'gadgets', 'active')`,
    [sellerId],
  );
  const skuId = await insertId(
    pool,
    `INSERT INTO skus(product_id, seller_id, sku_code, price_minor, currency) VALUES ($1, $2, 'WIDGET-1', 100000, 'INR')`,
    [productId, sellerId],
  );
  await pool.query(`INSERT INTO inventory(sku_id, warehouse_id, on_hand) VALUES ($1, $2, $3)`, [
    skuId,
    warehouseId,
    onHand,
  ]);
  await pool.query(
    `INSERT INTO stock_movements(sku_id, warehouse_id, kind, delta_on_hand, idempotency_key)
     VALUES ($1, $2, 'receipt', $3, $4)`,
    [skuId, warehouseId, onHand, `seed-receipt-${skuId}`],
  );
  return { sellerId, productId, skuId, warehouseId, customerId };
}

export async function makeCustomer(pool: pg.Pool, email: string): Promise<string> {
  return insertId(pool, `INSERT INTO customers(email, full_name) VALUES ($1, 'Another Buyer')`, [email]);
}

let orderCounter = 0;
export async function makeOrder(pool: pg.Pool, customerId: string): Promise<string> {
  orderCounter += 1;
  return insertId(
    pool,
    `INSERT INTO orders(customer_id, currency, total_minor, idempotency_key) VALUES ($1, 'INR', 0, $2)`,
    [customerId, `test-order-${Date.now()}-${orderCounter}`],
  );
}

export async function makeOrderItem(
  pool: pg.Pool,
  f: Fixture,
  orderId: string,
  quantity = 1,
  unitPriceMinor = 100000,
): Promise<string> {
  return insertId(
    pool,
    `INSERT INTO order_items(order_id, sku_id, seller_id, warehouse_id, quantity, unit_price_minor)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [orderId, f.skuId, f.sellerId, f.warehouseId, quantity, unitPriceMinor],
  );
}

export interface PgError {
  code?: string;
  constraint?: string;
  message: string;
}

/** Await a statement that must be rejected by the database and return the error. */
export async function rejects(promise: Promise<unknown>): Promise<PgError> {
  try {
    await promise;
  } catch (err) {
    return err as PgError;
  }
  throw new Error('expected the statement to be rejected, but it succeeded');
}

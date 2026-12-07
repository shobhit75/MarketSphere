import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  makeCustomer,
  makeOrder,
  makeOrderItem,
  newPool,
  rejects,
  resetDatabase,
  seedBasics,
  type Fixture,
} from '../helpers';

const pool = newPool();
let f: Fixture;

beforeEach(async () => {
  await resetDatabase(pool);
  f = await seedBasics(pool, 1);
});
afterAll(async () => {
  await pool.end();
});

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const FK_VIOLATION = '23503';

describe('inventory', () => {
  it('rejects reserving more than is on hand', async () => {
    const err = await rejects(pool.query(`UPDATE inventory SET reserved = 2`));
    expect(err.code).toBe(CHECK_VIOLATION);
  });

  it('rejects negative stock', async () => {
    const err = await rejects(pool.query(`UPDATE inventory SET on_hand = -1`));
    expect(err.code).toBe(CHECK_VIOLATION);
  });
});

describe('seller ownership', () => {
  it('rejects a SKU that names a seller who does not own the product', async () => {
    const other = await pool.query<{ id: string }>(
      `INSERT INTO sellers(legal_name, email) VALUES ('Other', 'other@example.com') RETURNING id`,
    );
    const err = await rejects(
      pool.query(
        `INSERT INTO skus(product_id, seller_id, sku_code, price_minor, currency) VALUES ($1, $2, 'BAD', 1, 'INR')`,
        [f.productId, other.rows[0]!.id],
      ),
    );
    expect(err.code).toBe(FK_VIOLATION);
  });

  it('rejects an order line that names the wrong seller for its SKU', async () => {
    const other = await pool.query<{ id: string }>(
      `INSERT INTO sellers(legal_name, email) VALUES ('Other', 'other@example.com') RETURNING id`,
    );
    const orderId = await makeOrder(pool, f.customerId);
    const err = await rejects(
      pool.query(
        `INSERT INTO order_items(order_id, sku_id, seller_id, warehouse_id, quantity, unit_price_minor)
         VALUES ($1, $2, $3, $4, 1, 100)`,
        [orderId, f.skuId, other.rows[0]!.id, f.warehouseId],
      ),
    );
    expect(err.code).toBe(FK_VIOLATION);
  });
});

describe('orders and payments', () => {
  it('rejects a duplicate order idempotency key', async () => {
    await pool.query(
      `INSERT INTO orders(customer_id, currency, total_minor, idempotency_key) VALUES ($1, 'INR', 0, 'same-key')`,
      [f.customerId],
    );
    const err = await rejects(
      pool.query(
        `INSERT INTO orders(customer_id, currency, total_minor, idempotency_key) VALUES ($1, 'INR', 0, 'same-key')`,
        [f.customerId],
      ),
    );
    expect(err.code).toBe(UNIQUE_VIOLATION);
  });

  it('rejects a refund that is not linked to a return', async () => {
    const orderId = await makeOrder(pool, f.customerId);
    const err = await rejects(
      pool.query(
        `INSERT INTO payments(order_id, kind, amount_minor, currency, idempotency_key)
         VALUES ($1, 'refund', 100, 'INR', 'refund-1')`,
        [orderId],
      ),
    );
    expect(err.code).toBe(CHECK_VIOLATION);
  });

  it('rejects a duplicate payment idempotency key', async () => {
    const orderId = await makeOrder(pool, f.customerId);
    const insert = () =>
      pool.query(
        `INSERT INTO payments(order_id, kind, amount_minor, currency, idempotency_key)
         VALUES ($1, 'charge', 100, 'INR', 'evt-123')`,
        [orderId],
      );
    await insert();
    const err = await rejects(insert());
    expect(err.code).toBe(UNIQUE_VIOLATION);
  });

  it('allows only one refund per return, even with a different idempotency key', async () => {
    const orderId = await makeOrder(pool, f.customerId);
    const ret = await pool.query<{ id: string }>(`INSERT INTO returns(order_id) VALUES ($1) RETURNING id`, [orderId]);
    const refund = (key: string) =>
      pool.query(
        `INSERT INTO payments(order_id, return_id, kind, amount_minor, currency, idempotency_key)
         VALUES ($1, $2, 'refund', 100, 'INR', $3)`,
        [orderId, ret.rows[0]!.id, key],
      );
    await refund('refund-a');
    const err = await rejects(refund('refund-b'));
    expect(err.code).toBe(UNIQUE_VIOLATION);
    expect(err.constraint).toBe('payments_one_refund_per_return_uq');
  });
});

describe('returns', () => {
  async function orderWithLine(quantity: number) {
    const orderId = await makeOrder(pool, f.customerId);
    const itemId = await makeOrderItem(pool, f, orderId, quantity);
    return { orderId, itemId };
  }
  const newReturn = async (orderId: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO returns(order_id) VALUES ($1) RETURNING id`, [orderId])).rows[0]!.id;

  it('rejects returning more than was ordered, cumulatively', async () => {
    const { orderId, itemId } = await orderWithLine(2);
    const r1 = await newReturn(orderId);
    const r2 = await newReturn(orderId);
    await pool.query(`INSERT INTO return_items(return_id, order_item_id, quantity) VALUES ($1, $2, 2)`, [r1, itemId]);
    const err = await rejects(
      pool.query(`INSERT INTO return_items(return_id, order_item_id, quantity) VALUES ($1, $2, 1)`, [r2, itemId]),
    );
    expect(err.code).toBe(CHECK_VIOLATION);
    expect(err.message).toMatch(/exceeds remaining/);
  });

  it('lets only one of two simultaneous partial returns succeed when together they exceed the order', async () => {
    const { orderId, itemId } = await orderWithLine(3);
    const r1 = await newReturn(orderId);
    const r2 = await newReturn(orderId);
    const results = await Promise.allSettled([
      pool.query(`INSERT INTO return_items(return_id, order_item_id, quantity) VALUES ($1, $2, 2)`, [r1, itemId]),
      pool.query(`INSERT INTO return_items(return_id, order_item_id, quantity) VALUES ($1, $2, 2)`, [r2, itemId]),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((failed.reason as { code: string }).code).toBe(CHECK_VIOLATION);
  });
});

describe('commissions', () => {
  it('allows exactly one accrual per order line', async () => {
    const orderId = await makeOrder(pool, f.customerId);
    const itemId = await makeOrderItem(pool, f, orderId, 1);
    const accrue = () =>
      pool.query(
        `INSERT INTO commissions(seller_id, order_item_id, kind, base_minor, rate_bps, amount_minor)
         VALUES ($1, $2, 'accrual', 100000, 1000, 10000)`,
        [f.sellerId, itemId],
      );
    await accrue();
    const err = await rejects(accrue());
    expect(err.code).toBe(UNIQUE_VIOLATION);
  });

  it('rejects a reversal that is not linked to a return line', async () => {
    const orderId = await makeOrder(pool, f.customerId);
    const itemId = await makeOrderItem(pool, f, orderId, 1);
    const err = await rejects(
      pool.query(
        `INSERT INTO commissions(seller_id, order_item_id, kind, base_minor, rate_bps, amount_minor)
         VALUES ($1, $2, 'reversal', 100000, 1000, 10000)`,
        [f.sellerId, itemId],
      ),
    );
    expect(err.code).toBe(CHECK_VIOLATION);
  });
});

describe('stock ledger', () => {
  it('is append-only: updates and deletes are refused', async () => {
    const upd = await rejects(pool.query(`UPDATE stock_movements SET note = 'tamper'`));
    expect(upd.code).toBe('23001');
    expect(upd.message).toMatch(/append-only/);
    const del = await rejects(pool.query(`DELETE FROM stock_movements`));
    expect(del.code).toBe('23001');
  });

  it('rejects a duplicate idempotency key', async () => {
    const insert = () =>
      pool.query(
        `INSERT INTO stock_movements(sku_id, warehouse_id, kind, delta_on_hand, idempotency_key)
         VALUES ($1, $2, 'receipt', 1, 'dup-key')`,
        [f.skuId, f.warehouseId],
      );
    await insert();
    const err = await rejects(insert());
    expect(err.code).toBe(UNIQUE_VIOLATION);
    expect(err.constraint).toBe('stock_movements_idempotency_key_uq');
  });

  it('rejects a movement whose deltas do not match its kind', async () => {
    const err = await rejects(
      pool.query(
        `INSERT INTO stock_movements(sku_id, warehouse_id, kind, delta_reserved, idempotency_key)
         VALUES ($1, $2, 'reserve', -1, 'bad-kind')`,
        [f.skuId, f.warehouseId],
      ),
    );
    expect(err.code).toBe(CHECK_VIOLATION);
  });
});

describe('carts', () => {
  it('allows only one active cart per customer', async () => {
    await pool.query(`INSERT INTO carts(customer_id) VALUES ($1)`, [f.customerId]);
    const err = await rejects(pool.query(`INSERT INTO carts(customer_id) VALUES ($1)`, [f.customerId]));
    expect(err.code).toBe(UNIQUE_VIOLATION);
  });

  it('allows a new active cart once the old one is converted', async () => {
    await pool.query(`INSERT INTO carts(customer_id) VALUES ($1)`, [f.customerId]);
    await pool.query(`UPDATE carts SET status = 'converted'`);
    await pool.query(`INSERT INTO carts(customer_id) VALUES ($1)`, [f.customerId]);
    const count = await pool.query(`SELECT count(*)::int AS n FROM carts`);
    expect(count.rows[0].n).toBe(2);
  });

  it('rejects a non-positive cart quantity', async () => {
    const cart = await pool.query<{ id: string }>(`INSERT INTO carts(customer_id) VALUES ($1) RETURNING id`, [
      f.customerId,
    ]);
    const err = await rejects(
      pool.query(`INSERT INTO cart_items(cart_id, sku_id, quantity) VALUES ($1, $2, 0)`, [cart.rows[0]!.id, f.skuId]),
    );
    expect(err.code).toBe(CHECK_VIOLATION);
  });
});

describe('discounts', () => {
  const redeem = (discountId: string, orderId: string, customerId: string) =>
    pool.query(
      `INSERT INTO discount_redemptions(discount_id, order_id, customer_id, amount_minor) VALUES ($1, $2, $3, 100)`,
      [discountId, orderId, customerId],
    );
  const newDiscount = async (extra: string) =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO discounts(code, percent_bps, ${extra.split('|')[0]}) VALUES ('CODE', 1000, ${extra.split('|')[1]}) RETURNING id`,
      )
    ).rows[0]!.id;

  it('lets only one of two simultaneous customers use a single-use code', async () => {
    const discountId = await newDiscount('max_redemptions|1');
    const c2 = await makeCustomer(pool, 'second@example.com');
    const o1 = await makeOrder(pool, f.customerId);
    const o2 = await makeOrder(pool, c2);
    const results = await Promise.allSettled([redeem(discountId, o1, f.customerId), redeem(discountId, o2, c2)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((failed.reason as { code: string }).code).toBe(CHECK_VIOLATION);
  });

  it('enforces the per-customer limit', async () => {
    const discountId = await newDiscount('per_customer_limit|1');
    const o1 = await makeOrder(pool, f.customerId);
    const o2 = await makeOrder(pool, f.customerId);
    await redeem(discountId, o1, f.customerId);
    const err = await rejects(redeem(discountId, o2, f.customerId));
    expect(err.code).toBe(CHECK_VIOLATION);
    expect(err.message).toMatch(/limit/);
  });

  it('rejects redeeming the same code twice on one order', async () => {
    const discountId = await newDiscount('per_customer_limit|5');
    const o1 = await makeOrder(pool, f.customerId);
    await redeem(discountId, o1, f.customerId);
    const err = await rejects(redeem(discountId, o1, f.customerId));
    expect(err.code).toBe(UNIQUE_VIOLATION);
  });

  it('rejects an expired code', async () => {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO discounts(code, percent_bps, starts_at, ends_at)
       VALUES ('OLD', 1000, now() - interval '2 days', now() - interval '1 day') RETURNING id`,
    );
    const orderId = await makeOrder(pool, f.customerId);
    const err = await rejects(redeem(created.rows[0]!.id, orderId, f.customerId));
    expect(err.code).toBe(CHECK_VIOLATION);
    expect(err.message).toMatch(/validity window/);
  });

  it('rejects a discount that is both a percentage and a fixed amount', async () => {
    const err = await rejects(
      pool.query(`INSERT INTO discounts(code, percent_bps, amount_minor, currency) VALUES ('BOTH', 10, 100, 'INR')`),
    );
    expect(err.code).toBe(CHECK_VIOLATION);
  });

  it('rejects a percentage above 100%', async () => {
    const err = await rejects(pool.query(`INSERT INTO discounts(code, percent_bps) VALUES ('HUGE', 10001)`));
    expect(err.code).toBe(CHECK_VIOLATION);
  });
});

describe('migration schema', () => {
  it('has every expected table', async () => {
    const res = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const names = res.rows.map((r) => r.table_name);
    for (const t of [
      'customers', 'sellers', 'products', 'skus', 'warehouses', 'inventory', 'stock_movements',
      'orders', 'order_items', 'reservations', 'returns', 'return_items', 'payments',
      'commission_rules', 'commissions', 'carts', 'cart_items', 'discounts', 'discount_redemptions',
    ]) {
      expect(names).toContain(t);
    }
  });
});

-- Up Migration
-- Bind a checkout order to the cart it consumed. A cart can produce only one order.
ALTER TABLE orders
    ADD COLUMN checkout_cart_id bigint REFERENCES carts(id);

CREATE UNIQUE INDEX orders_one_checkout_per_cart_uq
    ON orders (checkout_cart_id)
    WHERE checkout_cart_id IS NOT NULL;

-- Down Migration
DROP INDEX orders_one_checkout_per_cart_uq;
ALTER TABLE orders DROP COLUMN checkout_cart_id;

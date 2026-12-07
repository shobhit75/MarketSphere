-- Up Migration
CREATE TABLE orders (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id      bigint NOT NULL REFERENCES customers(id),
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','confirmed','paid','cancelled','fulfilled')),
    currency         char(3) NOT NULL,
    discount_minor   bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
    total_minor      bigint NOT NULL CHECK (total_minor >= 0),
    idempotency_key  text NOT NULL UNIQUE,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at DESC);
CREATE INDEX orders_status_idx ON orders (status) WHERE status IN ('pending','confirmed');

CREATE TABLE order_items (
    id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id          bigint NOT NULL REFERENCES orders(id),
    sku_id            bigint NOT NULL,
    seller_id         bigint NOT NULL,
    warehouse_id      bigint NOT NULL REFERENCES warehouses(id),
    quantity          integer NOT NULL CHECK (quantity > 0),
    unit_price_minor  bigint NOT NULL CHECK (unit_price_minor >= 0),   -- price snapshot
    line_total_minor  bigint GENERATED ALWAYS AS (quantity::bigint * unit_price_minor) STORED,
    FOREIGN KEY (sku_id, seller_id) REFERENCES skus (id, seller_id),   -- seller must own the SKU
    UNIQUE (order_id, sku_id, warehouse_id)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);
CREATE INDEX order_items_seller_idx ON order_items (seller_id);
CREATE INDEX order_items_sku_idx ON order_items (sku_id);

-- Down Migration
DROP TABLE order_items;
DROP TABLE orders;

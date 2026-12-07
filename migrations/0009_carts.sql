-- Up Migration
CREATE TABLE carts (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id  bigint NOT NULL REFERENCES customers(id),
    status       text NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','converted','abandoned')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
-- A customer has at most one active cart.
CREATE UNIQUE INDEX carts_one_active_per_customer_uq ON carts (customer_id) WHERE status = 'active';
-- The abandoned-cart sweep only scans active carts, oldest first.
CREATE INDEX carts_active_updated_idx ON carts (updated_at) WHERE status = 'active';

CREATE TABLE cart_items (
    cart_id    bigint NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
    sku_id     bigint NOT NULL REFERENCES skus(id),
    quantity   integer NOT NULL CHECK (quantity > 0),
    added_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (cart_id, sku_id)
);
CREATE INDEX cart_items_sku_idx ON cart_items (sku_id);

-- Down Migration
DROP TABLE cart_items;
DROP TABLE carts;

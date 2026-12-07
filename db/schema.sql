-- Commerce marketplace schema (PostgreSQL 14+)
-- Assessment 03 draft. Design choices are PREDICTED, not handbook-confirmed.
-- Money: integer minor units (e.g. paise/cents) plus ISO currency code.

BEGIN;

-- ---------------------------------------------------------------- parties
CREATE TABLE customers (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email       text NOT NULL,
    full_name   text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX customers_email_lower_uq ON customers (lower(email));

CREATE TABLE sellers (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    legal_name  text NOT NULL,
    email       text NOT NULL,
    status      text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','active','suspended')),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sellers_email_lower_uq ON sellers (lower(email));

-- ---------------------------------------------------------------- catalogue
CREATE TABLE products (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seller_id   bigint NOT NULL REFERENCES sellers(id),
    name        text NOT NULL,
    description text,
    category    text NOT NULL,
    status      text NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft','active','archived')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, seller_id)              -- target for composite FK below
);
CREATE INDEX products_seller_idx ON products (seller_id);
CREATE INDEX products_category_idx ON products (category) WHERE status = 'active';

CREATE TABLE skus (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id       bigint NOT NULL,
    seller_id        bigint NOT NULL,   -- denormalised on purpose, kept consistent by FK
    sku_code         text NOT NULL UNIQUE,
    attributes       jsonb NOT NULL DEFAULT '{}'::jsonb,
    price_minor      bigint NOT NULL CHECK (price_minor >= 0),
    currency         char(3) NOT NULL,
    status           text NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active','discontinued')),
    created_at       timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (product_id, seller_id) REFERENCES products (id, seller_id),
    UNIQUE (id, seller_id)              -- target for order_items FK
);
CREATE INDEX skus_product_idx ON skus (product_id);

-- ---------------------------------------------------------------- stock
CREATE TABLE warehouses (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code        text NOT NULL UNIQUE,
    name        text NOT NULL,
    city        text,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- One row per (sku, warehouse). available = on_hand - reserved.
CREATE TABLE inventory (
    sku_id        bigint NOT NULL REFERENCES skus(id),
    warehouse_id  bigint NOT NULL REFERENCES warehouses(id),
    on_hand       integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
    reserved      integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (sku_id, warehouse_id),
    CHECK (reserved <= on_hand)         -- the oversell guard
);
CREATE INDEX inventory_warehouse_idx ON inventory (warehouse_id);

-- ---------------------------------------------------------------- orders
CREATE TABLE orders (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id      bigint NOT NULL REFERENCES customers(id),
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','confirmed','paid','cancelled','fulfilled')),
    currency         char(3) NOT NULL,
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
    unit_price_minor  bigint NOT NULL CHECK (unit_price_minor >= 0),  -- snapshot
    line_total_minor  bigint GENERATED ALWAYS AS (quantity::bigint * unit_price_minor) STORED,
    FOREIGN KEY (sku_id, seller_id) REFERENCES skus (id, seller_id),  -- seller always matches the SKU's owner
    UNIQUE (order_id, sku_id, warehouse_id)
);
CREATE INDEX order_items_order_idx ON order_items (order_id);
CREATE INDEX order_items_seller_idx ON order_items (seller_id);
CREATE INDEX order_items_sku_idx ON order_items (sku_id);

-- ---------------------------------------------------------------- reservations
CREATE TABLE reservations (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id      bigint REFERENCES orders(id),     -- NULL = cart hold before an order exists
    sku_id        bigint NOT NULL,
    warehouse_id  bigint NOT NULL,
    quantity      integer NOT NULL CHECK (quantity > 0),
    status        text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active','committed','released','expired')),
    expires_at    timestamptz NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (sku_id, warehouse_id) REFERENCES inventory (sku_id, warehouse_id)
);
-- Expiry sweeper only ever scans live holds.
CREATE INDEX reservations_active_expiry_idx ON reservations (expires_at) WHERE status = 'active';
CREATE INDEX reservations_order_idx ON reservations (order_id);
CREATE INDEX reservations_stock_idx ON reservations (sku_id, warehouse_id);

-- ---------------------------------------------------------------- returns
CREATE TABLE returns (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id    bigint NOT NULL REFERENCES orders(id),
    status      text NOT NULL DEFAULT 'requested'
                CHECK (status IN ('requested','approved','received','refunded','rejected')),
    reason      text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX returns_order_idx ON returns (order_id);

CREATE TABLE return_items (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    return_id      bigint NOT NULL REFERENCES returns(id),
    order_item_id  bigint NOT NULL REFERENCES order_items(id),
    quantity       integer NOT NULL CHECK (quantity > 0),
    restock        boolean NOT NULL DEFAULT false,
    UNIQUE (return_id, order_item_id)
);
CREATE INDEX return_items_order_item_idx ON return_items (order_item_id);

-- Cumulative returned quantity may never exceed ordered quantity.
-- A CHECK cannot see other rows, so a trigger serialises on the order line.
CREATE FUNCTION enforce_return_quantity() RETURNS trigger AS $$
DECLARE
    ordered   integer;
    returned  integer;
BEGIN
    SELECT quantity INTO ordered
      FROM order_items WHERE id = NEW.order_item_id FOR UPDATE;

    SELECT COALESCE(SUM(ri.quantity), 0) INTO returned
      FROM return_items ri
      JOIN returns r ON r.id = ri.return_id
     WHERE ri.order_item_id = NEW.order_item_id
       AND r.status <> 'rejected'
       AND ri.id IS DISTINCT FROM NEW.id;

    IF returned + NEW.quantity > ordered THEN
        RAISE EXCEPTION 'return quantity % exceeds remaining % for order_item %',
            NEW.quantity, ordered - returned, NEW.order_item_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER return_items_quantity_guard
    BEFORE INSERT OR UPDATE OF quantity, order_item_id ON return_items
    FOR EACH ROW EXECUTE FUNCTION enforce_return_quantity();

-- ---------------------------------------------------------------- payments
CREATE TABLE payments (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id         bigint NOT NULL REFERENCES orders(id),
    return_id        bigint REFERENCES returns(id),   -- set on refunds
    kind             text NOT NULL CHECK (kind IN ('charge','refund')),
    amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
    currency         char(3) NOT NULL,
    status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','succeeded','failed')),
    provider_ref     text,
    idempotency_key  text NOT NULL UNIQUE,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'refund') = (return_id IS NOT NULL))  -- refunds link to a return, charges do not
);
CREATE INDEX payments_order_idx ON payments (order_id);
CREATE UNIQUE INDEX payments_provider_ref_uq ON payments (provider_ref) WHERE provider_ref IS NOT NULL;

-- ---------------------------------------------------------------- commissions
CREATE TABLE commission_rules (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seller_id      bigint REFERENCES sellers(id),   -- NULL = platform default
    category       text,                            -- NULL = any category
    rate_bps       integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
    effective_from date NOT NULL,
    effective_to   date,
    CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX commission_rules_lookup_idx ON commission_rules (seller_id, category, effective_from);

-- Append-only ledger: accrual on sale, reversal on return. Never UPDATE amounts.
CREATE TABLE commissions (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seller_id       bigint NOT NULL REFERENCES sellers(id),
    order_item_id   bigint NOT NULL REFERENCES order_items(id),
    return_item_id  bigint REFERENCES return_items(id),
    kind            text NOT NULL CHECK (kind IN ('accrual','reversal')),
    base_minor      bigint NOT NULL CHECK (base_minor >= 0),
    rate_bps        integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),  -- snapshot of rule used
    amount_minor    bigint NOT NULL CHECK (amount_minor >= 0),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'reversal') = (return_item_id IS NOT NULL))
);
-- Exactly one accrual per order line; at most one reversal per return line.
CREATE UNIQUE INDEX commissions_one_accrual_uq ON commissions (order_item_id) WHERE kind = 'accrual';
CREATE UNIQUE INDEX commissions_one_reversal_uq ON commissions (return_item_id) WHERE kind = 'reversal';
CREATE INDEX commissions_seller_created_idx ON commissions (seller_id, created_at);

COMMIT;

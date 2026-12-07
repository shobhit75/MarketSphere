-- Up Migration
CREATE TABLE products (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    seller_id   bigint NOT NULL REFERENCES sellers(id),
    name        text NOT NULL,
    description text,
    category    text NOT NULL,
    status      text NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft','active','archived')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, seller_id)              -- target for the composite FK from skus
);
CREATE INDEX products_seller_idx ON products (seller_id);
CREATE INDEX products_category_idx ON products (category) WHERE status = 'active';

CREATE TABLE skus (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    product_id   bigint NOT NULL,
    seller_id    bigint NOT NULL,       -- denormalised on purpose; the FK keeps it honest
    sku_code     text NOT NULL UNIQUE,
    attributes   jsonb NOT NULL DEFAULT '{}'::jsonb,
    price_minor  bigint NOT NULL CHECK (price_minor >= 0),
    currency     char(3) NOT NULL,
    status       text NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','discontinued')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (product_id, seller_id) REFERENCES products (id, seller_id),
    UNIQUE (id, seller_id)              -- target for the composite FK from order_items
);
CREATE INDEX skus_product_idx ON skus (product_id);

-- Down Migration
DROP TABLE skus;
DROP TABLE products;

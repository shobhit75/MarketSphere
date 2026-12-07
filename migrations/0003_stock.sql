-- Up Migration
CREATE TABLE warehouses (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code        text NOT NULL UNIQUE,
    name        text NOT NULL,
    city        text,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- One balance row per (sku, warehouse). available = on_hand - reserved.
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

-- Append-only stock ledger. Every change to inventory writes one row here,
-- in the same transaction. The idempotency key makes a retried or duplicated
-- movement impossible to apply twice.
CREATE TABLE stock_movements (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku_id          bigint NOT NULL,
    warehouse_id    bigint NOT NULL,
    kind            text NOT NULL
                    CHECK (kind IN ('receipt','reserve','release','commit','adjustment','return_restock')),
    delta_on_hand   integer NOT NULL DEFAULT 0,
    delta_reserved  integer NOT NULL DEFAULT 0,
    reservation_id  bigint,             -- FK added once reservations exist (0005)
    order_id        bigint,             -- FK added once orders exist (0005)
    note            text,
    idempotency_key text NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT stock_movements_idempotency_key_uq UNIQUE (idempotency_key),
    FOREIGN KEY (sku_id, warehouse_id) REFERENCES inventory (sku_id, warehouse_id),
    CHECK (delta_on_hand <> 0 OR delta_reserved <> 0),
    CHECK (
         (kind = 'receipt'        AND delta_on_hand > 0 AND delta_reserved = 0)
      OR (kind = 'reserve'        AND delta_reserved > 0 AND delta_on_hand = 0)
      OR (kind = 'release'        AND delta_reserved < 0 AND delta_on_hand = 0)
      OR (kind = 'commit'         AND delta_on_hand < 0 AND delta_reserved = delta_on_hand)
      OR (kind = 'return_restock' AND delta_on_hand > 0 AND delta_reserved = 0)
      OR (kind = 'adjustment')
    )
);
CREATE INDEX stock_movements_stock_idx ON stock_movements (sku_id, warehouse_id, created_at);

CREATE FUNCTION stock_movements_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'stock_movements is append-only (% not allowed)', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_movements_no_update_delete
    BEFORE UPDATE OR DELETE ON stock_movements
    FOR EACH ROW EXECUTE FUNCTION stock_movements_append_only();

-- Down Migration
DROP TABLE stock_movements;
DROP FUNCTION stock_movements_append_only();
DROP TABLE inventory;
DROP TABLE warehouses;

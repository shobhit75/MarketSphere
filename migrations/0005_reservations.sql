-- Up Migration
CREATE TABLE reservations (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id      bigint REFERENCES orders(id),     -- NULL = hold taken before an order exists
    sku_id        bigint NOT NULL,
    warehouse_id  bigint NOT NULL,
    quantity      integer NOT NULL CHECK (quantity > 0),
    status        text NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active','committed','released','expired')),
    expires_at    timestamptz NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (sku_id, warehouse_id) REFERENCES inventory (sku_id, warehouse_id)
);
-- The expiry sweeper only ever scans live holds.
CREATE INDEX reservations_active_expiry_idx ON reservations (expires_at) WHERE status = 'active';
CREATE INDEX reservations_order_idx ON reservations (order_id);
CREATE INDEX reservations_stock_idx ON reservations (sku_id, warehouse_id);

-- Ledger rows can now point at the reservation and order they belong to.
ALTER TABLE stock_movements
    ADD CONSTRAINT stock_movements_reservation_fk FOREIGN KEY (reservation_id) REFERENCES reservations(id),
    ADD CONSTRAINT stock_movements_order_fk FOREIGN KEY (order_id) REFERENCES orders(id);
CREATE INDEX stock_movements_reservation_idx ON stock_movements (reservation_id);

-- Down Migration
ALTER TABLE stock_movements
    DROP CONSTRAINT stock_movements_reservation_fk,
    DROP CONSTRAINT stock_movements_order_fk;
DROP TABLE reservations;

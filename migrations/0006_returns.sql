-- Up Migration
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

-- Down Migration
DROP TABLE return_items;
DROP FUNCTION enforce_return_quantity();
DROP TABLE returns;

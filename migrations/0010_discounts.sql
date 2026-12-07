-- Up Migration
CREATE TABLE discounts (
    id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code               text NOT NULL,
    percent_bps        integer CHECK (percent_bps BETWEEN 1 AND 10000),
    amount_minor       bigint CHECK (amount_minor > 0),
    currency           char(3),
    seller_id          bigint REFERENCES sellers(id),   -- NULL = platform-wide
    min_order_minor    bigint NOT NULL DEFAULT 0 CHECK (min_order_minor >= 0),
    max_redemptions    integer CHECK (max_redemptions > 0),   -- NULL = unlimited
    per_customer_limit integer NOT NULL DEFAULT 1 CHECK (per_customer_limit > 0),
    starts_at          timestamptz NOT NULL DEFAULT now(),
    ends_at            timestamptz,
    status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
    created_at         timestamptz NOT NULL DEFAULT now(),
    CHECK ((percent_bps IS NULL) <> (amount_minor IS NULL)),     -- exactly one kind of discount
    CHECK ((amount_minor IS NULL) = (currency IS NULL)),         -- fixed amounts need a currency
    CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE UNIQUE INDEX discounts_code_lower_uq ON discounts (lower(code));

CREATE TABLE discount_redemptions (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    discount_id   bigint NOT NULL REFERENCES discounts(id),
    order_id      bigint NOT NULL REFERENCES orders(id),
    customer_id   bigint NOT NULL REFERENCES customers(id),
    amount_minor  bigint NOT NULL CHECK (amount_minor >= 0),
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (discount_id, order_id)
);
CREATE INDEX discount_redemptions_customer_idx ON discount_redemptions (customer_id, discount_id);

-- Usage limits count other rows, which a CHECK cannot do. The trigger locks the
-- discount row first, so two simultaneous redemptions are serialised and the
-- limit cannot be exceeded (discount abuse).
CREATE FUNCTION enforce_discount_limits() RETURNS trigger AS $$
DECLARE
    d             discounts%ROWTYPE;
    used_total    integer;
    used_by_cust  integer;
BEGIN
    SELECT * INTO d FROM discounts WHERE id = NEW.discount_id FOR UPDATE;

    IF d.status <> 'active' THEN
        RAISE EXCEPTION 'discount % is not active', d.id USING ERRCODE = 'check_violation';
    END IF;
    IF now() < d.starts_at OR (d.ends_at IS NOT NULL AND now() >= d.ends_at) THEN
        RAISE EXCEPTION 'discount % is outside its validity window', d.id USING ERRCODE = 'check_violation';
    END IF;

    IF d.max_redemptions IS NOT NULL THEN
        SELECT count(*) INTO used_total FROM discount_redemptions WHERE discount_id = d.id;
        IF used_total >= d.max_redemptions THEN
            RAISE EXCEPTION 'discount % has reached its redemption limit', d.id USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    SELECT count(*) INTO used_by_cust
      FROM discount_redemptions WHERE discount_id = d.id AND customer_id = NEW.customer_id;
    IF used_by_cust >= d.per_customer_limit THEN
        RAISE EXCEPTION 'customer % has reached the limit for discount %', NEW.customer_id, d.id
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER discount_redemptions_limit_guard
    BEFORE INSERT ON discount_redemptions
    FOR EACH ROW EXECUTE FUNCTION enforce_discount_limits();

-- Down Migration
DROP TABLE discount_redemptions;
DROP FUNCTION enforce_discount_limits();
DROP TABLE discounts;

-- Up Migration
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
    rate_bps        integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),  -- snapshot of the rule used
    amount_minor    bigint NOT NULL CHECK (amount_minor >= 0),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind = 'reversal') = (return_item_id IS NOT NULL))
);
-- Exactly one accrual per order line; at most one reversal per return line.
CREATE UNIQUE INDEX commissions_one_accrual_uq ON commissions (order_item_id) WHERE kind = 'accrual';
CREATE UNIQUE INDEX commissions_one_reversal_uq ON commissions (return_item_id) WHERE kind = 'reversal';
CREATE INDEX commissions_seller_created_idx ON commissions (seller_id, created_at);

-- Down Migration
DROP TABLE commissions;
DROP TABLE commission_rules;

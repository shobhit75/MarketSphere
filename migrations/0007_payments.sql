-- Up Migration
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
-- At most one refund per return: a duplicate refund event cannot pay out twice.
CREATE UNIQUE INDEX payments_one_refund_per_return_uq ON payments (return_id) WHERE kind = 'refund';

-- Down Migration
DROP TABLE payments;

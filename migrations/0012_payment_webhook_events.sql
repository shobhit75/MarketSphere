-- Up Migration
CREATE TABLE payment_webhook_events (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    provider        text NOT NULL,
    event_id        text NOT NULL,
    payload_sha256  char(64) NOT NULL,
    payment_id      bigint NOT NULL REFERENCES payments(id),
    received_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT payment_webhook_events_provider_event_uq UNIQUE (provider, event_id)
);
CREATE INDEX payment_webhook_events_payment_idx
    ON payment_webhook_events (payment_id, received_at DESC);

-- A failed attempt can be retried with a new intent. One order can have at
-- most one successful charge record.
CREATE UNIQUE INDEX payments_one_successful_charge_per_order_uq
    ON payments (order_id)
    WHERE kind = 'charge' AND status = 'succeeded';

-- Down Migration
DROP INDEX payments_one_successful_charge_per_order_uq;
DROP TABLE payment_webhook_events;

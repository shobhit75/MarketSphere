-- Up Migration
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

-- Down Migration
DROP TABLE sellers;
DROP TABLE customers;

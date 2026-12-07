-- Up Migration
-- External identity-provider subjects are mapped to locally provisioned marketplace roles.
-- The API never accepts a role or party ID from untrusted JWT claims.
CREATE TABLE auth_identities (
    subject      text PRIMARY KEY,
    role         text NOT NULL
                 CHECK (role IN ('customer', 'seller', 'support_agent', 'operations_analyst', 'finance_admin', 'platform_admin')),
    customer_id  bigint REFERENCES customers(id) ON DELETE CASCADE,
    seller_id    bigint REFERENCES sellers(id) ON DELETE CASCADE,
    is_active    boolean NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT auth_identities_role_party_ck CHECK (
      (role = 'customer' AND customer_id IS NOT NULL AND seller_id IS NULL)
      OR (role = 'seller' AND seller_id IS NOT NULL AND customer_id IS NULL)
      OR (role IN ('support_agent', 'operations_analyst', 'finance_admin', 'platform_admin')
          AND customer_id IS NULL AND seller_id IS NULL)
    )
);
CREATE UNIQUE INDEX auth_identities_customer_uq
    ON auth_identities (customer_id) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX auth_identities_seller_uq
    ON auth_identities (seller_id) WHERE seller_id IS NOT NULL;
CREATE INDEX auth_identities_active_role_idx
    ON auth_identities (role, subject) WHERE is_active = true;

-- Down Migration
DROP TABLE auth_identities;

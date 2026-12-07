-- Sample data for demos and screenshots. Run on a freshly migrated database:
--   npm run seed
-- Stock is received through the ledger so balances and ledger agree.

INSERT INTO sellers (legal_name, email, status) VALUES
    ('Acme Traders', 'acme@example.com', 'active'),
    ('Bharat Crafts', 'bharat@example.com', 'active');

INSERT INTO customers (email, full_name) VALUES
    ('asha@example.com', 'Asha Verma'),
    ('ravi@example.com', 'Ravi Kumar');

INSERT INTO warehouses (code, name, city) VALUES
    ('BLR-1', 'Bengaluru hub', 'Bengaluru'),
    ('DEL-1', 'Delhi hub', 'Delhi');

INSERT INTO products (seller_id, name, description, category, status) VALUES
    (1, 'Wireless Earbuds', 'Bluetooth 5.3 earbuds', 'electronics', 'active'),
    (2, 'Handloom Cotton Scarf', 'Hand-woven cotton scarf', 'fashion', 'active');

INSERT INTO skus (product_id, seller_id, sku_code, attributes, price_minor, currency) VALUES
    (1, 1, 'EARBUDS-BLK', '{"colour":"black"}', 249900, 'INR'),
    (1, 1, 'EARBUDS-WHT', '{"colour":"white"}', 249900, 'INR'),
    (2, 2, 'SCARF-RED',   '{"colour":"red"}',   89900,  'INR');

INSERT INTO inventory (sku_id, warehouse_id, on_hand) VALUES
    (1, 1, 20), (2, 1, 1), (3, 2, 50);

INSERT INTO stock_movements (sku_id, warehouse_id, kind, delta_on_hand, note, idempotency_key) VALUES
    (1, 1, 'receipt', 20, 'seed', 'seed-receipt-1-1'),
    (2, 1, 'receipt', 1,  'seed', 'seed-receipt-2-1'),
    (3, 2, 'receipt', 50, 'seed', 'seed-receipt-3-2');

INSERT INTO commission_rules (seller_id, category, rate_bps, effective_from) VALUES
    (NULL, NULL, 1000, '2026-01-01'),
    (NULL, 'electronics', 800, '2026-01-01');

INSERT INTO discounts (code, percent_bps, max_redemptions, per_customer_limit) VALUES
    ('WELCOME10', 1000, 100, 1);

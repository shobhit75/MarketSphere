// Shared API-test environment. Keep it stable across serial test files so
// one suite cannot disable the demo adapters while another HTTP suite is running.
process.env.NODE_ENV = 'test';
process.env.DEMO_AUTH_ENABLED = 'true';
process.env.PAYMENT_SANDBOX_ENABLED = 'true';
process.env.PAYMENT_WEBHOOK_SECRET = 'marketsphere_test_webhook_secret_32_chars_minimum';

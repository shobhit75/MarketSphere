import { defineConfig } from 'vitest/config';

// Tests share one PostgreSQL database, so files run one after another.
export default defineConfig({
  test: {
    globalSetup: ['tests/globalSetup.ts'],
    setupFiles: ['tests/setup.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});

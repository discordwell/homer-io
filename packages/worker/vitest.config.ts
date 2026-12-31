import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // From source, so that the tests need no built API.
    alias: { '@homer-io/api/db/schema': fileURLToPath(new URL('../api/src/lib/db/schema/index.ts', import.meta.url)) },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});

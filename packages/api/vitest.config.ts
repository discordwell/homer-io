import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    testTimeout: 20_000, // some tests load half the app first; on a busy machine that alone takes seconds
    include: ['src/**/*.test.ts', 'src/**/__tests__/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
});

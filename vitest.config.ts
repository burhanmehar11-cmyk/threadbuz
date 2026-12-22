import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          globalSetup: ['packages/testkit/src/global-setup.ts'],
          environment: 'node',
          testTimeout: 20_000,
          hookTimeout: 40_000,
          // Each file owns a database. A few at a time keeps connection use predictable.
          maxWorkers: 4,
        },
      },
    ],
  },
});

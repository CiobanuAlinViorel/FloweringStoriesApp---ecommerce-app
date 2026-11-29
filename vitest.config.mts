import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          setupFiles: ['./tests/setup/mongo.ts'],
          // a single in-memory Mongo per worker; keep files sequential to avoid cross-talk
          fileParallelism: false,
          hookTimeout: 60_000,
          testTimeout: 30_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'components',
          environment: 'jsdom',
          include: ['tests/components/**/*.test.tsx'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['lib/**/*.{ts,tsx}', 'app/**/*.{ts,tsx}'],
      exclude: ['**/*.d.ts', '**/types/**', 'app/**/page.tsx', 'app/**/layout.tsx'],
      reporter: ['text', 'html', 'lcov'],
      // Coverage ratchet (audit TST-01, doc 08): start at the current numbers and
      // let Vitest raise them automatically as coverage improves. Never lower them.
      thresholds: {
        autoUpdate: true,
        lines: 0.02,
        functions: 0,
        branches: 0,
        statements: 0.02,
      },
    },
  },
});

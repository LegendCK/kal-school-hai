import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Local tests never reach live AWS (T1): every worker preloads tests/setup/preload.mjs, which removes inherited AWS
// credentials, disables metadata discovery and blocks AWS endpoints before Vitest or any test module loads.
// Both projects (node and the jsdom web components) use the same preload.
const preload = new URL('./tests/setup/preload.mjs', import.meta.url).href;

export default defineConfig({
  test: {
    pool: 'forks',
    execArgv: ['--import', preload],
    coverage: { provider: 'v8', include: ['packages/*/src/**', 'services/*/src/**'], exclude: ['**/*.test.ts'] },
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['packages/*/src/**/*.test.ts', 'services/*/src/**/*.test.ts', 'tests/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'web',
          include: ['apps/web/src/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
        },
      },
    ],
  },
});

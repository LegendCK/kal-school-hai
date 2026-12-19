import { defineConfig } from 'vitest/config';

// Local tests never reach live AWS (T1): every worker preloads tests/setup/preload.mjs, which removes inherited AWS
// credentials, disables metadata discovery and blocks AWS endpoints before Vitest or any test module loads.
const preload = new URL('./tests/setup/preload.mjs', import.meta.url).href;

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'services/*/src/**/*.test.ts', 'tests/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    execArgv: ['--import', preload],
    coverage: { provider: 'v8', include: ['packages/*/src/**', 'services/*/src/**'], exclude: ['**/*.test.ts'] },
  },
});

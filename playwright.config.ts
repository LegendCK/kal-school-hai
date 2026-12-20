// M5 slice 8: end-to-end journeys J-1..J-5 and J-7 (TESTING_STRATEGY 10) in the locally installed Google Chrome
// (`channel: 'chrome'`, owner decision 20 Dec 2026; no Playwright browser download). Runs against the local stack:
// the dev server (in-memory adapters, saved corpus, Tesseract.js) and the Vite dev server that proxies `/v1` and
// `/local-uploads` to it. Nothing here can reach AWS: the dev server always uses memory adapters and the free OCR.
import { defineConfig } from '@playwright/test';

const NO_AWS = { AWS_PROFILE: '', AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '', AWS_SESSION_TOKEN: '', AWS_EC2_METADATA_DISABLED: 'true' };

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.spec.ts',
  // One shared backend (rate limits are per address): journeys run one at a time, never retried to hide flakes.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: 'e2e/.results',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  webServer: [
    {
      // The suite runs more checks than the documented 10 per hour; the limit itself is tested in the unit suites.
      command: 'npm run dev:server:web -- --rate-per-hour 1000',
      url: 'http://127.0.0.1:8787/v1/health',
      reuseExistingServer: false,
      timeout: 120_000,
      env: NO_AWS,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // M7 (SEC-02): the production build served by `vite preview` with the deployed CSP; e2e/csp.spec.ts runs on it.
      command: 'npm run build:web && npm run preview -w @ksh/web',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
      timeout: 240_000,
      // The e2e backend points upload URLs at the dev web origin (dev:server:web), so the preview CSP allows that one.
      env: { ...NO_AWS, KSH_UPLOAD_ORIGIN: 'http://127.0.0.1:5173' },
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: 'npm run dev:web',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
      timeout: 120_000,
      env: NO_AWS,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});

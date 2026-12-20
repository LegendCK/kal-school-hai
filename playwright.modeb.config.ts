// Mode B browser run: the same parent journeys (e2e/journeys.spec.ts) in Google Chrome against the app that
// `npm run aws:start` is already running. The functions run under SAM Local, the data services are the real S3,
// DynamoDB and SSM of the localdev resources. This config starts no servers and never targets the in-memory stack.
// Global setup refuses to run unless the API reports `sam-aws-data`. Teardown deletes every check the run created,
// through DELETE /v1/verifications/{id}. Run with `npm run test:e2e:modeb` (one bounded pass, never retried).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'journeys.spec.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  outputDir: 'e2e/.results-modeb',
  globalSetup: './e2e/modeb/setup.ts',
  globalTeardown: './e2e/modeb/teardown.ts',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
});

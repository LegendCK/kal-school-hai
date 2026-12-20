// M5 slice 8: error and unavailable-service handling in the browser (TESTING 10 cross-cutting "error states": rate
// limit, offline; plus the pause flag and an expired result). Responses are stubbed at the browser's network layer;
// the page, router, client and polling are the real ones.
import { expect, test, type Page } from '@playwright/test';
import { choose, expectNoForbiddenWording } from './helpers.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.js';

const PNG = readFileSync(join(ROOT, 'tests/m3/assets/fixture-b.en.png'));
const apiError = (code: string) => JSON.stringify({ error: { code, message: code, requestId: 'req_e2e' } });

async function fillAndSubmit(page: Page) {
  await page.goto('/check');
  await page.getByTestId('file-input').setInputFiles({ name: 'circular.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText(/^Selected: circular\.png/)).toBeVisible();
  await choose(page, 'Class 5');
  await choose(page, /^Aided/);
  await page.getByRole('button', { name: 'Check this circular' }).click();
}

test('rate limited: the message with the Retry-After wait, the form kept, nothing navigates', async ({ page }) => {
  await page.route('**/v1/uploads', (r) => r.fulfill({ status: 429, contentType: 'application/json', headers: { 'retry-after': '120' }, body: apiError('RATE_LIMITED') }));
  await fillAndSubmit(page);
  const alert = page.locator('#submit-error');
  await expect(alert).toContainText('Too many checks from this connection. Please try again later.');
  await expect(alert).toContainText('Please try again in about 2 minutes.');
  await expect(page).toHaveURL(/\/check$/);
  await expect(page.getByRole('radio', { name: 'Class 5' })).toBeChecked();
});

test('service paused: says new checks are paused and existing results can still be viewed', async ({ page }) => {
  await page.route('**/v1/uploads', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: apiError('SERVICE_PAUSED') }));
  await fillAndSubmit(page);
  await expect(page.locator('#submit-error')).toContainText('New checks are paused for now. Existing results can still be viewed.');
  await expect(page).toHaveURL(/\/check$/);
});

test('backend unreachable: the network message on submit, and the badge says freshness is unknown', async ({ page }) => {
  await page.route('**/v1/**', (r) => r.abort('connectionrefused'));
  await fillAndSubmit(page);
  await expect(page.locator('#submit-error')).toContainText('We could not reach the service. Check your connection and try again.');
  await expect(page.locator('header')).toContainText('We could not check when saved orders were last updated.');
  await expect(page.locator('header')).not.toContainText(/last updated .+ IST/);
});

test('an expired or deleted result: the expired state with a way to start again, and no polling after it', async ({ page }) => {
  const status: string[] = [];
  page.on('request', (r) => r.url().endsWith('/status') && status.push(r.url()));
  await page.goto('/check/ver_AAAAAAAAAAAAAAAAAAAAAA');
  await expect(page.getByRole('alert')).toHaveText('This result has expired or was deleted.');
  await expect(page.getByRole('link', { name: 'Start a new check' })).toHaveAttribute('href', '/check');
  // No status request after the 404 is shown, over more than two fast intervals (1.5 s). (The Vite dev build runs
  // React StrictMode, which mounts twice and aborts the first request, so the count before this point can be 2.)
  const shown = status.length;
  await page.waitForTimeout(4_000);
  expect(status).toHaveLength(shown);
  await expectNoForbiddenWording(page);
});

test('saved orders: the list from the backend, and an error with retry when it is unavailable', async ({ page }) => {
  await page.goto('/orders');
  await expect(page.getByRole('heading', { level: 1, name: 'Saved orders' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Saved orders' });
  // The two saved orders and the two SYNTHETIC demo orders the local dev server loads (corpus/demo), labelled as such.
  await expect(list.locator('[data-order-id]')).toHaveCount(4);
  await expect(list).toContainText('Past order (ended 10 Jan 2023)');
  await expect(list.locator('[data-order-id^="syn-"]')).toHaveCount(2);
  for (const card of await list.locator('[data-order-id^="syn-"]').all()) await expect(card).toContainText('Synthetic test order');
  let down = true;
  await page.route('**/v1/districts/*/orders', (r) => (down ? r.abort('connectionrefused') : r.continue()));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('The saved orders could not be loaded.');
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('list', { name: 'Saved orders' }).locator('[data-order-id]')).toHaveCount(4);
});

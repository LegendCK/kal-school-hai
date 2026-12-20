/// <reference lib="dom" />
// M7, SEC-02: the production build, served by `vite preview` with the deployed Content-Security-Policy, runs the whole
// parent workflow without a single CSP violation: every route, Hindi (lazy chunk), a one-page PDF (pdf.js and its
// worker in the browser), a sample check, the result with evidence, and the assisted correction.
import { expect, test, type Page } from '@playwright/test';
import { choose, fixtureLines, makePdf } from './helpers.js';

test.use({ baseURL: 'http://127.0.0.1:4173' });

async function watchCsp(page: Page) {
  const violations: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(m.text());
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`Content Security Policy violation: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return violations;
}

test('production build under the deployed CSP: headers present, no violation across the parent workflow', async ({ page }) => {
  const violations = await watchCsp(page);
  const res = await page.goto('/');
  const csp = res!.headers()['content-security-policy'] ?? '';
  expect(csp).toContain("script-src 'self'");
  expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
  expect(res!.headers()['x-frame-options']).toBe('DENY');
  await expect(page.locator('main h1')).toBeVisible();

  for (const path of ['/orders', '/orders/syn-bsa-20260110-timing-02', '/about', '/privacy']) {
    await page.goto(path);
    await expect(page.locator('main h1')).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  }
  await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'हिन्दी' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await page.getByRole('group', { name: 'भाषा' }).getByRole('button', { name: 'English' }).click();

  // A one-page PDF: pdf.js renders it in the browser, then the check runs end to end.
  await page.goto('/check');
  await page.getByTestId('file-input').setInputFiles({ name: 'circular.pdf', mimeType: 'application/pdf', buffer: makePdf([fixtureLines('fixture-a.en.txt')]) });
  await expect(page.getByRole('img', { name: 'Your uploaded circular, page 1' })).toBeVisible({ timeout: 30_000 });
  await choose(page, 'Class 5');
  await choose(page, /^Government \/ Council/);
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  await page.getByRole('button', { name: 'Check this circular' }).click();
  await expect(page.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'MATCH', { timeout: 90_000 });
  for (const d of await page.locator('details').all()) await d.evaluate((e) => ((e as HTMLDetailsElement).open = true));

  // A sample that needs the assisted correction.
  await page.goto('/check');
  await page.getByRole('button', { name: 'Run this sample: Sample 7: an order with its date left out' }).click();
  await expect(page.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'REVIEW_REQUIRED', { timeout: 90_000 });
  const box = page.getByTestId('assisted-review');
  await box.getByLabel('Issue date, as printed on your copy').fill('2026-12-17');
  await box.getByRole('button', { name: 'Check again with what I typed' }).click();
  await expect(box.getByTestId('assisted-banner')).toHaveAttribute('data-verdict', 'MATCH');

  expect(violations).toEqual([]);
});

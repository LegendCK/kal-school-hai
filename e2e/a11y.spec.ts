/// <reference lib="dom" />
// M6 slice 6: accessibility gate (FRONTEND 9: "@axe-core/playwright on every route and every verdict variant; zero
// serious/critical violations is a merge gate") and the 360 px layout (FRONTEND 1, 8.3: designed at 360 × 640, no
// horizontal scrolling). Every route in both languages, and a result page for every verdict, at 360 px.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { runSample } from './helpers.js';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectAccessible(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`), label).toEqual([]);
}

/** No horizontal scrolling at the current width (FRONTEND 8.2: no horizontal scroll). */
async function expectNoSideScroll(page: Page, label: string) {
  const { scroll, width } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(scroll, `${label}: scrollWidth ${scroll} > ${width}`).toBeLessThanOrEqual(width);
}

const ROUTES = ['/', '/check', '/orders', '/orders/lko-dm-20261217-timing-01', '/orders/syn-bsa-20260110-timing-02', '/about', '/privacy', '/no-such-page'];

for (const lang of ['en', 'hi'] as const) {
  for (const width of [360, 1280]) {
    test(`every route: no serious or critical axe violation, no side scroll (${lang}, ${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 640 : 900 });
      await page.addInitScript((l) => localStorage.setItem('ksh.lang', l), lang);
      for (const path of ROUTES) {
        await page.goto(path);
        await expect(page.locator('main h1')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('lang', lang);
        // Wait for page data (orders, index badge) to settle before scanning.
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        await expectAccessible(page, `${lang} ${width} ${path}`);
        await expectNoSideScroll(page, `${lang} ${width} ${path}`);
      }
    });
  }
}

const VERDICT_SAMPLES: [string, string][] = [
  ['MATCH', 'Sample 1: a cold-wave timing order'],
  ['CONFLICT', 'Sample 2: the same order with a different time'],
  ['UNVERIFIED', 'Sample 3: the same order with a different date'],
  ['SUPERSEDED', 'Sample 5: a demo order that a newer demo order replaces'],
  ['NOT_APPLICABLE', 'Sample 6: an order checked for a class it does not cover'],
  ['REVIEW_REQUIRED', 'Sample 7: an order with its date left out'],
];

test('every verdict at 360 px: no serious or critical axe violation and no side scroll, with evidence and trace open', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  for (const [verdict, title] of VERDICT_SAMPLES) {
    await runSample(page, title);
    await expect(page.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', verdict);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    // Open every disclosure so their content is scanned too.
    for (const d of await page.locator('details').all()) await d.evaluate((e) => ((e as HTMLDetailsElement).open = true));
    await expectAccessible(page, verdict);
    await expectNoSideScroll(page, verdict);
    if (verdict === 'REVIEW_REQUIRED') {
      const box = page.getByTestId('assisted-review');
      await box.getByLabel('Issue date, as printed on your copy').fill('2026-12-17');
      await box.getByRole('button', { name: 'Check again with what I typed' }).click();
      await expect(box.getByTestId('assisted-banner')).toBeVisible();
      await expectAccessible(page, 'assisted result');
      await expectNoSideScroll(page, 'assisted result');
    }
  }
});

test('the verdict banner is announced: one h1, the banner title is a heading, landmarks present (360 px)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await runSample(page, 'Sample 1: a cold-wave timing order');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 2, name: 'Matches an official order we have saved' })).toBeVisible();
  for (const role of ['banner', 'main', 'contentinfo'] as const) await expect(page.getByRole(role)).toHaveCount(1);
  // Touch targets: the main buttons and toggle are at least 44 px high (FRONTEND 8.3).
  for (const b of await page.getByRole('group', { name: 'Language' }).getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

// M5 slice 8 (J-1..J-5, J-7) and M6 (J-6, J-8 with the assisted correction, J-9, J-10, about/privacy, EN ⇄ HI):
// journeys as TESTING_STRATEGY 10 lists them, in Google Chrome against the
// local stack (dev server + Vite). Results come from the real pipeline (upload, Tesseract.js or the PDF text layer,
// extraction, engine); the only stubbed responses are the error cases, at the browser's network layer.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ROOT, choose, countStatusRequests, expectNoForbiddenWording, fixtureLines, makePdf, runSample } from './helpers.js';

test('runs in the installed Google Chrome through channel "chrome" (no downloaded browser build)', async ({ browser, browserName }, testInfo) => {
  expect(browserName).toBe('chromium');
  expect(testInfo.project.use.channel).toBe('chrome');
  const version = browser.version();
  expect(version).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  testInfo.annotations.push({ type: 'browser', description: `Google Chrome ${version}` });
});

test.describe('J-1 First-time visitor', () => {
  test('landing promise, three-step explainer, persistent independent-project banner, index freshness shown', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Upload the circular. Verify the order. Understand what actually applies.');
    const steps = page.getByRole('region', { name: 'How it works' }).getByRole('listitem');
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText('Upload');
    await expect(steps.nth(1)).toContainText('We compare with saved official orders');
    await expect(steps.nth(2)).toContainText('See what applies and why');
    const banner = page.getByRole('note', { name: 'Independent project. Not run by or affiliated with any government.' });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText('Saved copies can be out of date.');
    // Index freshness from the real backend (the corpus was loaded when the dev server started).
    await expect(page.locator('header')).toContainText(/Saved orders last updated .+ IST/);
    await expect(page.getByText("This result does not determine the school's operating status.")).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Check a circular' }).click();
    await expect(page).toHaveURL(/\/check$/);
    await expect(page.getByRole('note', { name: 'Independent project. Not run by or affiliated with any government.' })).toBeVisible();
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-2 Upload a circular', () => {
  test('camera and gallery choices, the "for matching only" notice and no personal fields', async ({ page }) => {
    await page.goto('/check');
    await expect(page.getByRole('button', { name: 'Take a photo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible();
    await expect(page.getByTestId('camera-input')).toHaveAttribute('capture', 'environment');
    await expect(page.getByTestId('file-input')).toHaveAttribute('accept', 'image/jpeg,image/png,application/pdf');
    await expect(page.getByText('For matching only. We do not ask for a name or a school.')).toBeVisible();
    // The only text-like field is the native date input (Chrome exposes it as a textbox): no name, phone or school name.
    await expect(page.getByRole('textbox')).toHaveCount(1);
    await expect(page.getByRole('textbox')).toHaveAttribute('type', 'date');
    await expect(page.locator('input[type="text"], input[type="tel"], input[type="email"], input:not([type]), textarea')).toHaveCount(0);
  });

  test('client checks: a wrong type and an oversize file are refused before anything is sent', async ({ page }) => {
    const api: string[] = [];
    page.on('request', (r) => r.url().includes('/v1/uploads') && api.push(r.url()));
    await page.goto('/check');
    await page.getByTestId('file-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
    await expect(page.getByRole('alert')).toHaveText('This file type is not supported. Please choose a JPEG, PNG or PDF.');
    await page.getByTestId('file-input').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(8 * 1024 * 1024 + 1, 1) });
    await expect(page.getByRole('alert')).toHaveText('The file is larger than 8 MB. Please choose a smaller file.');
    expect(api).toHaveLength(0);
  });

  test('a multi-page PDF is blocked with the page message', async ({ page }) => {
    await page.goto('/check');
    await page.getByTestId('file-input').setInputFiles({ name: 'two-pages.pdf', mimeType: 'application/pdf', buffer: makePdf([['Page one'], ['Page two']]) });
    await expect(page.getByRole('alert')).toHaveText('This PDF has 2 pages. Please upload only the page with the order.');
  });

  test('a one-page PDF is rasterised to PNG in the browser, uploaded with the original, and checked end to end', async ({ page }) => {
    const pdf = makePdf([fixtureLines('fixture-a.en.txt')]);
    await page.goto('/check');
    await page.getByTestId('file-input').setInputFiles({ name: 'circular.pdf', mimeType: 'application/pdf', buffer: pdf });
    // pdf.js rendered page 1 to a PNG: the preview shows it.
    const preview = page.getByRole('img', { name: 'Your uploaded circular, page 1' });
    await expect(preview).toBeVisible({ timeout: 30_000 });
    expect(await preview.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth)).toBeGreaterThan(500);

    await choose(page, 'Class 5');
    await choose(page, /^Government \/ Council/);
    await page.getByRole('button', { name: 'Tomorrow' }).click();

    const ticket = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/v1/uploads'));
    const puts: Buffer[] = [];
    await page.route('**/local-uploads/**', async (route) => {
      if (route.request().method() === 'PUT') puts.push(route.request().postDataBuffer() ?? Buffer.alloc(0));
      await route.continue();
    });
    await page.getByRole('button', { name: 'Check this circular' }).click();
    const body = (await ticket).postDataJSON();
    expect(body.original).toMatchObject({ contentType: 'application/pdf', sizeBytes: pdf.byteLength, pageCount: 1 });
    expect(body.renders).toHaveLength(1);
    expect(body.renders[0]).toEqual({ page: 1, sizeBytes: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(body.renders[0].sizeBytes).toBeGreaterThan(1000);

    await expect(page).toHaveURL(/\/check\/ver_[A-Za-z0-9_-]{22}$/);
    await expect(page.getByTestId('result-view')).toBeVisible({ timeout: 90_000 });
    // The original PDF and a real PNG went to the upload targets.
    expect(puts.some((b) => b.subarray(0, 5).toString('latin1') === '%PDF-')).toBe(true);
    expect(puts.some((b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])))).toBe(true);
    // The PDF's own text layer carries the reconstructed Fixture A text: MATCH for class 5 tomorrow.
    await expect(page.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'MATCH');
    await expect(page.getByTestId('sample-ribbon')).toHaveCount(0);
    // The backend stored exactly this PDF as the original (same SHA-256 as the declared and the local file).
    const id = page.url().split('/').pop()!;
    const resource = await (await page.request.get(`/v1/verifications/${id}`)).json();
    const sha = createHash('sha256').update(pdf).digest('hex');
    expect(body.original.sha256).toBe(sha);
    expect(resource.document).toMatchObject({ sha256: sha, mimeType: 'application/pdf', pages: 1 });
  });
});

test.describe('J-3 Waiting', () => {
  test('four-step timeline, offline retry, polling stops on the terminal state, delete my upload (DELETE then 404)', async ({ page }) => {
    // Status reads fail at first (offline): the page keeps the timeline and says it will keep trying.
    let offline = true;
    await page.route('**/v1/verifications/*/status', (route) => (offline ? route.abort('internetdisconnected') : route.continue()));
    await page.goto('/check');
    await page.getByRole('button', { name: 'Run this sample: Sample 1: a cold-wave timing order' }).click();
    await expect(page).toHaveURL(/\/check\/ver_[A-Za-z0-9_-]{22}$/);
    const id = page.url().split('/').pop()!;

    const steps = page.getByRole('list', { name: 'Steps' }).getByRole('listitem');
    await expect(steps).toHaveCount(4);
    await expect(steps).toHaveText([/^Uploading/, /^Reading the document/, /^Understanding the details/, /^Comparing with saved orders/]);
    await expect(page.locator('p[aria-live="polite"]')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('We could not reach the service.');
    await expect(page.getByRole('alert')).toContainText('We will keep trying to get the status of your check.');

    // Back online: the same check finishes; nothing was created again.
    const creates: string[] = [];
    page.on('request', (r) => r.method() === 'POST' && creates.push(r.url()));
    offline = false;
    await expect(page.getByTestId('result-view')).toBeVisible({ timeout: 90_000 });
    expect(creates).toHaveLength(0);
    expect(page.url()).toContain(id);

    // Polling has stopped: no status request over two slow intervals (2 x 3 s).
    const seen = countStatusRequests(page);
    await page.waitForTimeout(6_500);
    expect(seen.n).toBe(0);

    await page.getByRole('button', { name: 'Delete my upload now' }).click();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(page.getByText('Your upload and this check were deleted.')).toBeVisible();
    const after = await page.request.get(`/v1/verifications/${id}/status`);
    expect(after.status()).toBe(404);
  });
});

test.describe('J-4 MATCH', () => {
  test('sample of Fixture A: MATCH, "classes begin after 09:30", open-ended and assumed-start warnings, official link, no closure wording', async ({ page }) => {
    await runSample(page, 'Sample 1: a cold-wave timing order');
    await expect(page.getByTestId('sample-ribbon')).toBeVisible();
    const banner = page.getByTestId('verdict-banner');
    await expect(banner).toHaveAttribute('data-verdict', 'MATCH');
    await expect(banner).toContainText('Matches an official order we have saved');
    const matched = page.getByRole('region', { name: 'The official order we compared with' });
    await expect(matched).toContainText('classes begin after 09:30');
    await expect(matched).not.toContainText(/\bat 09:30/);
    const warnings = page.getByRole('region', { name: 'Things to keep in mind' });
    await expect(warnings).toContainText('The order does not state an end date. It stays in force until a newer order says otherwise.');
    await expect(warnings).toContainText('The order does not state when it takes effect; we used its issue date.');
    const link = matched.getByRole('link', { name: 'Official page (opens in a new tab)' }).first();
    await expect(link).toHaveAttribute('href', /^https:\/\//);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(page.getByText("This result does not determine the school's operating status.")).toBeVisible();
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-5 CONFLICT', () => {
  test('sample with AFTER 10:00: CONFLICT, the differing row highlighted, both values shown', async ({ page }) => {
    await runSample(page, 'Sample 2: the same order with a different time');
    await expect(page.getByTestId('sample-ribbon')).toBeVisible();
    const banner = page.getByTestId('verdict-banner');
    await expect(banner).toHaveAttribute('data-verdict', 'CONFLICT');
    await expect(banner).toContainText('Differs on: Start time.');
    const row = page.getByRole('region', { name: 'Your circular compared with the official order' }).locator('tr[data-differs="true"]');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Differs');
    await expect(row.getByRole('cell').nth(0)).toContainText(/^classes begin after 10:00/);
    await expect(row.getByRole('cell').nth(1)).toContainText(/^classes begin after 09:30/);
    // M6 evidence: the uploaded value opens to the words as read; the official value names the saved order.
    await row.getByRole('cell').nth(0).getByText('Where this comes from').click();
    await expect(row.getByRole('cell').nth(0)).toContainText('Read from your document, page 1: “10:00');
    await row.getByRole('cell').nth(1).getByText('Where this comes from').click();
    await expect(row.getByRole('cell').nth(1).getByRole('link', { name: /From the saved order/ })).toHaveAttribute('href', '/orders/lko-dm-20261217-timing-01');
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-7 UNVERIFIED', () => {
  test('altered-date sample: UNVERIFIED with the look-alike hint; absence proves nothing', async ({ page }) => {
    await runSample(page, 'Sample 3: the same order with a different date');
    const banner = page.getByTestId('verdict-banner');
    await expect(banner).toHaveAttribute('data-verdict', 'UNVERIFIED');
    await expect(banner).toContainText('This does not mean the circular is false.');
    await expect(page.getByRole('region', { name: 'Why' })).toContainText('Your circular looks similar to a saved order');
    await expect(page.getByRole('region', { name: 'A saved order that looks similar' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'What our saved orders say for your date' })).toContainText("This result does not determine the school's operating status.");
    await expectNoForbiddenWording(page);
  });

  test('Fixture B checked for 2023-01-11: "no saved order is in force for that date"', async ({ page }) => {
    await runSample(page, 'Sample 4: an older order, checked for a later date');
    await expect(page.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'UNVERIFIED');
    await expect(page.getByRole('region', { name: 'Why' })).toContainText('No saved order is in force for the date you chose.');
    await expect(page.getByRole('region', { name: 'Your selection' })).toContainText('11 Jan 2023');
    await expect(page.getByTestId('verdict-banner')).toContainText('This does not mean the circular is false.');
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-6 SUPERSEDED', () => {
  test('synthetic demo sample: a newer order applies; both orders shown, labelled synthetic, with the stated relation', async ({ page }) => {
    await runSample(page, 'Sample 5: a demo order that a newer demo order replaces');
    await expect(page.getByTestId('sample-ribbon')).toBeVisible();
    const banner = page.getByTestId('verdict-banner');
    await expect(banner).toHaveAttribute('data-verdict', 'SUPERSEDED');
    await expect(banner).toContainText('A newer official order applies');
    await expect(page.getByRole('region', { name: 'Why' })).toContainText('A newer order states that it replaces the order in your circular.');
    const older = page.getByRole('region', { name: 'The order in your circular' });
    const newer = page.getByRole('region', { name: 'The newer order' });
    await expect(older.locator('[data-order-id="syn-bsa-20260105-timing-01"]')).toContainText('Synthetic test order');
    await expect(newer.locator('[data-order-id="syn-bsa-20260110-timing-02"]')).toContainText('Synthetic test order');
    await expect(newer).toContainText('The newer order states that it replaces the older one.');
    await expect(page.getByText("This result does not determine the school's operating status.")).toBeVisible();
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-8 REVIEW_REQUIRED', () => {
  test('blurred sample: could not read clearly, the reason in plain words, retake tips and upload again', async ({ page }) => {
    await runSample(page, 'Sample 8: a blurred photo');
    const banner = page.getByTestId('verdict-banner');
    await expect(banner).toHaveAttribute('data-verdict', 'REVIEW_REQUIRED');
    await expect(banner).toContainText('We could not read this clearly enough');
    await expect(page.locator('[data-reason="REVIEW_OCR_LOW_CONFIDENCE"]')).toBeVisible();
    await expect(page.getByText('Tips for a clearer photo')).toBeVisible();
    await page.getByRole('link', { name: 'Upload again' }).click();
    await expect(page).toHaveURL(/\/check$/);
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-8 REVIEW_REQUIRED: assisted correction', () => {
  test('sample without its date: the parent types the date; an assisted result appears beside the unchanged one', async ({ page }) => {
    await runSample(page, 'Sample 7: an order with its date left out');
    await expect(page.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'REVIEW_REQUIRED');
    await expect(page.locator('[data-reason="REVIEW_MISSING_ISSUE_DATE"]')).toBeVisible();
    const box = page.getByTestId('assisted-review');
    await expect(box).toContainText('No one reviews or approves what you type');
    await box.getByLabel('Issue date, as printed on your copy').fill('2026-12-17');
    await box.getByRole('button', { name: 'Check again with what I typed' }).click();
    await expect(box.getByTestId('assisted-banner')).toHaveAttribute('data-verdict', 'MATCH');
    await expect(box.locator('tr[data-field="issueDate"]')).toContainText('Used only to find the saved order.');
    await expect(box.locator('[data-warning="W_USER_ENTERED_VALUE_USED"]')).toBeVisible();
    await expect(page.getByTestId('verdict-banner')).toHaveAttribute('data-verdict', 'REVIEW_REQUIRED');
    await page.reload();
    await expect(page.getByTestId('assisted-banner')).toHaveAttribute('data-verdict', 'MATCH');
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-9 NOT_APPLICABLE', () => {
  test('Fixture B checked for Class 10: the order is for other classes, and what it covers is shown', async ({ page }) => {
    await runSample(page, 'Sample 6: an order checked for a class it does not cover');
    const banner = page.getByTestId('verdict-banner');
    await expect(banner).toHaveAttribute('data-verdict', 'NOT_APPLICABLE');
    await expect(page.getByRole('region', { name: 'Why' })).toContainText('The order is for other classes.');
    await expect(page.getByRole('region', { name: 'The official order we compared with' })).toContainText('Class 1 to Class 8');
    await expectNoForbiddenWording(page);
  });
});

test.describe('J-10 Browse saved orders', () => {
  test('the list, then one order: what it says, its relations and where it comes from; leads kept apart', async ({ page }) => {
    await page.goto('/orders');
    const list = page.getByRole('list', { name: 'Saved orders' });
    await expect(list.locator('[data-order-id]')).toHaveCount(4);
    await expect(page.getByText('Reported in the news or listed on the district site, not yet checked by us')).toBeVisible();
    await list.getByRole('link', { name: 'DM Order Regarding Schools time (17-12-2026)' }).click();
    await expect(page).toHaveURL(/\/orders\/lko-dm-20261217-timing-01$/);
    await expect(page.getByRole('heading', { level: 1, name: 'DM Order Regarding Schools time (17-12-2026)' })).toBeVisible();
    const prov = page.getByRole('region', { name: 'Where this order comes from' });
    await expect(prov).toContainText('Checked by the project owner against the original');
    await expect(prov).toContainText('This project has not saved a copy of the original file.');
    await expect(page.getByRole('region', { name: 'How this order relates to others' })).toContainText('We have not recorded any relation');
    await expectNoForbiddenWording(page);
    await page.goto('/orders/syn-bsa-20260105-timing-01');
    await expect(page.getByRole('region', { name: 'What the order says' })).toContainText('Synthetic test order');
    await expect(page.getByRole('region', { name: 'How this order relates to others' })).toContainText('Another saved order replaces this one:');
    await page.getByRole('link', { name: 'All saved orders' }).click();
    await expect(page).toHaveURL(/\/orders$/);
  });
});

test.describe('About and privacy', () => {
  test('footer links: how it works with the AI-tool disclosure, and privacy with the disclaimer', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'How AI is used' }).click();
    await expect(page).toHaveURL(/\/about#ai$/);
    await expect(page.locator('#ai')).toContainText('No AI model decides anything here.');
    await expect(page.locator('#ai')).toContainText('AI coding assistant');
    await expectNoForbiddenWording(page);
    await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Privacy' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy and disclaimer' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText("it does not determine the school's operating status");
    await expectNoForbiddenWording(page);
  });
});

test.describe('EN ⇄ HI', () => {
  test('switch to Hindi, run a sample, read the result in Hindi, reload keeps Hindi, switch back', async ({ page }) => {
    const hiForbidden = (JSON.parse(readFileSync(join(ROOT, 'tests/lint/forbidden.hi.json'), 'utf8')) as { phrases: string[] }).phrases;
    await page.goto('/check');
    await page.getByRole('group', { name: 'Language' }).getByRole('button', { name: 'हिन्दी' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
    await page.getByRole('button', { name: 'यह नमूना चलाएँ: नमूना 1: शीतलहर के कारण समय का आदेश' }).click();
    await expect(page.getByTestId('result-view')).toBeVisible({ timeout: 90_000 });
    const banner = page.getByTestId('verdict-banner');
    await expect(banner).toHaveAttribute('data-verdict', 'MATCH');
    await expect(banner).toContainText('हमारे सहेजे गए सरकारी आदेश से मेल खाता है');
    await expect(page.getByText('यह परिणाम यह तय नहीं करता कि स्कूल चल रहा है या नहीं।')).toBeVisible();
    await expect(page.getByRole('region', { name: 'जिस सरकारी आदेश से हमने तुलना की' })).toContainText('कक्षाएँ 09:30 बजे के बाद शुरू');
    const text = await page.locator('body').innerText();
    for (const p of hiForbidden) expect(text, p).not.toContain(p);
    await expectNoForbiddenWording(page);
    await page.reload();
    await expect(page.getByTestId('verdict-banner')).toContainText('हमारे सहेजे गए सरकारी आदेश से मेल खाता है');
    await page.getByRole('group', { name: 'भाषा' }).getByRole('button', { name: 'English' }).click();
    await expect(page.getByTestId('verdict-banner')).toContainText('Matches an official order we have saved');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

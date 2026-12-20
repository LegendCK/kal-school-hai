// M6 slice 4: `/about` (FRONTEND 4.5, AI-tool disclosure `#ai`) and `/privacy` (4.6). No network: the stub answers the
// header's index-status request only.
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import common from '../locales/en/common.json';
import pageCopy from '../locales/en/result.json';
import { renderApp } from '../test-utils.js';
import { FORBIDDEN } from '../../../../tests/lint/forbidden.js';

afterEach(cleanup);
const en = { ...common, ...pageCopy };
const main = () => screen.getByRole('main').textContent ?? '';
const clean = () => {
  for (const re of [...FORBIDDEN, /\blive\b/i]) expect(main()).not.toMatch(re);
};

describe('about page', () => {
  it('explains the method, the six results, why not found is not false, the limits, and the standing sentences', async () => {
    renderApp('/about');
    await screen.findByRole('heading', { level: 1, name: en.page.about });
    for (const k of ['whatTitle', 'savedTitle', 'outcomesTitle', 'notFoundTitle', 'limitsTitle', 'aiTitle'] as const) {
      expect(screen.getByRole('heading', { level: 2, name: en.about[k] })).toBeTruthy();
    }
    for (const v of ['MATCH', 'CONFLICT', 'SUPERSEDED', 'UNVERIFIED', 'REVIEW_REQUIRED', 'NOT_APPLICABLE'] as const) {
      const row = document.querySelector(`[data-verdict="${v}"]`)!;
      expect(row.textContent).toContain(en.verdict[v].title);
      expect(row.textContent).toContain(en.about.outcomes[v]);
    }
    expect(main()).toContain(en.notice.operatingStatus);
    expect(main()).toContain(en.notice.outOfDate);
    expect(main()).toContain('This prototype uses free, open-source OCR by default.');
    clean();
  });

  it('#ai: the AI-tool disclosure, that no AI model decides, and the repository link opening safely', async () => {
    renderApp('/about#ai');
    await screen.findByRole('heading', { level: 1, name: en.page.about });
    const ai = document.getElementById('ai')!;
    expect(ai.textContent).toContain(en.about.ai1);
    expect(ai.textContent).toContain(en.about.ai3);
    expect(ai.textContent).toMatch(/AI coding assistant/);
    const repo = within(ai).getByRole('link', { name: en.about.repo });
    expect(repo.getAttribute('href')).toBe('https://github.com/LegendCK/kal-school-hai');
    expect(repo.getAttribute('rel')).toBe('noopener noreferrer');
    // No paid-service claims (FRONTEND 12 "Cost transparency").
    expect(main()).not.toMatch(/Textract|Bedrock|Rekognition/);
  });
});

describe('privacy page', () => {
  it('what is kept, what is never asked for, how long, deletion, logs and the disclaimer; local behaviour said apart', async () => {
    renderApp('/privacy');
    await screen.findByRole('heading', { level: 1, name: en.page.privacy });
    for (const s of en.privacyPage.store) expect(main()).toContain(s);
    for (const k of ['not', 'howLong1', 'howLong2', 'delete', 'logs', 'disclaimer'] as const) expect(main()).toContain(en.privacyPage[k]);
    expect(main()).toContain('7 days');
    expect(main()).toMatch(/erased when that server stops/);
    expect(main()).toMatch(/Amazon S3 and the result in Amazon DynamoDB, in the AWS Mumbai Region/);
    expect(screen.getByRole('link', { name: en.privacyPage.contact }).getAttribute('href')).toBe('https://github.com/LegendCK/kal-school-hai/issues');
    clean();
  });
});

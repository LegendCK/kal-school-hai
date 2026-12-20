// M6 slice 3: the assisted correction on REVIEW_REQUIRED results (BACKEND 6.11). The real local backend runs the check
// (scripted page text without a date) and the corrections, with the real engine. No network.
import { randomUUID } from 'node:crypto';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';
import { AppProviders } from '../../App.js';
import { createApiClient, type FetchLike } from '../../api/client.js';
import { createI18n } from '../../i18n.js';
import common from '../../locales/en/common.json';
import pageCopy from '../../locales/en/result.json';
import { ResultPage } from '../../pages/ResultPage.js';
import { FORBIDDEN } from '../../../../../tests/lint/forbidden.js';
import { ORDER_LINES, setup } from '../../../../../tests/m4/helpers.js';

afterEach(cleanup);

const en = { ...common, ...pageCopy };
type Local = Awaited<ReturnType<typeof setup>>;

async function run(lines: string[]) {
  const local = await setup();
  local.scripted.state.lines = lines;
  const v = (await local.verifyNow({})) as Record<string, any>;
  expect(v.status).toBe('COMPLETE');
  return { local, v };
}

function renderResult(local: Local, id: string, override?: (method: string, path: string) => Response | null) {
  const posts: unknown[] = [];
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input, 'http://127.0.0.1');
    const method = init.method ?? 'GET';
    const o = override?.(method, url.pathname);
    if (o) return o;
    const body = typeof init.body === 'string' ? new TextEncoder().encode(init.body) : null;
    if (method === 'POST') posts.push(JSON.parse(init.body as string));
    const r = await local.app.handle({ method, path: url.pathname, query: url.searchParams, body, ip: '127.0.0.1', requestId: randomUUID() });
    return new Response(r.body === null ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', ...r.headers } });
  };
  render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/check/${id}`]}>
        <Routes>
          <Route path="/check/:verificationId" element={<ResultPage services={{ timing: { fastMs: 20, slowMs: 20 } }} />} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
  return { posts };
}

const box = () => screen.findByTestId('assisted-review');
const NO_ADMIN = /\b(admin|administrator|moderator|our team|staff|we will review|will be reviewed|someone will|a person will|reviewer)\b/i;

describe('assisted correction', () => {
  it('missing issue date: the parent types it; the same rules run again; the assisted MATCH sits beside the unchanged result', async () => {
    const { local, v } = await run(ORDER_LINES({ date: null }));
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    expect(v.result.reasonCodes).toContain('REVIEW_MISSING_ISSUE_DATE');
    const { posts } = renderResult(local, v.verificationId);
    const section = await box();
    expect(section.textContent).toContain(en.assisted.how);
    expect(section.textContent).toContain(en.assisted.noGuess);
    // Only the unread field is offered; no name, note or contact field exists.
    expect(section.querySelectorAll('input, textarea, select')).toHaveLength(1);
    expect(within(section).queryByLabelText(en.assisted.orderNumberLabel)).toBeNull();
    const date = within(section).getByLabelText(en.assisted.issueDateLabel) as HTMLInputElement;
    expect(date.type).toBe('date');

    await userEvent.click(within(section).getByRole('button', { name: en.assisted.submit }));
    expect(within(section).getByRole('alert').textContent).toBe(en.assisted.empty);
    expect(posts).toHaveLength(0);

    await userEvent.type(date, '2026-12-17');
    await userEvent.click(within(section).getByRole('button', { name: en.assisted.submit }));
    const assisted = await within(section).findByTestId('assisted-banner');
    expect(posts).toEqual([{ field: 'issueDate', value: '2026-12-17' }]);
    expect(assisted.getAttribute('data-verdict')).toBe('MATCH');
    expect(assisted.textContent).toContain(en.assisted.resultTitle);
    expect(section.querySelector('[data-warning="W_USER_ENTERED_VALUE_USED"]')!.textContent).toBe(en.reason.W_USER_ENTERED_VALUE_USED);
    const row = section.querySelector('tr[data-field="issueDate"]')!;
    expect(row.getAttribute('data-outcome')).toBe('USED');
    expect(row.textContent).toContain(en.assisted.notRead);
    expect(row.textContent).toContain('17 Dec 2026');
    expect(row.textContent).toContain(en.assisted.outcome.USED);
    expect(section.textContent).toContain(en.assisted.resultNote);
    await waitFor(() => expect(section.querySelector('[data-order-id="lko-dm-20261217-timing-01"]')).toBeTruthy());
    // The OCR-only result above is unchanged.
    expect(screen.getByTestId('verdict-banner').getAttribute('data-verdict')).toBe('REVIEW_REQUIRED');
    for (const re of [...FORBIDDEN, /\blive\b/i, NO_ADMIN]) expect(document.body.textContent).not.toMatch(re);
  });

  it('a typed date that finds no saved order gives no definite result, and the page says what was done with it', async () => {
    const { local, v } = await run(ORDER_LINES({ date: null }));
    renderResult(local, v.verificationId);
    const section = await box();
    await userEvent.type(within(section).getByLabelText(en.assisted.issueDateLabel), '2026-12-18');
    await userEvent.click(within(section).getByRole('button', { name: en.assisted.submit }));
    const assisted = await within(section).findByTestId('assisted-banner');
    expect(['UNVERIFIED', 'REVIEW_REQUIRED']).toContain(assisted.getAttribute('data-verdict'));
    expect(screen.getByTestId('verdict-banner').getAttribute('data-verdict')).toBe('REVIEW_REQUIRED');
  });

  it('after a reload the earlier entry and assisted result are shown again', async () => {
    const { local, v } = await run(ORDER_LINES({ date: null }));
    await local.call('POST', `/v1/verifications/${v.verificationId}/corrections`, { field: 'issueDate', value: '2026-12-17' });
    renderResult(local, v.verificationId);
    const section = await box();
    expect((await within(section).findByTestId('assisted-banner')).getAttribute('data-verdict')).toBe('MATCH');
  });

  it('an API refusal (rate limit) is shown in words, and the typed value is kept', async () => {
    const { local, v } = await run(ORDER_LINES({ date: null }));
    renderResult(local, v.verificationId, (m) =>
      m === 'POST' ? new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'x', requestId: 'r' } }), { status: 429, headers: { 'retry-after': '60' } }) : null,
    );
    const section = await box();
    const date = within(section).getByLabelText(en.assisted.issueDateLabel) as HTMLInputElement;
    await userEvent.type(date, '2026-12-17');
    await userEvent.click(within(section).getByRole('button', { name: en.assisted.submit }));
    expect((await within(section).findByRole('alert')).textContent).toBe(en.error.RATE_LIMITED);
    expect(date.value).toBe('2026-12-17');
  });

  it('is not offered when the date and reference number were read (MATCH, or a low-confidence read)', async () => {
    const { local, v } = await run(ORDER_LINES());
    expect(v.result.verdict).toBe('MATCH');
    renderResult(local, v.verificationId);
    await screen.findByTestId('verdict-banner');
    expect(screen.queryByTestId('assisted-review')).toBeNull();
    cleanup();
    const low = await setup();
    low.scripted.state.confidence = 30;
    const w = (await low.verifyNow({})) as Record<string, any>;
    expect(w.result.verdict).toBe('REVIEW_REQUIRED');
    renderResult(low, w.verificationId);
    await screen.findByTestId('verdict-banner');
    expect(screen.queryByTestId('assisted-review')).toBeNull();
  });

  it('the copy never suggests that anyone reviews the entry or the upload', () => {
    const all = JSON.stringify({ assisted: en.assisted, reason: en.reason, verdict: en.verdict });
    expect(all).not.toMatch(NO_ADMIN);
    expect(all).not.toMatch(/entered by a person/i);
  });
});

// M6 slice 2: the evidence panel on the result page (FRONTEND 4.3 items 4, 5, 8). Results come from the real engine on
// the local backend (createLocalApp, in-memory adapters, scripted page text, the saved corpus plus the synthetic demo
// orders). No network is used.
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
const A = 'lko-dm-20261217-timing-01';
type Local = Awaited<ReturnType<typeof setup>>;

async function run(lines: string[]) {
  const local = await setup();
  local.scripted.state.lines = lines;
  const v = (await local.verifyNow({})) as Record<string, any>;
  expect(v.status).toBe('COMPLETE');
  return { local, v };
}

function renderResult(local: Local, id: string) {
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input, 'http://127.0.0.1');
    const r = await local.app.handle({ method: init.method ?? 'GET', path: url.pathname, query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
    return new Response(r.body === null ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/check/${id}`]}>
        <Routes>
          <Route path="/check/:verificationId" element={<ResultPage services={{ timing: { fastMs: 20, slowMs: 20 } }} />} />
          <Route path="/orders/:orderId" element={<p data-testid="order-route">order</p>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
}

const ordersLoaded = () => waitFor(() => expect(screen.queryByText(en.result.ordersLoading)).toBeNull());

describe('evidence on the result page', () => {
  it('CONFLICT: each differing cell says where its value comes from: the quote as read, and the saved order', async () => {
    const { local, v } = await run(ORDER_LINES({ time: 'प्रातः 10:00 बजे के पश्चात ही' }));
    expect(v.result.verdict).toBe('CONFLICT');
    renderResult(local, v.verificationId);
    await screen.findByTestId('verdict-banner');
    await ordersLoaded();
    const row = within(screen.getByRole('region', { name: en.result.compareTitle })).getAllByRole('row').find((r) => r.getAttribute('data-differs') === 'true')!;
    const [yours, official] = within(row).getAllByRole('cell');
    const d = v.result.diffs[0];
    const upEv = v.result.evidence.find((e: any) => e.evidenceId === d.uploadedEvidenceId);
    expect(yours!.querySelector(`[data-evidence="${d.uploadedEvidenceId}"]`)!.textContent).toContain(`“${upEv.quote}”`);
    expect(yours!.textContent).toMatch(/Read from your document, page 1/);
    const off = official!.querySelector(`[data-evidence="${d.officialEvidenceId}"]`)!;
    expect(off.textContent).toContain('Recorded in the saved order: Start time.');
    expect(within(off as HTMLElement).getByRole('link').getAttribute('href')).toBe(`/orders/${A}`);
    // Collapsed by default; opening it is a native disclosure.
    expect((off as HTMLDetailsElement).open).toBe(false);
    await userEvent.click(within(off as HTMLElement).getByText(en.evidence.show));
    expect((off as HTMLDetailsElement).open).toBe(true);
  });

  it('lists the sources compared with: official links open safely, the missing saved copy is said, detail page linked', async () => {
    const { local, v } = await run(ORDER_LINES());
    expect(v.result.verdict).toBe('MATCH');
    renderResult(local, v.verificationId);
    await screen.findByTestId('verdict-banner');
    await ordersLoaded();
    const sources = screen.getByRole('region', { name: en.evidence.sourcesTitle });
    const item = sources.querySelector(`[data-source-order="${A}"]`) as HTMLElement;
    expect(item.textContent).toContain('DM Order Regarding Schools time (17-12-2026)');
    expect(item.textContent).toContain(en.evidence.noSavedCopy);
    for (const name of [en.order.officialPage, en.evidence.originalFile]) {
      const a = within(item).getByRole('link', { name });
      expect(a.getAttribute('href')).toMatch(/^https:\/\//);
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    await userEvent.click(within(item).getByRole('link', { name: en.evidence.orderDetails }));
    expect(await screen.findByTestId('order-route')).toBeTruthy();
  });

  it('"How we decided": collapsed; every trace entry in order with its rule name, outcome and detail', async () => {
    const { local, v } = await run(ORDER_LINES());
    renderResult(local, v.verificationId);
    await screen.findByTestId('verdict-banner');
    const box = screen.getByTestId('how-we-decided') as HTMLDetailsElement;
    expect(box.open).toBe(false);
    const items = box.querySelectorAll('li[data-rule]');
    expect([...items].map((li) => li.getAttribute('data-rule'))).toEqual(v.result.trace.map((r: any) => r.ruleId));
    const g1 = [...items].find((li) => li.getAttribute('data-rule') === 'G-1')!;
    expect(g1.textContent).toContain(`G-1 ${en.rule['G-1']}: ${en.trace.outcome.PASS}`);
    expect(box.textContent).toContain(en.trace.intro);
    for (const re of [...FORBIDDEN, /\blive\b/i]) expect(document.body.textContent).not.toMatch(re);
  });

  it('every rule the engine and the assisted review can write has a plain-language name', () => {
    const ids = ['G-1', 'G-2', 'G-3', 'G-4', 'G-5a', 'G-5b', 'G-5c', 'G-5d', 'G-6', 'G-7', 'G-8', 'G-9', 'G-10', 'S-1', 'S-2', 'S-3', 'A-0', 'A-1', 'A-2', 'A-3', 'A-4', 'C-1', 'C-2', 'C-4', 'C-5', 'C-6', 'T-1', 'T-2', 'T-3', 'R-1', 'R-2', 'R-3', 'R-4', 'R-5', 'R-6', 'R-7', 'E-1', 'E-2', 'U-1', 'U-2', 'U-4', 'H-0', 'H-1', 'H-2'];
    for (const id of ids) expect((en.rule as Record<string, string>)[id], id).toBeTruthy();
  });
});

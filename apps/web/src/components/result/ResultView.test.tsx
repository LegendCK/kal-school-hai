// M5 slice 6: result view for all six verdicts (FRONTEND 4.3, 7, 10, 12; journeys J-4..J-9). MATCH, CONFLICT,
// UNVERIFIED and REVIEW_REQUIRED come from the real engine through the local backend (createLocalApp, in-memory
// adapters, scripted page text). The saved corpus has no successor relation or out-of-scope order, so SUPERSEDED and
// NOT_APPLICABLE are a real result with only the verdict fields changed (marked below). No network is used.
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
import { fieldValueLabel, formatDate, timeLabel, timingLabel } from '../../lib/format.js';
import { FORBIDDEN } from '../../../../../tests/lint/forbidden.js';
import { ORDER_LINES, setup } from '../../../../../tests/m4/helpers.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLES } from '../../samples/samples.js';
import { ROOT } from '../../../../../tests/helpers.js';

afterEach(cleanup);

const en = { ...common, ...pageCopy };
const MATCHED = 'lko-dm-20261217-timing-01';
const OTHER = 'lko-bsa-20230101-timing-01';
type Local = Awaited<ReturnType<typeof setup>>;
type Body = Record<string, any>;

interface Hooks {
  /** Changes the full resource before the page sees it. */
  verification?: (b: Body) => Body;
  /** Replaces the orders response (status and body). */
  orders?: () => Response | Promise<Response>;
  /** Replaces the full-resource response. */
  resource?: (n: number) => Response | Promise<Response> | null;
}

/** Runs one check to the end on the local backend with the given page text and query. */
async function check(local: Local, lines = ORDER_LINES(), query: Record<string, unknown> = {}) {
  local.scripted.state.lines = lines;
  const v = await local.verifyNow({ query });
  expect(v.status).toBe('COMPLETE');
  return v as Body;
}

function renderResult(local: Local, id: string, hooks: Hooks = {}) {
  const calls: string[] = [];
  let resourceCalls = 0;
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input, 'http://127.0.0.1');
    const method = init.method ?? 'GET';
    calls.push(`${method} ${url.pathname}`);
    if (url.pathname.endsWith('/orders') && hooks.orders) return hooks.orders();
    if (method === 'GET' && url.pathname === `/v1/verifications/${id}`) {
      const custom = hooks.resource?.(++resourceCalls);
      if (custom) return custom;
    }
    const r = await local.app.handle({ method, path: url.pathname, query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
    if (r.status === 204 || r.body === null) return new Response(null, { status: r.status });
    let body = r.body as Body;
    if (method === 'GET' && url.pathname === `/v1/verifications/${id}` && hooks.verification) body = hooks.verification(structuredClone(body));
    return new Response(JSON.stringify(body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={queryClient}>
      <MemoryRouter initialEntries={[`/check/${id}`]}>
        <Routes>
          <Route path="/check/:verificationId" element={<ResultPage services={{ timing: { fastMs: 20, slowMs: 20 } }} />} />
          <Route path="/check" element={<p data-testid="check-route">check</p>} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
  return { calls };
}

const banner = async () => screen.findByTestId('verdict-banner');
const section = (name: string) => screen.getByRole('region', { name });
const ordersLoaded = () => waitFor(() => expect(screen.queryByText(en.result.ordersLoading)).toBeNull());
const text = () => document.body.textContent ?? '';

function standingChecks() {
  // FRONTEND 10.3, 10.4, 10.7 and 7: on every result.
  expect(section(en.result.warningsTitle).textContent).toContain(en.reason.W_SCHOOL_NOTICE_NOT_COVERED);
  expect(text()).toContain(en.notice.operatingStatus);
  expect(text()).toContain(en.notice.outOfDate);
  for (const re of [...FORBIDDEN, /\blive\b/i]) expect(text()).not.toMatch(re);
  expect(screen.queryByRole('button', { name: /share/i })).toBeNull();
}

describe('display formatting (FRONTEND 12)', () => {
  const i18n = createI18n();
  i18n.addResourceBundle('en', 'common', pageCopy, true, false);
  const t = i18n.t;
  it('keeps AFTER and AT_OR_AFTER distinct and never prints "at" for AFTER', () => {
    expect(timeLabel(t, 'start', { op: 'AFTER', time: '09:30' })).toBe('classes begin after 09:30');
    expect(timeLabel(t, 'start', { op: 'AT_OR_AFTER', time: '09:30' })).toBe('classes begin at or after 09:30');
    expect(timingLabel(t, { op: 'AT', time: '10:00' }, { op: 'AT', time: '14:00' })).toBe('10:00 to 14:00');
    expect(timingLabel(t, { op: 'AFTER', time: '09:30' }, null)).toBe('classes begin after 09:30');
  });
  it('shows "not stated" for a null value and "could not be shown" for a malformed one, never a guess', () => {
    expect(formatDate('2026-12-21')).toBe('21 Dec 2026');
    expect(formatDate('21.12.2026')).toBeNull();
    expect(fieldValueLabel(t, 'issueDate', null)).toBe(en.result.notStated);
    expect(fieldValueLabel(t, 'issueDate', 'yesterday')).toBe(en.result.unknownValue);
    expect(fieldValueLabel(t, 'classRange', { lo: 9, hi: 2 })).toBe(en.result.unknownValue);
    expect(fieldValueLabel(t, 'schoolStart', { op: 'SOON', time: '09:30' })).toBe(en.result.unknownValue);
    expect(fieldValueLabel(t, 'classRange', { lo: 0, hi: 12 })).toBe('Pre-primary / Nursery to Class 12');
  });
});

describe('result view: verdicts from the real engine', () => {
  it('MATCH (J-4): green banner, reasons, selection, the matched order with source link, applicable orders, warnings', async () => {
    const local = await setup();
    const v = await check(local);
    expect(v.result.verdict).toBe('MATCH');
    const { calls } = renderResult(local, v.verificationId);
    const b = await banner();
    expect(b.getAttribute('data-verdict')).toBe('MATCH');
    expect(b.textContent).toContain(en.verdict.MATCH.title);
    expect(b.textContent).toContain(en.verdict.MATCH.meaning);
    expect(b.textContent).toContain(en.verdict.MATCH.notMeaning);
    expect(section(en.result.whyTitle).textContent).toContain(en.reason.MATCH_EXACT);
    const sel = section(en.result.selectionTitle).textContent;
    expect(sel).toContain('Class 5');
    expect(sel).toContain('Government / Council');
    expect(sel).toContain('19 Dec 2026');
    await ordersLoaded();
    const matched = section(en.result.matchedTitle);
    expect(matched.querySelector(`[data-order-id="${MATCHED}"]`)).toBeTruthy();
    expect(matched.textContent).toContain('District Magistrate, Lucknow');
    expect(matched.textContent).toContain('classes begin after 09:30');
    expect(matched.textContent).not.toMatch(/\bat 09:30/);
    // FX-T03: nowhere on the rendered result does the AFTER 09:30 constraint read as "at" or "from" 09:30.
    expect(document.body.textContent).toContain('after 09:30');
    expect(document.body.textContent).not.toMatch(/\b(at|from) 09:30/);
    expect(matched.textContent).toContain(en.order.endsNotStated);
    const link = within(matched).getAllByRole('link', { name: en.order.officialPage })[0]!;
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('href')).toMatch(/^https:\/\//);
    const applicable = section(en.result.applicableTitle);
    expect(applicable.querySelector(`[data-order-id="${MATCHED}"]`)).toBeTruthy();
    expect(applicable.textContent).toContain(en.notice.notRanked);
    expect(section(en.result.readTitle).textContent).toContain(en.result.readNoteMatch);
    expect(screen.queryByRole('region', { name: en.result.compareTitle })).toBeNull();
    standingChecks();
    expect(screen.queryByTestId('sample-ribbon')).toBeNull(); // a real upload is never labelled a sample
    // Polling stopped at the terminal status; the full resource and the orders were each fetched once.
    const statusCalls = calls.filter((c) => c.endsWith('/status')).length;
    await new Promise((r) => setTimeout(r, 120));
    expect(calls.filter((c) => c.endsWith('/status')).length).toBe(statusCalls);
    expect(calls.filter((c) => c === `GET /v1/verifications/${v.verificationId}`)).toHaveLength(1);
    expect(calls.filter((c) => c.endsWith('/orders'))).toHaveLength(1);
  });

  it('CONFLICT (J-5): names the differing field and shows both values row by row, highlighted by text too', async () => {
    const local = await setup();
    const v = await check(local, ORDER_LINES({ time: 'प्रातः 10:00 बजे के पश्चात ही' }));
    expect(v.result.verdict).toBe('CONFLICT');
    renderResult(local, v.verificationId);
    const b = await banner();
    expect(b.textContent).toContain(en.verdict.CONFLICT.title);
    expect(b.textContent).toContain('Differs on: Start time.');
    const table = section(en.result.compareTitle);
    const row = within(table).getAllByRole('row').find((r) => r.getAttribute('data-differs') === 'true')!;
    expect(row.textContent).toContain(en.result.differs);
    expect(row.textContent).toContain('classes begin after 10:00');
    expect(row.textContent).toContain('classes begin after 09:30');
    expect(table.textContent).toContain(en.result.compareGuidance);
    await ordersLoaded();
    expect(section(en.result.matchedTitle).querySelector(`[data-order-id="${MATCHED}"]`)).toBeTruthy();
    expect(section(en.result.readTitle).textContent).toContain(en.result.readNoteUnconfirmed);
    standingChecks();
  });

  it('UNVERIFIED (J-7): says it does not mean false, shows what saved orders say for the date and the look-alike', async () => {
    const local = await setup();
    const v = await check(local, ORDER_LINES({ date: '15.12.2026' }));
    expect(v.result.verdict).toBe('UNVERIFIED');
    renderResult(local, v.verificationId);
    const b = await banner();
    expect(b.textContent).toContain(en.verdict.UNVERIFIED.title);
    expect(b.textContent).toContain('does not mean the circular is false');
    for (const c of v.result.reasonCodes) expect(section(en.result.whyTitle).textContent).toContain(en.reason[c as keyof typeof en.reason]);
    await ordersLoaded();
    const said = section(en.result.applicableTitleUnverified);
    expect(said.textContent).toContain(en.notice.operatingStatus);
    if (v.result.lookalikeOrderIds.length) expect(section(en.result.lookalikeTitle).textContent).toContain(en.result.lookalikeNote);
    expect(screen.queryByRole('region', { name: en.result.matchedTitle })).toBeNull();
    expect(section(en.result.readTitle).textContent).toContain(en.result.readNoteUnconfirmed);
    standingChecks();
  });

  it('REVIEW_REQUIRED (J-8): plain reason, retake tips and upload-again, unread fields marked, nothing shown as confirmed', async () => {
    const local = await setup();
    const v = await check(local, ORDER_LINES({ date: null }));
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    renderResult(local, v.verificationId);
    const b = await banner();
    expect(b.textContent).toContain(en.verdict.REVIEW_REQUIRED.title);
    expect(b.textContent).toContain('check the original');
    const why = section(en.result.whyTitle);
    for (const c of v.result.reasonCodes) expect(why.textContent).toContain(en.reason[c as keyof typeof en.reason]);
    expect(why.textContent).toContain(en.result.retake1);
    expect(within(why).getByRole('link', { name: en.result.uploadAgain }).getAttribute('href')).toBe('/check');
    const read = section(en.result.readTitle);
    expect(read.textContent).toContain(en.result.readNoteUnconfirmed);
    expect(within(read).queryByText(en.result.readNoteMatch)).toBeNull();
    expect(read.querySelector('[data-field="issueDate"]')!.getAttribute('data-status')).not.toBe('FOUND');
    expect(read.querySelector('[data-field="issueDate"]')!.textContent).toMatch(new RegExp(`${en.result.notFoundInDocument}|${en.result.ambiguous}`));
    expect(screen.queryByRole('region', { name: en.result.matchedTitle })).toBeNull();
    expect(screen.queryByRole('region', { name: en.result.compareTitle })).toBeNull();
    await ordersLoaded();
    standingChecks();
  });
});

describe('result view: verdicts the saved corpus cannot produce (real result, verdict fields changed)', () => {
  it('SUPERSEDED (J-6 shape): the order in the circular and the newer order are both shown', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, {
      verification: (b) => ({ ...b, result: { ...b.result, verdict: 'SUPERSEDED', reasonCodes: ['SUPERSEDED_BY_CURATOR_POLICY'], warnings: ['W_SUPERSESSION_IS_CURATOR_READING'], successorOrderId: OTHER } }),
    });
    const b = await banner();
    expect(b.getAttribute('data-verdict')).toBe('SUPERSEDED');
    expect(b.textContent).toContain(en.verdict.SUPERSEDED.title);
    await ordersLoaded();
    expect(section(en.result.olderTitle).querySelector(`[data-order-id="${MATCHED}"]`)).toBeTruthy();
    expect(section(en.result.newerTitle).querySelector(`[data-order-id="${OTHER}"]`)).toBeTruthy();
    expect(section(en.result.warningsTitle).textContent).toContain(en.reason.W_SUPERSESSION_IS_CURATOR_READING);
    standingChecks();
  });

  it('NOT_APPLICABLE (J-9 shape): says the order is not for the selection and shows what it covers', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, {
      verification: (b) => ({ ...b, result: { ...b.result, verdict: 'NOT_APPLICABLE', reasonCodes: ['NOT_APPLICABLE_CLASS'], applicableOrderIds: [] } }),
    });
    const b = await banner();
    expect(b.textContent).toContain(en.verdict.NOT_APPLICABLE.title);
    expect(section(en.result.whyTitle).textContent).toContain(en.reason.NOT_APPLICABLE_CLASS);
    await ordersLoaded();
    const covers = section(en.result.matchedTitle);
    expect(covers.textContent).toContain(en.order.classes);
    expect(covers.textContent).toContain('Pre-primary / Nursery to Class 12');
    expect(section(en.result.applicableTitle).textContent).toContain(en.result.noneApplicable);
    standingChecks();
  });
});

describe('result view: missing, malformed and unavailable data', () => {
  it('a malformed extraction hides only the read summary', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, { verification: (b) => ({ ...b, extraction: { fields: { issueDate: 'garbage' } } }) });
    expect((await banner()).getAttribute('data-verdict')).toBe('MATCH');
    expect(section(en.result.readTitle).textContent).toContain(en.result.readUnavailable);
    await ordersLoaded();
  });

  it('a COMPLETE resource without a result, or with an unknown verdict, is an error and never a verdict', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, { verification: (b) => ({ ...b, result: null }) });
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.BAD_RESPONSE);
    expect(screen.queryByTestId('verdict-banner')).toBeNull();
    cleanup();
    renderResult(local, v.verificationId, { verification: (b) => ({ ...b, result: { ...b.result, verdict: 'PROBABLY_FINE' } }) });
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.BAD_RESPONSE);
    expect(screen.queryByTestId('verdict-banner')).toBeNull();
  });

  it('when the saved orders cannot be loaded the verdict still shows, with an error and a working retry', async () => {
    const local = await setup();
    const v = await check(local);
    let fail = true;
    renderResult(local, v.verificationId, {
      orders: async () => {
        if (fail) return Promise.reject(new TypeError('Failed to fetch'));
        const r = await local.call('GET', '/v1/districts/UP-LKO/orders');
        return new Response(JSON.stringify(r.body), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    expect((await banner()).getAttribute('data-verdict')).toBe('MATCH');
    const alerts = await screen.findAllByRole('alert');
    expect(alerts[0]!.textContent).toContain(en.result.ordersError);
    expect(alerts[0]!.textContent).toContain(en.error.NETWORK);
    fail = false;
    await userEvent.click(within(alerts[0]!).getByRole('button', { name: en.check.tryAgain }));
    await waitFor(() => expect(section(en.result.matchedTitle).querySelector(`[data-order-id="${MATCHED}"]`)).toBeTruthy());
  });

  it('an order the list does not contain is shown as unavailable, not invented', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, { orders: () => new Response(JSON.stringify({ districtCode: 'UP-LKO', orders: [], knownLeads: [] }), { status: 200 }) });
    await banner();
    await ordersLoaded();
    expect(section(en.result.matchedTitle).textContent).toContain(en.result.orderMissing);
  });

  it('a failed full-resource request shows the error with a retry that loads the result', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, { resource: (n) => (n === 1 ? Promise.reject(new TypeError('Failed to fetch')) : null) });
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.NETWORK);
    await userEvent.click(screen.getByRole('button', { name: en.check.tryAgain }));
    expect((await banner()).getAttribute('data-verdict')).toBe('MATCH');
  });

  it('a result that expired between the status and the full resource shows the expired state', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, { resource: () => new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'x', requestId: 'r' } }), { status: 404 }) });
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.NOT_FOUND);
    expect(screen.getByRole('link', { name: en.progress.startNew }).getAttribute('href')).toBe('/check');
  });

  it('"Start a new check" from a result goes to /check', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId);
    await banner();
    await userEvent.click(screen.getByRole('link', { name: en.result.newCheck }));
    expect(screen.getByTestId('check-route')).toBeTruthy();
  });
});

describe('result view: samples', () => {
  it('a check of a sample file carries the persistent "Sample" ribbon above the verdict', async () => {
    const local = await setup();
    const s = SAMPLES.find((x) => x.id === 'sample-match')!;
    local.scripted.state.lines = ORDER_LINES();
    const v = (await local.verifyNow({ file: new Uint8Array(readFileSync(join(ROOT, 'apps/web/public', s.file))), query: { ...s.query } })) as Body;
    renderResult(local, v.verificationId);
    await banner();
    const ribbon = screen.getByTestId('sample-ribbon');
    expect(ribbon.getAttribute('data-sample')).toBe('sample-match');
    expect(ribbon.textContent).toBe(en.sample.ribbon);
    expect(ribbon.compareDocumentPosition(screen.getByTestId('verdict-banner')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await ordersLoaded();
  });

  it('a document summary without a hash is never treated as a sample', async () => {
    const local = await setup();
    const v = await check(local);
    renderResult(local, v.verificationId, { verification: (b) => ({ ...b, document: { ...b.document, sha256: SAMPLES[0]!.sha256.toUpperCase() } }) });
    await banner();
    expect(screen.queryByTestId('sample-ribbon')).toBeNull();
    await ordersLoaded();
  });
});

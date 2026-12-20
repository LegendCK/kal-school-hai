// M5 slice 5: progress page, journey J-3 (FRONTEND 4.3; API_SPECIFICATION 3.4-3.6). Scripted status responses drive
// the state changes with short injected intervals; completion and delete also run against the real local backend
// (createLocalApp, in-memory adapters) behind a stubbed fetch. No network is used.
import { randomUUID } from 'node:crypto';
import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { AppProviders } from '../App.js';
import { createApiClient, type FetchLike } from '../api/client.js';
import { createI18n } from '../i18n.js';
import common from '../locales/en/common.json';
import pageCopy from '../locales/en/result.json';
import { POLL_TIMING, keepNewer, nextPollDelay, type PollTiming } from '../lib/polling.js';
import { ApiError } from '../api/client.js';
import { ResultPage } from './ResultPage.js';
import { stepStates } from '../components/ProcessingTimeline.js';
import { FORBIDDEN } from '../../../../tests/lint/forbidden.js';
import { setup } from '../../../../tests/m4/helpers.js';

afterEach(cleanup);

const en = { ...common, ...pageCopy };

const ID = 'ver_' + 'A'.repeat(22);
const STAGE: Record<string, number> = { QUEUED: 0, OCR_RUNNING: 1, EXTRACTING: 2, VERIFYING: 3, COMPLETE: 4 };
const FAST: Partial<PollTiming> = { fastMs: 20, slowMs: 40, fastForMs: 200, stillWorkingAfterMs: 10_000, maxConsecutiveErrors: 3, maxErrorDelayMs: 60 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const apiError = (status: number, code: string, headers: Record<string, string> = {}) => res(status, { error: { code, message: code, requestId: 'req_test' } }, headers);
let tick = 0;
const st = (status: string, failure: unknown = null) => ({
  verificationId: ID,
  status,
  ...(status in STAGE ? { stageIndex: STAGE[status] } : {}),
  failure,
  updatedAt: new Date(Date.UTC(2026, 11, 20, 6, 0, tick++)).toISOString(),
});

interface Call {
  method: string;
  path: string;
}

/** A fetch whose answers come from `handler`; records every call and the most requests ever in flight at once. */
function scripted(handler: (call: Call, n: number) => Response | Promise<Response>, delayMs = 0) {
  const calls: Call[] = [];
  let inflight = 0;
  const stats = { maxInflight: 0 };
  const fetch: FetchLike = async (input, init = {}) => {
    const call = { method: init.method ?? 'GET', path: new URL(input, 'http://127.0.0.1').pathname };
    calls.push(call);
    inflight++;
    stats.maxInflight = Math.max(stats.maxInflight, inflight);
    try {
      if (delayMs) await sleep(delayMs);
      return await handler(call, calls.filter((c) => c.path === call.path && c.method === call.method).length);
    } finally {
      inflight--;
    }
  };
  const statusCalls = () => calls.filter((c) => c.path.endsWith('/status')).length;
  return { fetch, calls, stats, statusCalls };
}

/** Status answers in order; the last one repeats. */
const sequence = (...answers: Array<() => Response>) => (call: Call, n: number) => {
  if (!call.path.endsWith('/status')) throw new Error(`unexpected ${call.method} ${call.path}`);
  return answers[Math.min(n, answers.length) - 1]!();
};

function Away() {
  return <p data-testid="away">away</p>;
}
function NavButton() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/away')}>
      leave
    </button>
  );
}

function renderProgress(fetch: FetchLike, timing: Partial<PollTiming> = FAST, now?: () => number) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={queryClient}>
      <MemoryRouter initialEntries={[`/check/${ID}`]}>
        <NavButton />
        <Routes>
          <Route path="/check/:verificationId" element={<ResultPage services={{ timing, ...(now ? { now } : {}) }} />} />
          <Route path="/check" element={<p data-testid="check-route">check</p>} />
          <Route path="/away" element={<Away />} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
  return { ...view, queryClient };
}

const liveStatus = () => screen.getByText((_, el) => el?.getAttribute('aria-live') === 'polite' && el.tagName === 'P');
const steps = () => within(screen.getByRole('list', { name: en.progress.stepsLabel })).getAllByRole('listitem');

describe('polling rules (lib/polling.ts)', () => {
  const base = { elapsedMs: 0, status: 'QUEUED', error: null, failureCount: 0 };
  it('uses the documented 1.5 s interval for the first 20 s, then 3 s', () => {
    expect(POLL_TIMING).toMatchObject({ fastMs: 1500, slowMs: 3000, fastForMs: 20_000, stillWorkingAfterMs: 60_000 });
    expect(nextPollDelay(base)).toBe(1500);
    expect(nextPollDelay({ ...base, elapsedMs: 19_999 })).toBe(1500);
    expect(nextPollDelay({ ...base, elapsedMs: 20_000 })).toBe(3000);
  });
  it('stops on COMPLETE, FAILED and permanent errors', () => {
    expect(nextPollDelay({ ...base, status: 'COMPLETE' })).toBe(false);
    expect(nextPollDelay({ ...base, status: 'FAILED' })).toBe(false);
    for (const code of ['NOT_FOUND', 'VALIDATION_ERROR', 'FORBIDDEN']) {
      expect(nextPollDelay({ ...base, error: new ApiError('http', `error.${code}`, 400, code), failureCount: 1 })).toBe(false);
    }
  });
  it('backs off on temporary errors, respects Retry-After and pauses after repeated failures', () => {
    const net = new ApiError('network', 'error.NETWORK');
    expect(nextPollDelay({ ...base, error: net, failureCount: 1 })).toBe(3000);
    expect(nextPollDelay({ ...base, error: net, failureCount: 4 })).toBe(12_000);
    expect(nextPollDelay({ ...base, error: net, failureCount: 5 })).toBe(false);
    const limited = new ApiError('http', 'error.RATE_LIMITED', 429, 'RATE_LIMITED', 30);
    expect(nextPollDelay({ ...base, error: limited, failureCount: 1 })).toBe(30_000);
  });
  it('never lets an older or earlier-stage response replace a newer one', () => {
    const a = { status: 'EXTRACTING', stageIndex: 2, updatedAt: '2026-12-20T06:00:10Z' };
    expect(keepNewer(a, { status: 'OCR_RUNNING', stageIndex: 1, updatedAt: '2026-12-20T06:00:05Z' })).toBe(a);
    expect(keepNewer(a, { status: 'OCR_RUNNING', stageIndex: 1, updatedAt: '2026-12-20T06:00:20Z' })).toBe(a);
    const done = { status: 'COMPLETE', stageIndex: 4, updatedAt: '2026-12-20T06:00:30Z' };
    expect(keepNewer(done, { status: 'VERIFYING', stageIndex: 3, updatedAt: '2026-12-20T06:00:40Z' })).toBe(done);
    const failed = { status: 'FAILED', updatedAt: '2026-12-20T06:00:30Z' };
    expect(keepNewer(a, failed)).toBe(failed);
  });
  it('maps backend stages to the four timeline steps (upload is already done)', () => {
    expect(stepStates(undefined)).toEqual(['done', 'pending', 'pending', 'pending']);
    expect(stepStates(0)).toEqual(['done', 'pending', 'pending', 'pending']);
    expect(stepStates(1)).toEqual(['done', 'current', 'pending', 'pending']);
    expect(stepStates(3)).toEqual(['done', 'done', 'done', 'current']);
  });
});

describe('progress page (J-3)', () => {
  it('shows the initial state, the four steps and the queued status without any percentage', async () => {
    const s = scripted(sequence(() => res(200, st('QUEUED'))));
    renderProgress(s.fetch, { ...FAST, fastMs: 5000 });
    expect(screen.getByRole('heading', { level: 1, name: en.page.result })).toBeTruthy();
    expect((liveStatus()).textContent).toContain(en.progress.checking);
    expect(steps().map((li) => li.textContent)).toEqual([
      `${en.progress.upload}(${en.progress.stepDone})`,
      `${en.status.OCR_RUNNING}(${en.progress.stepPending})`,
      `${en.status.EXTRACTING}(${en.progress.stepPending})`,
      `${en.status.VERIFYING}(${en.progress.stepPending})`,
    ]);
    await waitFor(() => expect((liveStatus()).textContent).toContain(`Current step: ${en.status.QUEUED}`));
    expect(document.body.textContent).not.toMatch(/\d+\s*%|remaining|seconds left/i);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('follows intermediate backend statuses and announces the current step', async () => {
    const s = scripted(sequence(
      () => res(200, st('QUEUED')),
      () => res(200, st('OCR_RUNNING')),
      () => res(200, st('EXTRACTING')),
      () => res(200, st('VERIFYING')),
    ));
    renderProgress(s.fetch);
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.OCR_RUNNING));
    expect((steps()[1]!).getAttribute('aria-current')).toBe('step');
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.VERIFYING));
    expect(steps().map((li) => li.getAttribute('data-state'))).toEqual(['done', 'done', 'done', 'current']);
    expect(screen.queryByTestId('result-view')).toBeNull();
  });

  it('shows "Still working…" after the documented wait while the check is not finished', async () => {
    const s = scripted(sequence(() => res(200, st('OCR_RUNNING'))));
    renderProgress(s.fetch, { ...FAST, stillWorkingAfterMs: 80 });
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.OCR_RUNNING));
    expect((liveStatus()).textContent).not.toContain(en.status.stillWorking);
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.stillWorking));
  });

  it('switches to the result only when COMPLETE, loads the full resource once, and stops polling (real local backend)', async () => {
    const local = await setup();
    const done = await local.verifyNow();
    expect(done.status).toBe('COMPLETE');
    const s = scripted(async (call, n) => {
      if (call.path.endsWith('/status')) return n === 1 ? res(200, st('VERIFYING')) : res(200, st('COMPLETE'));
      const r = await local.call('GET', call.path.replace(ID, done.verificationId));
      return res(r.status, { ...r.body, verificationId: ID });
    });
    renderProgress(s.fetch);
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.VERIFYING));
    expect(s.calls.some((c) => !c.path.endsWith('/status'))).toBe(false);
    const view = await screen.findByTestId('result-view');
    expect(within(view).getByTestId('verdict-banner').getAttribute('data-verdict')).toBe(done.result.verdict);
    const after = s.statusCalls();
    await sleep(150);
    expect(s.statusCalls()).toBe(after);
    expect(s.calls.filter((c) => c.path === `/v1/verifications/${ID}`)).toHaveLength(1);
  });

  it('opens straight on the result when the check had already finished (real local backend, no fixture ids)', async () => {
    const local = await setup();
    const done = await local.verifyNow();
    const fetch: FetchLike = async (input, init = {}) => {
      const url = new URL(input, 'http://127.0.0.1');
      const r = await local.app.handle({ method: init.method ?? 'GET', path: url.pathname.replace(ID, done.verificationId), query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
      return res(r.status, r.body === null ? null : { ...(r.body as object), verificationId: ID });
    };
    renderProgress(fetch);
    expect(await screen.findByTestId('result-view')).toBeTruthy();
  });

  it.each([
    ['TIMEOUT', true],
    ['UNSUPPORTED_FILE', false],
    ['INTERNAL', false],
  ] as const)('shows a terminal FAILED (%s) with its message and a new-check link, and stops polling', async (code, retryable) => {
    const s = scripted(sequence(() => res(200, st('OCR_RUNNING')), () => res(200, st('FAILED', { code, message: 'server text', retryable }))));
    renderProgress(s.fetch);
    const alert = await screen.findByRole('alert');
    expect((alert).textContent).toContain(en.status.FAILED);
    expect((alert).textContent).toContain(en.failure[code]);
    expect((alert).textContent).toContain(en.progress.failedHelp);
    expect((alert).textContent).not.toContain('server text');
    expect(screen.queryByRole('list', { name: en.progress.stepsLabel })).toBeNull();
    expect(screen.queryByRole('status', { busy: true })).toBeNull();
    const n = s.statusCalls();
    await sleep(150);
    expect(s.statusCalls()).toBe(n);
    // Retrying a failed check starts a new check (uploads are single-use); nothing is re-posted from this page.
    await userEvent.click(screen.getByRole('link', { name: en.progress.startNew }));
    expect(screen.getByTestId('check-route')).toBeTruthy();
    expect(s.calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('keeps polling through a temporary network failure without creating anything', async () => {
    let offline = true;
    const s = scripted((call, n) => {
      if (n === 1) return res(200, st('OCR_RUNNING'));
      if (offline) return Promise.reject(new TypeError('Failed to fetch'));
      return res(200, st('EXTRACTING'));
    });
    renderProgress(s.fetch);
    await waitFor(() => expect((screen.getByRole('alert')).textContent).toContain(en.error.NETWORK));
    expect((screen.getByRole('alert')).textContent).toContain(en.progress.connectionTrouble);
    expect((liveStatus()).textContent).toContain(en.status.OCR_RUNNING); // last known status stays visible
    offline = false;
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.EXTRACTING));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(s.calls.every((c) => c.method === 'GET' && c.path.endsWith('/status'))).toBe(true);
  });

  it('pauses after repeated failures and "Check the status again" retries only the status request', async () => {
    let offline = true;
    const s = scripted(() => (offline ? Promise.reject(new TypeError('Failed to fetch')) : res(200, st('VERIFYING'))));
    renderProgress(s.fetch);
    const again = await screen.findByRole('button', { name: en.progress.checkAgain });
    expect((screen.getByRole('alert')).textContent).toContain(en.progress.stopped);
    expect(s.statusCalls()).toBe(3);
    await sleep(200);
    expect(s.statusCalls()).toBe(3); // no requests while paused
    offline = false;
    await userEvent.click(again);
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.VERIFYING));
    expect(s.calls.every((c) => c.method === 'GET' && c.path === `/v1/verifications/${ID}/status`)).toBe(true);
  });

  it('respects a rate limit and its Retry-After wait', async () => {
    const s = scripted(sequence(() => res(200, st('QUEUED')), () => apiError(429, 'RATE_LIMITED', { 'retry-after': '2' }), () => res(200, st('OCR_RUNNING'))));
    renderProgress(s.fetch);
    await waitFor(() => expect((screen.getByRole('alert')).textContent).toContain(en.error.RATE_LIMITED));
    expect((screen.getByRole('alert')).textContent).toContain('Checking again in about 2 seconds.');
    const n = s.statusCalls();
    await sleep(500); // far longer than the 20 ms test interval, far shorter than the 2 s wait
    expect(s.statusCalls()).toBe(n);
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.OCR_RUNNING), { timeout: 3000 });
  });

  it('reports a paused service honestly and keeps the check (reads are not paused by contract)', async () => {
    const s = scripted(sequence(() => res(200, st('OCR_RUNNING')), () => apiError(503, 'SERVICE_PAUSED'), () => res(200, st('EXTRACTING'))));
    renderProgress(s.fetch);
    await waitFor(() => expect((screen.getByRole('alert')).textContent).toContain(en.error.SERVICE_PAUSED));
    expect((screen.getByRole('alert')).textContent).not.toContain(en.status.FAILED);
    await waitFor(() => expect((liveStatus()).textContent).toContain(en.status.EXTRACTING));
  });

  it('shows the expired state on 404 and stops', async () => {
    const s = scripted(sequence(() => apiError(404, 'NOT_FOUND')));
    renderProgress(s.fetch);
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.NOT_FOUND);
    expect((screen.getByRole('link', { name: en.progress.startNew })).getAttribute('href')).toBe('/check');
    await sleep(150);
    expect(s.statusCalls()).toBe(1);
  });

  it('stops polling after unmount and after navigating away', async () => {
    const s1 = scripted(sequence(() => res(200, st('OCR_RUNNING'))));
    const view = renderProgress(s1.fetch);
    await waitFor(() => expect(s1.statusCalls()).toBeGreaterThanOrEqual(2));
    view.unmount();
    const n1 = s1.statusCalls();
    await sleep(150);
    expect(s1.statusCalls()).toBe(n1);

    const s2 = scripted(sequence(() => res(200, st('OCR_RUNNING'))));
    renderProgress(s2.fetch);
    await waitFor(() => expect(s2.statusCalls()).toBeGreaterThanOrEqual(2));
    await userEvent.click(screen.getByRole('button', { name: 'leave' }));
    expect(screen.getByTestId('away')).toBeTruthy();
    const n2 = s2.statusCalls();
    await sleep(150);
    expect(s2.statusCalls()).toBe(n2);
  });

  it('never has two status requests in flight, even when responses are slower than the interval', async () => {
    const s = scripted(sequence(() => res(200, st('OCR_RUNNING'))), 60); // 60 ms responses, 20 ms interval
    renderProgress(s.fetch);
    await waitFor(() => expect(s.statusCalls()).toBeGreaterThanOrEqual(4), { timeout: 2000 });
    expect(s.stats.maxInflight).toBe(1);
  });

  it('a stale response cannot move the page backwards', async () => {
    const newer = st('EXTRACTING');
    const older = { ...st('OCR_RUNNING'), updatedAt: '2026-12-20T05:00:00.000Z' };
    const s = scripted(sequence(() => res(200, newer), () => res(200, older)));
    renderProgress(s.fetch);
    await waitFor(() => expect(s.statusCalls()).toBeGreaterThanOrEqual(3));
    expect((liveStatus()).textContent).toContain(en.status.EXTRACTING);
  });

  it('switches to the slower interval after the first 20 s (injected clock)', async () => {
    let clock = 0;
    const s = scripted(sequence(() => res(200, st('OCR_RUNNING'))));
    renderProgress(s.fetch, { ...FAST, fastMs: 20, slowMs: 400, fastForMs: 1000 }, () => clock);
    await waitFor(() => expect(s.statusCalls()).toBeGreaterThanOrEqual(3));
    await act(async () => {
      clock = 5000; // past fastForMs: the next interval is the slow one
      await sleep(60);
    });
    const n = s.statusCalls();
    await sleep(200);
    expect(s.statusCalls()).toBeLessThanOrEqual(n + 1);
  });

  it('"Delete my upload now" asks first, calls DELETE, stops polling, and the id is then gone (real local backend)', async () => {
    const local = await setup();
    const created = await local.submit();
    const realId = created.body.verificationId as string;
    const seen: Call[] = [];
    const fetch: FetchLike = async (input, init = {}) => {
      const url = new URL(input, 'http://127.0.0.1');
      const method = init.method ?? 'GET';
      seen.push({ method, path: url.pathname });
      const r = await local.app.handle({ method, path: url.pathname.replace(ID, realId), query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
      if (r.status === 204 || r.body === null) return new Response(null, { status: r.status });
      const b = r.body as Record<string, unknown>;
      return res(r.status, b.verificationId ? { ...b, verificationId: ID } : b);
    };
    renderProgress(fetch, { ...FAST, fastMs: 5000 });
    await userEvent.click(await screen.findByRole('button', { name: en.privacy.delete }));
    expect(screen.getByText(en.privacy.confirm)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: en.privacy.cancel }));
    expect(seen.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: en.privacy.delete }));
    await userEvent.click(screen.getByRole('button', { name: en.privacy.confirmYes }));
    expect(await screen.findByText(en.privacy.deleted)).toBeTruthy();
    expect(seen.filter((c) => c.method === 'DELETE')).toEqual([{ method: 'DELETE', path: `/v1/verifications/${ID}` }]);
    const n = seen.length;
    await sleep(150);
    expect(seen.length).toBe(n);
    expect((await local.call('GET', `/v1/verifications/${realId}/status`)).status).toBe(404);
  });

  it('uses no forbidden wording in the progress, failure and privacy copy', () => {
    const text = JSON.stringify([en.progress, en.privacy, en.status, en.failure]);
    for (const re of [...FORBIDDEN, /\blive\b/i]) expect(text).not.toMatch(re);
  });
});

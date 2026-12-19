// M5 slice 3: IndexStatusBadge in the header, fed by the index-status endpoint (FRONTEND 2, 5, 10.5).
import { randomUUID } from 'node:crypto';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchLike } from '../api/client.js';
import en from '../locales/en/common.json';
import { INDEX_CURRENT, json, renderApp } from '../test-utils.js';
import { setup } from '../../../../tests/m4/helpers.js';

afterEach(cleanup);

const badge = () => document.querySelector('header p[data-state]') as HTMLElement;
const settled = async () => {
  await waitFor(() => expect(badge().dataset.state).not.toBe('loading'));
  return badge();
};
const recent = () => new Date(Date.now() - 60 * 60_000).toISOString();

describe('IndexStatusBadge', () => {
  it('shows a loading placeholder first, announced to screen readers', async () => {
    let release!: () => void;
    const slow: FetchLike = () => new Promise((r) => (release = () => r(new Response(JSON.stringify({ ...INDEX_CURRENT, indexedAt: recent() }), { status: 200 }))));
    renderApp('/', slow);
    expect(badge().dataset.state).toBe('loading');
    expect(badge().getAttribute('aria-busy')).toBe('true');
    expect(badge().textContent).toBe(en.index.loading);
    release();
    expect((await settled()).dataset.state).toBe('current');
  });

  it('current: "Saved orders last updated <date, time> IST" in India time', async () => {
    const at = new Date(Date.now() - 2 * 60 * 60_000);
    renderApp('/', json(200, { ...INDEX_CURRENT, indexedAt: at.toISOString() }));
    const b = await settled();
    expect(b.dataset.state).toBe('current');
    const when = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(at);
    expect(b.textContent).toBe(`Saved orders last updated ${when} IST`);
  });

  it('stale (server isStale): caution style and the "more than 24 hours ago" text', async () => {
    renderApp('/', json(200, { ...INDEX_CURRENT, indexedAt: '2026-12-10T10:00:00Z', isStale: true }));
    const b = await settled();
    expect(b.dataset.state).toBe('stale');
    expect(b.textContent).toContain('10 Dec, 3:30 pm IST');
    expect(b.textContent).toContain('more than 24 hours ago');
    expect(b.className).toContain('border-dashed');
  });

  it('stale even when the server said fresh if indexedAt is over 24 h old', async () => {
    renderApp('/', json(200, { ...INDEX_CURRENT, indexedAt: new Date(Date.now() - 30 * 3_600_000).toISOString(), isStale: false }));
    expect((await settled()).dataset.state).toBe('stale');
  });

  it('empty index: says there are no saved orders, never a date', async () => {
    renderApp('/', json(200, { ...INDEX_CURRENT, indexedAt: null, orderCount: 0, verdictEligibleCount: 0, isStale: true }));
    const b = await settled();
    expect(b.dataset.state).toBe('empty');
    expect(b.textContent).toBe(en.index.empty);
  });

  it.each<[string, FetchLike]>([
    ['backend unreachable', async () => Promise.reject(new TypeError('Failed to fetch'))],
    ['500 error', json(500, { error: { code: 'INTERNAL', message: 'x', requestId: 'r' } })],
    ['404 unknown district', json(404, { error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'r' } })],
    ['HTML from a proxy', async () => new Response('<html>Bad gateway</html>', { status: 502 })],
    ['200 missing isStale', json(200, { districtCode: 'UP-LKO', indexedAt: '2026-12-19T10:00:00Z', orderCount: 2, verdictEligibleCount: 2 })],
    ['200 with a string isStale', json(200, { ...INDEX_CURRENT, isStale: 'false' })],
  ])('error state on %s: says freshness is unknown, never shows a date', async (_name, fetch) => {
    renderApp('/', fetch);
    const b = await settled();
    expect(b.dataset.state).toBe('error');
    expect(b.textContent).toBe(en.index.error);
    expect(b.textContent).not.toMatch(/last updated \d/);
  });

  it('every state is told in text, with a decorative icon only', async () => {
    renderApp('/', json(200, { ...INDEX_CURRENT, isStale: true }));
    const b = await settled();
    expect(b.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(b.textContent?.trim().length).toBeGreaterThan(10);
  });

  it('agrees with the real local backend (createLocalApp) on the state it reports', async () => {
    const local = await setup();
    const fetch: FetchLike = async (input) => {
      const url = new URL(input, 'http://127.0.0.1');
      const r = await local.app.handle({ method: 'GET', path: url.pathname, query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
      return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
    };
    const api = await (await fetch('/v1/districts/UP-LKO/index-status')).json();
    renderApp('/', fetch);
    const b = await settled();
    // The local clock is fixed in the helper, so compare with the backend's own flag rather than wall time.
    if (api.isStale) expect(b.dataset.state).toBe('stale');
    else expect(['current', 'stale']).toContain(b.dataset.state);
    expect(api.orderCount).toBeGreaterThan(0);
  });
});

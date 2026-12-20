// M5 slice 7: saved orders `/orders` (FRONTEND 4.4, 12; API_SPECIFICATION 4.1). The list comes from the real local
// backend (createLocalApp with the saved corpus) behind a stubbed fetch; edge cases change its response. No network.
import { randomUUID } from 'node:crypto';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router';
import { AppProviders, AppRoutes } from '../App.js';
import { createApiClient, type FetchLike } from '../api/client.js';
import { createI18n } from '../i18n.js';
import common from '../locales/en/common.json';
import pageCopy from '../locales/en/result.json';
import { FORBIDDEN } from '../../../../tests/lint/forbidden.js';
import { setup } from '../../../../tests/m4/helpers.js';

afterEach(cleanup);

const en = { ...common, ...pageCopy };
const A = 'lko-dm-20261217-timing-01';
const B = 'lko-bsa-20230101-timing-01';
type Body = Record<string, any>;

async function backend(change?: (b: Body) => Body | Response) {
  const local = await setup();
  const calls: string[] = [];
  const fetch: FetchLike = async (input) => {
    const url = new URL(input, 'http://127.0.0.1');
    calls.push(url.pathname);
    const r = await local.app.handle({ method: 'GET', path: url.pathname, query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
    let body = r.body as Body;
    if (url.pathname.endsWith('/orders') && change) {
      const c = change(structuredClone(body));
      if (c instanceof Response) return c;
      body = c;
    }
    return new Response(JSON.stringify(body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls };
}

function renderOrders(fetch: FetchLike) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={queryClient}>
      <MemoryRouter initialEntries={['/orders']}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
}

const loaded = () => waitFor(() => expect(screen.queryByText(en.orders.loading)).toBeNull());
const card = (id: string) => document.querySelector(`main [data-order-id="${id}"]`) as HTMLElement;

describe('saved orders page (J-10 list part)', () => {
  it('lists the saved orders newest first from the backend, with the past order labelled and dates kept apart', async () => {
    const b = await backend();
    renderOrders(b.fetch);
    expect(await screen.findByRole('heading', { level: 1, name: en.page.orders })).toBeTruthy();
    await loaded();
    const list = screen.getByRole('list', { name: en.page.orders });
    const ids = [...list.querySelectorAll(':scope > li [data-order-id]')].map((e) => e.getAttribute('data-order-id'));
    expect(ids).toEqual([A, B]);
    const items = within(list).getAllByRole('listitem').filter((li) => li.parentElement === list);
    expect(items[1]!.getAttribute('data-past')).toBe('true');
    expect(items[1]!.textContent).toContain('Past order (ended 10 Jan 2023)');
    expect(items[0]!.getAttribute('data-past')).toBeNull();
    expect(card(A).textContent).toContain(en.order.endsNotStated);
    expect(card(A).textContent).toContain('partly legible: starts 406');
    expect(card(A).textContent).toContain('classes begin after 09:30');
    expect(card(B).textContent).toContain('10:00 to 14:00');
    expect(card(B).textContent).toContain('Ends10 Jan 2023');
    expect(document.body.textContent).toContain(en.notice.outOfDate);
    for (const re of [...FORBIDDEN, /\blive\b/i]) expect(document.querySelector('main')!.textContent).not.toMatch(re);
    expect(b.calls.filter((c) => c === '/v1/districts/UP-LKO/orders')).toHaveLength(1);
  });

  it('keeps unchecked leads in a separate, collapsed list marked "Not used for verification"', async () => {
    const b = await backend((body) => ({ ...body, knownLeads: [{ ...body.orders[0], orderId: 'lko-news-20261218-report-01', titleEn: 'News report of a timing order', verdictEligible: false }] }));
    renderOrders(b.fetch);
    await loaded();
    const leads = screen.getByText(en.orders.leadsTitle).closest('details')!;
    expect(leads.open).toBe(false);
    expect(leads.textContent).toContain(en.orders.leadChip);
    expect(leads.querySelector('[data-order-id="lko-news-20261218-report-01"]')).toBeTruthy();
    expect(screen.getByRole('list', { name: en.page.orders }).querySelector('[data-order-id="lko-news-20261218-report-01"]')).toBeNull();
  });

  it('names relations with their basis and labels synthetic orders', async () => {
    const b = await backend((body) => {
      const a = body.orders.find((o: Body) => o.orderId === A);
      a.synthetic = true;
      a.relations = [{ relationId: 'r1', type: 'SUPERSEDES', targetOrderId: B, basis: 'CURATOR_INFERENCE' }];
      return body;
    });
    renderOrders(b.fetch);
    await loaded();
    const item = card(A).closest('li')!;
    expect(item.textContent).toContain(`Replaces: ${'Order regarding school timings, 01-01-2023'}`);
    expect(item.textContent).toContain(en.orders.basis.CURATOR_INFERENCE);
    expect(card(A).textContent).toContain(en.order.synthetic);
  });

  it('says so when there are no saved orders', async () => {
    const b = await backend((body) => ({ ...body, orders: [], knownLeads: [] }));
    renderOrders(b.fetch);
    await loaded();
    expect(screen.getByText(en.orders.empty)).toBeTruthy();
    expect(screen.queryByRole('list', { name: en.page.orders })).toBeNull();
  });

  it('shows the stale caution when the index is stale, never a current date', async () => {
    const b = await backend((body) => ({ ...body, indexStatus: { ...body.indexStatus, isStale: true } }));
    renderOrders(b.fetch);
    await loaded();
    expect(document.querySelector('main')!.textContent).toMatch(/more than 24 hours ago, so newer orders may be missing/);
  });

  it('a malformed response is an error with a retry, not a partial list', async () => {
    const b = await backend((body) => ({ ...body, orders: [{ orderId: A }] }));
    renderOrders(b.fetch);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.orders.error);
    expect(alert.textContent).toContain(en.error.BAD_RESPONSE);
    expect(card(A)).toBeNull();
  });

  it('a network failure shows the error, and "Try again" loads the list', async () => {
    let offline = true;
    const ok = await backend();
    const fetch: FetchLike = async (input, init) => {
      if (offline && input.includes('/orders')) throw new TypeError('Failed to fetch');
      return ok.fetch(input, init);
    };
    renderOrders(fetch);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.error.NETWORK);
    offline = false;
    await userEvent.click(within(alert).getByRole('button', { name: en.check.tryAgain }));
    await waitFor(() => expect(card(A)).toBeTruthy());
  });
});

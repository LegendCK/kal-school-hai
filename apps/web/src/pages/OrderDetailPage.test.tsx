// M6 slice 2: one saved order `/orders/:orderId` (FRONTEND 4.4, 12 "Provenance card"; J-10 detail). The order comes
// from the real local backend (createLocalApp, the saved corpus plus the synthetic demo orders) behind a stubbed
// fetch. No network.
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
import { corpusOrders, demoOrders } from '../../../../tests/helpers.js';
import { setup } from '../../../../tests/m4/helpers.js';

afterEach(cleanup);

const en = { ...common, ...pageCopy };
const A = 'lko-dm-20261217-timing-01';
const B = 'lko-bsa-20230101-timing-01';
const SYN1 = 'syn-bsa-20260105-timing-01';
const SYN2 = 'syn-bsa-20260110-timing-02';

async function renderOrder(path: string, fail?: (p: string) => Response | null) {
  const local = await setup({ orders: [...corpusOrders(), ...demoOrders()] });
  const fetch: FetchLike = async (input) => {
    const url = new URL(input, 'http://127.0.0.1');
    const f = fail?.(url.pathname);
    if (f) return f;
    const r = await local.app.handle({ method: 'GET', path: url.pathname, query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
  await waitFor(() => expect(screen.queryByText(en.orderDetail.loading)).toBeNull());
}

const region = (name: string) => screen.getByRole('region', { name });
const clean = () => {
  for (const re of [...FORBIDDEN, /\blive\b/i]) expect(document.querySelector('main')!.textContent).not.toMatch(re);
};

describe('order detail page', () => {
  it('Fixture A: title as h1, what it says, no relations, provenance with the owner check and no saved copy', async () => {
    await renderOrder(`/orders/${A}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'DM Order Regarding Schools time (17-12-2026)' })).toBeTruthy();
    const facts = region(en.orderDetail.factsTitle);
    expect(facts.textContent).toContain('classes begin after 09:30');
    expect(facts.textContent).toContain('partly legible: starts 406');
    expect(facts.textContent).toContain(en.order.endsNotStated);
    expect(within(facts).queryByRole('link', { name: /DM Order/ })).toBeNull();
    await waitFor(() => expect(region(en.orderDetail.relationsTitle).textContent).toContain(en.orderDetail.noRelations));
    const prov = region(en.orderDetail.provenanceTitle);
    expect(prov.textContent).toContain('Office of the District Magistrate, Lucknow');
    expect(prov.textContent).toContain(en.orderDetail.methodOwner);
    expect(prov.textContent).toContain('Latest News');
    expect(prov.textContent).toContain(en.evidence.noSavedCopy);
    expect(prov.textContent).toContain(`${en.result.field.orderNumber}: ${en.orderDetail.basis.OWNER_PREVERIFIED}`);
    for (const a of within(prov).getAllByRole('link')) {
      expect(a.getAttribute('href')).toMatch(/^https:\/\//);
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(document.body.textContent).toContain(en.notice.outOfDate);
    clean();
  });

  it('Fixture B: labelled as a past order, with its stated exception as written', async () => {
    await renderOrder(`/orders/${B}`, undefined);
    await screen.findByRole('heading', { level: 1, name: /01-01-2023/ });
    expect(document.querySelector('main')!.textContent).toContain('Past order (ended 10 Jan 2023)');
    expect(region(en.orderDetail.factsTitle).textContent).toContain('Winter vacations in parishadiya (council) schools remain unchanged.');
  });

  it('synthetic demo orders: labelled synthetic, no official link, and the relation both ways with its basis and words', async () => {
    await renderOrder(`/orders/${SYN2}`);
    await screen.findByRole('heading', { level: 1, name: /SYNTHETIC DEMO ORDER 2/ });
    expect(region(en.orderDetail.factsTitle).textContent).toContain(en.order.synthetic);
    const rel = region(en.orderDetail.relationsTitle);
    await waitFor(() => expect(rel.textContent).toContain('This order replaces:'));
    expect(rel.textContent).toContain('SYNTHETIC DEMO ORDER 1');
    expect(rel.textContent).toContain(en.orders.basis.STATED_IN_ORDER);
    expect(rel.textContent).toContain('SYNTHETIC: this order replaces the order dated 05.01.2026 from 12.01.2026');
    const prov = region(en.orderDetail.provenanceTitle);
    expect(prov.textContent).toContain(en.orderDetail.methodSynthetic);
    expect(within(prov).queryByRole('link')).toBeNull();
    cleanup();

    await renderOrder(`/orders/${SYN1}`);
    await screen.findByRole('heading', { level: 1, name: /SYNTHETIC DEMO ORDER 1/ });
    const back = region(en.orderDetail.relationsTitle);
    await waitFor(() => expect(back.querySelector(`[data-successor="${SYN2}"]`)).toBeTruthy());
    expect(back.textContent).toContain('Another saved order replaces this one:');
    await userEvent.click(within(back).getByRole('link', { name: /SYNTHETIC DEMO ORDER 2/ }));
    expect(await screen.findByRole('heading', { level: 1, name: /SYNTHETIC DEMO ORDER 2/ })).toBeTruthy();
  });

  it('an unknown order: "not found" with a way back to the list, and no retry', async () => {
    await renderOrder('/orders/lko-dm-20990101-timing-01');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.orderDetail.notFound);
    expect(within(alert).queryByRole('button')).toBeNull();
    expect(screen.getByRole('link', { name: en.orderDetail.back }).getAttribute('href')).toBe('/orders');
  });

  it('a failed request: an error with retry, which loads the order', async () => {
    let down = true;
    await renderOrder(`/orders/${A}`, (p) => (down && p === `/v1/orders/${A}` ? new Response('{"error":{"code":"INTERNAL","message":"x","requestId":"r"}}', { status: 500 }) : null));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.orderDetail.error);
    down = false;
    await userEvent.click(within(alert).getByRole('button', { name: en.check.tryAgain }));
    expect(await screen.findByRole('heading', { level: 1, name: 'DM Order Regarding Schools time (17-12-2026)' })).toBeTruthy();
  });

  it('the saved orders list links each title to its detail page', async () => {
    await renderOrder('/orders');
    await userEvent.click(await screen.findByRole('link', { name: 'DM Order Regarding Schools time (17-12-2026)' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'DM Order Regarding Schools time (17-12-2026)' })).toBeTruthy();
  });
});

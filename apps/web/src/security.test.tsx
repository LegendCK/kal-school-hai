// M7, SEC-02 and SEC-09 (TESTING_STRATEGY 10): text that came from outside (a parent's document read by OCR, a field of
// a saved order) is shown as text, never as markup. React escapes text, and the web app has no raw-HTML sink (a source
// scan below keeps it so). Results come from the real engine on the local backend (createLocalApp, in-memory adapters,
// scripted page text). No network.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router';
import { AppProviders, AppRoutes } from './App.js';
import { createApiClient, type FetchLike } from './api/client.js';
import { createI18n } from './i18n.js';
import { corpusOrders } from '../../../tests/helpers.js';
import { ORDER_LINES, setup } from '../../../tests/m4/helpers.js';

afterEach(cleanup);

const IMG = '<img src=x onerror="window.__ksh_injected=1">';
const SCRIPT = '<script>window.__ksh_injected=1</script>';
const FORMULA = '=HYPERLINK("https://example.invalid","click")';
type Local = Awaited<ReturnType<typeof setup>>;

function renderAt(local: Local, path: string) {
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input, 'http://127.0.0.1');
    const r = await local.app.handle({ method: init.method ?? 'GET', path: url.pathname, query: url.searchParams, body: null, ip: '127.0.0.1', requestId: randomUUID() });
    return new Response(r.body === null ? null : JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
}

function noMarkupFrom(text: string) {
  const main = document.querySelector('main')!;
  expect(main.querySelector('script')).toBeNull();
  expect(main.querySelector('img[src="x"], [onerror]')).toBeNull();
  expect((window as unknown as Record<string, unknown>).__ksh_injected).toBeUndefined();
  expect(main.textContent).toContain(text);
}

describe('outside text is shown as text', () => {
  it('SEC-02: markup in the text read from a document is shown literally in the evidence', async () => {
    const local = await setup();
    local.scripted.state.lines = ORDER_LINES({ time: `प्रातः 09:30 बजे के पश्चात ही ${IMG} ${SCRIPT}` });
    const v = (await local.verifyNow({})) as Record<string, any>;
    expect(v.status).toBe('COMPLETE');
    // The quote the engine keeps is the text as read, markup and all.
    expect(v.result.evidence.some((e: any) => e.kind === 'UPLOAD_FIELD' && String(e.quote).includes(IMG))).toBe(true);
    renderAt(local, `/check/${v.verificationId}`);
    await screen.findByTestId('verdict-banner');
    await waitFor(() => expect(document.querySelector('main')!.textContent).toContain(IMG));
    noMarkupFrom(SCRIPT);
  });

  it('SEC-09: markup and a spreadsheet formula in a saved order are shown literally on its page and in the list', async () => {
    const base = corpusOrders()[0]!;
    const c = base.clauses[0]!;
    const hostile = {
      ...base,
      titleEn: `${FORMULA} ${IMG}`,
      clauses: [{ ...c, schoolScopeWording: `${IMG} scope`, exceptions: (c.exceptions ?? []).map((e) => ({ ...e, text: `${SCRIPT} ${FORMULA}` })) }],
    };
    const local = await setup({ orders: [hostile] });
    renderAt(local, `/orders/${base.orderId}`);
    expect(await screen.findByRole('heading', { level: 1, name: `${FORMULA} ${IMG}` })).toBeTruthy();
    noMarkupFrom(SCRIPT);
    cleanup();
    renderAt(local, '/orders');
    await waitFor(() => expect(document.querySelector('main')!.textContent).toContain(FORMULA));
    noMarkupFrom(IMG);
  });

  it('the web source has no raw-HTML sink', () => {
    const root = join(import.meta.dirname);
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function\(/);
  });
});

// M5 slice 2: application shell and routing (FRONTEND_SPECIFICATION 1, 2, 5, 9, 10).
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, ROUTES } from './App.js';
import { renderApp } from './test-utils.js';
import { RouteErrorBoundary } from './components/RouteErrorBoundary.js';
import { createI18n } from './i18n.js';
import en from './locales/en/common.json';
import { FORBIDDEN } from '../../../tests/lint/forbidden.js';

afterEach(cleanup);

const renderAt = (path: string) => renderApp(path);

/** A concrete URL for each route pattern. */
const SAMPLE: Record<string, string> = {
  '/check/:verificationId': '/check/ver_Q3h7mA2xT9kLpVwB4nR8cE',
  '/orders/:orderId': '/orders/up-lko-dm-2026-12-17-timing',
};
const urlFor = (pattern: string) => SAMPLE[pattern] ?? pattern;
const titleOf = (key: string) => key.split('.').reduce<any>((o, k) => o[k], en) as string;

describe('application shell', () => {
  it('has the landmarks, a skip link to #main and labelled navigation (FRONTEND 9)', () => {
    renderAt('/');
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('contentinfo')).toBeTruthy();
    const main = screen.getByRole('main');
    expect(main.id).toBe('main');
    const skip = screen.getByRole('link', { name: en.shell.skipToContent });
    expect(skip.getAttribute('href')).toBe('#main');
    expect(screen.getByRole('navigation', { name: en.shell.primaryNav })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: en.shell.footerNav })).toBeTruthy();
  });

  it('the skip link is the first element reached by keyboard', async () => {
    renderAt('/');
    await userEvent.setup().tab();
    expect(document.activeElement?.textContent).toBe(en.shell.skipToContent);
  });

  it('header shows the bilingual text mark and the two nav links (FRONTEND 2)', () => {
    renderAt('/');
    const header = screen.getByRole('banner');
    const home = within(header).getByRole('link', { name: /Kal School Hai\?, home page$/ });
    expect(home.getAttribute('href')).toBe('/');
    expect(home.textContent).toContain(en.app.nameHi);
    expect(home.querySelector('[lang="hi"]')?.textContent).toBe(en.app.nameHi);
    const nav = within(screen.getByRole('navigation', { name: en.shell.primaryNav }));
    expect(nav.getByRole('link', { name: en.shell.savedOrders }).getAttribute('href')).toBe('/orders');
    expect(nav.getByRole('link', { name: en.shell.howItWorks }).getAttribute('href')).toBe('/about');
  });

  it('footer links Privacy, About and the AI-use disclosure, with the disclaimer and credit', () => {
    renderAt('/');
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.getByRole('link', { name: en.shell.privacy }).getAttribute('href')).toBe('/privacy');
    expect(footer.getByRole('link', { name: en.shell.about }).getAttribute('href')).toBe('/about');
    expect(footer.getByRole('link', { name: en.shell.aiUse }).getAttribute('href')).toBe('/about#ai');
    expect(footer.getByText(en.notice.independent)).toBeTruthy();
    expect(footer.getByText(en.shell.credit)).toBeTruthy();
  });

  it('the full disclaimer (independent + saved copies) shows on ordinary pages', () => {
    renderAt('/orders');
    const note = screen.getByRole('note');
    expect(note.textContent).toContain(en.notice.independent);
    expect(note.textContent).toContain(en.notice.notLive);
  });

  it('the compact disclaimer shows on a result page and still says saved copies can be out of date', () => {
    renderAt(urlFor('/check/:verificationId'));
    const note = screen.getByRole('note');
    expect(note.textContent).toContain(en.notice.independent);
    expect(note.textContent).toContain('Saved copies can be out of date.');
    expect(note.textContent).not.toContain(en.notice.notLive);
  });

  it('sets no cookies and loads no third-party scripts (FRONTEND 10.6)', () => {
    renderAt('/');
    expect(document.cookie).toBe('');
    expect(document.querySelectorAll('script[src^="http"]').length).toBe(0);
  });
});

describe('routes (FRONTEND 2)', () => {
  for (const [pattern, titleKey] of ROUTES) {
    it(`${pattern} renders exactly one h1 with its title, inside the shell`, async () => {
      renderAt(urlFor(pattern));
      await screen.findByRole('heading', { level: 1, name: titleOf(titleKey) });
      const h1s = screen.getAllByRole('heading', { level: 1 });
      expect(h1s).toHaveLength(1);
      expect(screen.getByRole('main').contains(h1s[0]!)).toBe(true);
      expect(screen.getByRole('note').textContent).toContain(en.notice.independent);
    });
  }

  it('every page but the landing page is a lazy route (M6: about and privacy too, to keep the initial budget)', () => {
    expect(ROUTES.filter((r) => r[3]).map((r) => r[0])).toEqual(['/check', '/check/:verificationId', '/orders', '/orders/:orderId', '/about', '/privacy']);
  });

  it('a lazy page shows a loading status inside the shell until its code arrives', async () => {
    renderAt('/orders');
    // The shell (header, disclaimer) is already there while the page chunk loads.
    expect(screen.getByRole('banner')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain(en.notice.independent);
    const loading = screen.queryByText(en.page.loading);
    if (loading) expect(loading.getAttribute('aria-busy')).toBe('true');
    await screen.findByRole('heading', { level: 1, name: en.page.orders });
    expect(screen.queryByText(en.page.loading)).toBeNull();
  });

  it.each(['/nope', '/check/ver_x/extra', '/orders/a/b', '/v1/health'])('%s is the not-found page', (path) => {
    renderAt(path);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(en.notFound.title);
    expect(screen.getByRole('link', { name: en.notFound.home }).getAttribute('href')).toBe('/');
  });

  it('nav links navigate between routes, loading lazy pages on the way', async () => {
    renderAt('/');
    const user = userEvent.setup();
    await user.click(screen.getByRole('link', { name: en.shell.savedOrders }));
    await screen.findByRole('heading', { level: 1, name: en.page.orders });
    await user.click(within(screen.getByRole('navigation', { name: en.shell.primaryNav })).getByRole('link', { name: en.shell.howItWorks }));
    await screen.findByRole('heading', { level: 1, name: en.page.about });
    await user.click(screen.getByRole('link', { name: /Kal School Hai\?, home page$/ }));
    await screen.findByRole('heading', { level: 1, name: en.app.promise });
  });

  it('no rendered page contains a forbidden phrase or the word "live"', async () => {
    for (const path of ['/', ...ROUTES.map(([p]) => urlFor(p)), '/nope']) {
      const { container, unmount } = renderAt(path);
      await waitFor(() => expect(container.querySelector('main h1')).toBeTruthy());
      const text = container.textContent ?? '';
      for (const re of [...FORBIDDEN, /\blive\b/i]) expect(text, `${path}: ${re}`).not.toMatch(re);
      unmount();
    }
  });
});

describe('route error boundary (FRONTEND 6)', () => {
  it('shows a plain message and never the error text', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Boom = () => {
      throw new Error('secret internal detail');
    };
    render(
      <AppProviders i18n={createI18n()}>
        <RouteErrorBoundary>
          <Boom />
        </RouteErrorBoundary>
      </AppProviders>,
    );
    spy.mockRestore();
    expect(screen.getByRole('alert').textContent).toContain(en.routeError.title);
    expect(document.body.textContent).not.toContain('secret internal detail');
  });

  it('recovers when the route changes', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let fail = true;
    const Maybe = () => {
      if (fail) throw new Error('x');
      return <p>ok</p>;
    };
    const i18n = createI18n();
    const { rerender } = render(<AppProviders i18n={i18n}><RouteErrorBoundary resetKey="/a"><Maybe /></RouteErrorBoundary></AppProviders>);
    expect(screen.getByRole('alert')).toBeTruthy();
    fail = false;
    rerender(<AppProviders i18n={i18n}><RouteErrorBoundary resetKey="/b"><Maybe /></RouteErrorBoundary></AppProviders>);
    spy.mockRestore();
    expect(screen.getByText('ok')).toBeTruthy();
  });
});

describe('local-test safety (T1) in the web project', () => {
  it('the jsdom workers load the same no-AWS preload as the node tests', () => {
    expect(process.env.AWS_EC2_METADATA_DISABLED).toBe('true');
    expect(process.env.AWS_PROFILE).toBeUndefined();
    expect(process.env.AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(process.env.AWS_SHARED_CREDENTIALS_FILE).toMatch(/missing|nonexistent|does-not-exist/i);
  });
});

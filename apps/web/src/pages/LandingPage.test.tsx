// M5 slice 3: landing page, journey J-1 (FRONTEND 3, 4.1; TESTING 10 J-1).
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import en from '../locales/en/common.json';
import { renderApp } from '../test-utils.js';
import { FORBIDDEN } from '../../../../tests/lint/forbidden.js';

afterEach(cleanup);

const section = (name: string) => screen.getByRole('region', { name });
const offline = async () => Promise.reject(new TypeError('Failed to fetch'));

describe('landing page (J-1)', () => {
  it('leads with the promise as the only h1 and a primary "Check a circular" action to /check', () => {
    renderApp('/');
    const h1 = screen.getAllByRole('heading', { level: 1 });
    expect(h1).toHaveLength(1);
    expect(h1[0]!.textContent).toBe('Upload the circular. Verify the order. Understand what actually applies.');
    const cta = within(screen.getByRole('main')).getByRole('link', { name: en.shell.checkCircular });
    expect(cta.getAttribute('href')).toBe('/check');
  });

  it('offers "Try a sample" as a secondary link to the samples on the check page', async () => {
    renderApp('/');
    const link = within(screen.getByRole('main')).getByRole('link', { name: en.landing.trySample });
    expect(link.getAttribute('href')).toBe('/check#try-sample');
    await userEvent.click(link);
    expect(await screen.findByRole('region', { name: 'Try a sample' })).toBeTruthy();
  });

  it('explains the three steps in order', () => {
    renderApp('/');
    const steps = within(section(en.landing.howTitle)).getAllByRole('listitem');
    expect(steps.map((s) => s.querySelector('p')!.textContent)).toEqual([
      `1. ${en.landing.step1Title}`,
      `2. ${en.landing.step2Title}`,
      `3. ${en.landing.step3Title}`,
    ]);
    expect(within(section(en.landing.howTitle)).getByRole('list').tagName).toBe('OL');
  });

  it('lists the four things the tool will never do, with the owner-approved limits', () => {
    renderApp('/');
    const never = section(en.landing.neverTitle);
    expect(within(never).getAllByRole('listitem')).toHaveLength(4);
    const text = never.textContent!;
    expect(text).toContain("This result does not determine the school's operating status.");
    expect(text).toContain('Saved copies can be out of date.');
    expect(text).toContain('does not mean the circular is false');
    expect(text).toContain('name, phone number');
  });

  it('the example result is clearly labelled and kept inside its own figure', () => {
    renderApp('/');
    const example = section(en.landing.exampleTitle);
    const figure = within(example).getByRole('figure');
    expect(within(figure).getByText('Example, not a real order')).toBeTruthy();
    expect(figure.getAttribute('aria-describedby')).toBe('example-note');
    expect(within(figure).getByText(en.landing.exampleNote)).toBeTruthy();
    // The verdict wording appears only inside the labelled example, never as a claim of the page.
    const matches = screen.getAllByText(en.verdict.MATCH.title);
    expect(matches.every((m) => figure.contains(m))).toBe(true);
  });

  it('shows the persistent "not an official government service" statement and index freshness', async () => {
    renderApp('/');
    expect(screen.getByRole('note').textContent).toContain(en.notice.independent);
    await waitFor(() => expect(document.querySelector('header p[data-state="current"], header p[data-state="stale"]')).toBeTruthy());
  });

  it('stays fully usable when the backend is unreachable', async () => {
    renderApp('/', offline);
    await waitFor(() => expect(document.querySelector('header p[data-state="error"]')).toBeTruthy());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(en.app.promise);
    expect(section(en.landing.neverTitle)).toBeTruthy();
    await userEvent.setup().click(within(screen.getByRole('main')).getByRole('link', { name: en.shell.checkCircular }));
    expect((await screen.findByRole('heading', { level: 1, name: en.page.check })).textContent).toBe(en.page.check);
  });

  it('uses no forbidden wording (and never "live") in any badge state', async () => {
    for (const fetch of [undefined, offline]) {
      const { container, unmount } = renderApp('/', fetch);
      await waitFor(() => expect(container.querySelector('header p[data-state]:not([data-state="loading"])')).toBeTruthy());
      for (const re of [...FORBIDDEN, /\blive\b/i]) expect(container.textContent).not.toMatch(re);
      unmount();
    }
  });
});

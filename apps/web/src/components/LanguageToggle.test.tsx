// M6 slice 5: English ⇄ Hindi (FRONTEND 5 LanguageToggle, 9 language attributes, 11). The Hindi copy loads on first
// use; the choice is remembered; dates keep Western digits; names of offices switch script.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createI18n, LANG_KEY, preferredLang, setLanguage } from '../i18n.js';
import { authorityLabel, formatDate } from '../lib/format.js';
import { setCurrentLang } from '../lib/locale.js';
import { renderApp } from '../test-utils.js';
import hiCommon from '../locales/hi/common.json';
import hiPage from '../locales/hi/result.json';
import en from '../locales/en/common.json';

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.lang = 'en';
  setCurrentLang('en');
});

describe('language toggle', () => {
  it('switches the whole shell and page to Hindi and back, sets <html lang>, and remembers the choice', async () => {
    renderApp('/about');
    await screen.findByRole('heading', { level: 1, name: en.page.about });
    const group = screen.getByRole('group', { name: en.shell.language });
    const english = within(group).getByRole('button', { name: 'English' });
    const hindi = within(group).getByRole('button', { name: 'हिन्दी' });
    expect(english.getAttribute('aria-pressed')).toBe('true');
    expect(hindi.getAttribute('lang')).toBe('hi');
    await userEvent.click(hindi);
    expect(await screen.findByRole('heading', { level: 1, name: hiCommon.page.about })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain(hiCommon.notice.independent);
    expect(document.body.textContent).toContain(hiPage.about.ai1);
    expect(document.documentElement.lang).toBe('hi');
    expect(localStorage.getItem(LANG_KEY)).toBe('hi');
    expect(within(screen.getByRole('group', { name: hiCommon.shell.language })).getByRole('button', { name: 'हिन्दी' }).getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(within(screen.getByRole('group', { name: hiCommon.shell.language })).getByRole('button', { name: 'English' }));
    await screen.findByRole('heading', { level: 1, name: en.page.about });
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem(LANG_KEY)).toBe('en');
  });

  it('the default comes from storage, else the browser language; a broken storage is ignored', () => {
    localStorage.setItem(LANG_KEY, 'hi');
    expect(preferredLang()).toBe('hi');
    localStorage.setItem(LANG_KEY, 'fr');
    expect(preferredLang()).toBe(/^hi\b/i.test(navigator.language) ? 'hi' : 'en');
    const orig = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('blocked');
    };
    try {
      expect(['en', 'hi']).toContain(preferredLang());
    } finally {
      Storage.prototype.getItem = orig;
    }
  });

  it('in Hindi, dates keep Western digits and office names use their Hindi names', async () => {
    const i18n = createI18n();
    await setLanguage(i18n, 'hi');
    const d = formatDate('2026-12-21')!;
    expect(d).toMatch(/21/);
    expect(d).toMatch(/2026/);
    expect(d).not.toMatch(/[०-९]/);
    expect(authorityLabel('DM_LUCKNOW')).toBe('जिलाधिकारी, लखनऊ');
    expect(i18n.t('order.start.AFTER', { time: '09:30' })).toBe('कक्षाएँ 09:30 बजे के बाद शुरू');
  });

  it('the landing page switches to Hindi from the header', async () => {
    renderApp('/');
    await userEvent.click(within(screen.getByRole('group', { name: en.shell.language })).getByRole('button', { name: 'हिन्दी' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(hiCommon.app.promise));
  });
});

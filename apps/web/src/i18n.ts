// i18n (FRONTEND 11). English is the source of truth and loads with the app. Hindi (M6, drafted for native review:
// locales/hi/REVIEW.md) loads only when chosen, as one lazy chunk, so the initial bundle stays within budget. The
// choice is remembered in localStorage (guarded); the default comes from navigator.language. `<html lang>` follows it.
import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en/common.json';
import { setCurrentLang, type Lang } from './lib/locale.js';

export const LANG_KEY = 'ksh.lang';

export function createI18n(): i18n {
  const instance = i18next.createInstance();
  void instance.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: 'en',
    ns: ['common'],
    defaultNS: 'common',
    resources: { en: { common: en } },
    interpolation: { escapeValue: false },
    returnNull: false,
    initAsync: false,
  });
  setCurrentLang('en');
  return instance;
}

/** The remembered choice, else the browser's language; storage failures are ignored. */
export function preferredLang(): Lang {
  try {
    const saved = globalThis.localStorage?.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'hi') return saved;
  } catch {
    // storage unavailable: fall through
  }
  const nav = typeof navigator === 'undefined' ? '' : (navigator.language ?? '');
  return /^hi\b/i.test(nav) ? 'hi' : 'en';
}

/** Switches the language, loading the Hindi copy (all of it, page copy included) the first time. */
export async function setLanguage(instance: i18n, lang: Lang, opts: { remember?: boolean } = {}): Promise<void> {
  if (lang === 'hi' && !instance.hasResourceBundle('hi', 'common')) {
    const [common, page] = await Promise.all([import('./locales/hi/common.json'), import('./locales/hi/result.json')]);
    instance.addResourceBundle('hi', 'common', { ...common.default, ...page.default }, true, true);
  }
  setCurrentLang(lang);
  await instance.changeLanguage(lang);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  if (opts.remember) {
    try {
      globalThis.localStorage?.setItem(LANG_KEY, lang);
    } catch {
      // storage unavailable: the choice lasts for this visit only
    }
  }
}

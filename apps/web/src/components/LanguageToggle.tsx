// Language switch (FRONTEND 5 LanguageToggle, 11): two 44 px buttons, the active one marked with aria-pressed. Each
// label is in its own language and script. Remembered in localStorage.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setLanguage } from '../i18n.js';
import type { Lang } from '../lib/locale.js';

export function LanguageToggle() {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const active = i18n.language === 'hi' ? 'hi' : 'en';
  const choose = (lang: Lang) => {
    if (lang === active || busy) return;
    setBusy(true);
    void setLanguage(i18n, lang, { remember: true }).finally(() => setBusy(false));
  };
  const btn = (lang: Lang, label: string) => (
    <button
      type="button"
      lang={lang}
      aria-pressed={active === lang}
      onClick={() => choose(lang)}
      className={`min-h-11 min-w-11 px-3 ${active === lang ? 'bg-primary font-semibold text-white' : 'bg-surface text-primary'}`}
    >
      {label}
    </button>
  );
  return (
    <div role="group" aria-label={t('shell.language')} aria-busy={busy || undefined} className="inline-flex overflow-hidden rounded-lg border border-primary">
      {btn('en', 'English')}
      {btn('hi', 'हिन्दी')}
    </div>
  );
}

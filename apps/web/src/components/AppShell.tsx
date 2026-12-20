// Header (with the language toggle and the IndexStatusBadge), footer, skip link and <main id="main"> (FRONTEND 2,
// 5, 9, 11).
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation } from 'react-router';
import { DisclaimerBar } from './DisclaimerBar.js';
import { IndexStatusBadge } from './IndexStatusBadge.js';
import { LanguageToggle } from './LanguageToggle.js';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `inline-flex min-h-11 items-center rounded-lg px-3 text-primary underline-offset-4 hover:underline ${isActive ? 'font-semibold underline' : ''}`;

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const onResult = /^\/check\/[^/]+$/.test(pathname);
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-3">
        {t('shell.skipToContent')}
      </a>
      <header className="border-b border-hairline bg-surface">
        <div className="mx-auto flex max-w-[960px] flex-wrap items-center justify-between gap-2 px-4 py-3 md:px-6">
          {/* The visible names are the link's name (WCAG 2.5.3, label in name); "home page" is added for screen readers. */}
          <Link to="/" className="inline-flex min-h-11 items-center gap-2 text-lg font-bold text-ink no-underline">
            <span lang="hi">{t('app.nameHi')}</span>
            <span aria-hidden="true" className="text-hairline">/</span>
            <span lang="en">{t('app.name')}</span>
            <span className="sr-only">{`, ${t('shell.homeLink')}`}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <nav aria-label={t('shell.primaryNav')}>
              <ul className="flex flex-wrap gap-1">
                <li><NavLink to="/orders" className={navClass}>{t('shell.savedOrders')}</NavLink></li>
                <li><NavLink to="/about" end className={navClass}>{t('shell.howItWorks')}</NavLink></li>
              </ul>
            </nav>
            <LanguageToggle />
          </div>
          <div className="w-full">
            <IndexStatusBadge />
          </div>
        </div>
      </header>
      <DisclaimerBar variant={onResult ? 'compact' : 'full'} />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[720px] flex-1 px-4 py-6 md:px-6">
        {children}
      </main>
      <footer className="border-t border-hairline bg-surface text-sm text-muted">
        <div className="mx-auto max-w-[960px] space-y-2 px-4 py-6 md:px-6">
          <nav aria-label={t('shell.footerNav')}>
            <ul className="flex flex-wrap gap-x-4">
              <li><Link to="/privacy" className="inline-flex min-h-11 items-center text-primary underline">{t('shell.privacy')}</Link></li>
              <li><Link to="/about" className="inline-flex min-h-11 items-center text-primary underline">{t('shell.about')}</Link></li>
              <li><Link to="/about#ai" className="inline-flex min-h-11 items-center text-primary underline">{t('shell.aiUse')}</Link></li>
            </ul>
          </nav>
          <p>{t('notice.independent')}</p>
          <p>{t('shell.credit')}</p>
        </div>
      </footer>
    </div>
  );
}

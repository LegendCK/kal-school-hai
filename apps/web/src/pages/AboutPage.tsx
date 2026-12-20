// How it works `/about` (FRONTEND 4.5; M6): method in plain language, the six results, why "not found" is not
// "false", known limits, and the AI-tool disclosure the hackathon requires (`#ai`, linked from the footer).
// Lazy-loaded route; its copy loads with the page (lib/lazy-copy).
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { VERDICT_STYLES } from '../lib/verdict.js';
import { REPO_URL } from '../lib/links.js';
import { usePageCopy } from '../lib/lazy-copy.js';

const VERDICTS = Object.keys(VERDICT_STYLES) as (keyof typeof VERDICT_STYLES)[];


function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="space-y-2">
      <h2 id={`${id}-title`} className="text-[22px] font-semibold leading-[30px]">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function AboutPage() {
  usePageCopy();
  const { t } = useTranslation();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.();
  }, [hash]);
  const limits = t('about.limits', { returnObjects: true }) as string[];
  return (
    <article aria-labelledby="page-title" className="space-y-8">
      <header className="space-y-2">
        <h1 id="page-title" className="text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">
          {t('page.about')}
        </h1>
        <p>{t('about.intro')}</p>
      </header>
      <Part id="what" title={t('about.whatTitle')}>
        <ol className="list-decimal space-y-1 pl-5">
          <li>{t('about.what1')}</li>
          <li>{t('about.what2')}</li>
          <li>{t('about.what3')}</li>
        </ol>
      </Part>
      <Part id="saved" title={t('about.savedTitle')}>
        <p>{t('about.saved1')}</p>
        <p className="font-semibold">{t('about.saved2')}</p>
      </Part>
      <Part id="outcomes" title={t('about.outcomesTitle')}>
        <dl className="space-y-2">
          {VERDICTS.map((v) => (
            <div key={v} data-verdict={v}>
              <dt className="font-semibold">{t(`verdict.${v}.title`)}</dt>
              <dd>{t(`about.outcomes.${v}`)}</dd>
            </div>
          ))}
        </dl>
      </Part>
      <Part id="not-found" title={t('about.notFoundTitle')}>
        <p>{t('about.notFound')}</p>
      </Part>
      <Part id="limits" title={t('about.limitsTitle')}>
        <ul className="list-disc space-y-1 pl-5">
          {limits.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </Part>
      <Part id="ai" title={t('about.aiTitle')}>
        <p>{t('about.ai1')}</p>
        <p>{t('about.ai2')}</p>
        <p>{t('about.ai3')}</p>
        <p>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="text-primary underline">
            {t('about.repo')}
          </a>
        </p>
      </Part>
    </article>
  );
}

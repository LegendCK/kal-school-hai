// Privacy and disclaimer `/privacy` (FRONTEND 4.6; M6): what is kept and for how long, what is never asked for, logs,
// deletion, and the disclaimer. States the local version's behaviour separately from the cloud design.
import { useTranslation } from 'react-i18next';
import { usePageCopy } from '../lib/lazy-copy.js';
import { REPO_URL } from '../lib/links.js';

export function PrivacyPage() {
  usePageCopy();
  const { t } = useTranslation();
  const store = t('privacyPage.store', { returnObjects: true }) as string[];
  const h2 = 'text-[22px] font-semibold leading-[30px]';
  return (
    <article aria-labelledby="page-title" className="space-y-6">
      <h1 id="page-title" className="text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">
        {t('page.privacy')}
      </h1>
      <p>{t('privacyPage.intro')}</p>
      <section aria-labelledby="store-title" className="space-y-2">
        <h2 id="store-title" className={h2}>{t('privacyPage.storeTitle')}</h2>
        <ul className="list-disc space-y-1 pl-5">
          {store.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="not-title" className="space-y-2">
        <h2 id="not-title" className={h2}>{t('privacyPage.notTitle')}</h2>
        <p>{t('privacyPage.not')}</p>
      </section>
      <section aria-labelledby="long-title" className="space-y-2">
        <h2 id="long-title" className={h2}>{t('privacyPage.howLongTitle')}</h2>
        <p>{t('privacyPage.howLong1')}</p>
        <p>{t('privacyPage.howLong2')}</p>
      </section>
      <section aria-labelledby="delete-title" className="space-y-2">
        <h2 id="delete-title" className={h2}>{t('privacyPage.deleteTitle')}</h2>
        <p>{t('privacyPage.delete')}</p>
      </section>
      <section aria-labelledby="logs-title" className="space-y-2">
        <h2 id="logs-title" className={h2}>{t('privacyPage.logsTitle')}</h2>
        <p>{t('privacyPage.logs')}</p>
      </section>
      <section aria-labelledby="disclaimer-title" className="space-y-2">
        <h2 id="disclaimer-title" className={h2}>{t('privacyPage.disclaimerTitle')}</h2>
        <p>{t('privacyPage.disclaimer')}</p>
        <p>
          <a href={`${REPO_URL}/issues`} target="_blank" rel="noopener noreferrer" className="text-primary underline">
            {t('privacyPage.contact')}
          </a>
        </p>
      </section>
    </article>
  );
}

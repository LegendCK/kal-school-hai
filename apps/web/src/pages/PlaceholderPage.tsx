// Routes whose content belongs to later slices (landing, check, result, orders) or M6 (order detail, about, privacy).
// Each still renders exactly one <h1> so the shell and routing can be tested now.
import { useTranslation } from 'react-i18next';

export function PlaceholderPage({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title" className="text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">{t(titleKey)}</h1>
      <p className="mt-4 text-muted">{t('page.comingSoon')}</p>
    </section>
  );
}

import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title" className="text-[28px] font-bold leading-9">{t('notFound.title')}</h1>
      <p className="mt-4">{t('notFound.body')}</p>
      <p className="mt-6"><Link to="/" className="text-primary underline">{t('notFound.home')}</Link></p>
    </section>
  );
}

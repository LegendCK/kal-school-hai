// Persistent "not official, saved copies" statement (FRONTEND 1, 5). Compact on result pages, full elsewhere.
import { useTranslation } from 'react-i18next';

export function DisclaimerBar({ variant = 'full' }: { variant?: 'compact' | 'full' }) {
  const { t } = useTranslation();
  return (
    <div role="note" aria-label={t('notice.independent')} className="border-b border-hairline bg-surface px-4 py-2 text-sm text-muted md:px-6">
      <div className="mx-auto max-w-[960px]">
        <p className="font-semibold text-ink">{t('notice.independent')}</p>
        {variant === 'full' ? <p>{t('notice.notLive')}</p> : <p>{t('notice.outOfDate')}</p>}
      </div>
    </div>
  );
}

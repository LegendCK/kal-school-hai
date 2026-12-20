// Sticky submit on mobile, inline from 768 px; shows the current stage and upload progress (FRONTEND 5).
import { useTranslation } from 'react-i18next';

export function SubmitBar({ busy, stageKey, percent }: { busy: boolean; stageKey: string | null; percent: number | null }) {
  const { t } = useTranslation();
  return (
    <div className="sticky bottom-0 -mx-4 border-t border-hairline bg-paper px-4 py-3 md:static md:mx-0 md:border-0 md:px-0">
      <div role="status" aria-live="polite" className="min-h-6 text-sm">
        {busy && stageKey ? (
          <span>
            {t(stageKey)}
            {percent !== null ? ` · ${t('check.uploadPercent', { percent })}` : '…'}
          </span>
        ) : null}
      </div>
      {busy && percent !== null ? <progress max={100} value={percent} className="mt-1 h-2 w-full" aria-label={t('check.uploadPercent', { percent })} /> : null}
      <button type="submit" disabled={busy} aria-busy={busy || undefined} className="mt-2 inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-primary px-6 font-semibold text-white disabled:opacity-60 md:w-auto">
        {t('check.submit')}
      </button>
    </div>
  );
}

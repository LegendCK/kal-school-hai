// "Try a sample" (FRONTEND 4.2, 12 "Samples"). Lists the labelled samples with the fixed selection each one is checked
// for; running one uploads the sample file through the normal check. The expected outcome is never shown in advance.
import { useTranslation } from 'react-i18next';
import { classLabel, formatDate, schoolTypeLabel } from '../lib/format.js';
import { SAMPLES, type Sample } from '../samples/samples.js';

export function SamplePanel({ onRun, busyId, disabled, errorKey }: { onRun: (s: Sample) => void; busyId: string | null; disabled: boolean; errorKey: string | null }) {
  const { t } = useTranslation();
  return (
    <section id="try-sample" aria-labelledby="sample-title" className="rounded-xl border border-dashed border-[#718096] bg-surface p-4">
      <h2 id="sample-title" className="text-lg font-semibold">
        {t('sample.title')}
      </h2>
      <p className="mt-1 text-sm text-muted">{t('sample.intro')}</p>
      <ul className="mt-3 space-y-3">
        {SAMPLES.map((s) => (
          <li key={s.id} data-sample={s.id} className="rounded-lg border border-hairline p-3">
            <p className="font-semibold">{t(`sample.items.${s.id}.title`)}</p>
            <p className="text-sm">{t(`sample.items.${s.id}.body`)}</p>
            <p className="text-sm text-muted">
              {t('sample.selection', { class: classLabel(t, s.query.classLevel), schoolType: schoolTypeLabel(t, s.query.schoolCategory), date: formatDate(s.query.targetDate) })}
            </p>
            <button
              type="button"
              onClick={() => onRun(s)}
              disabled={disabled}
              aria-busy={busyId === s.id || undefined}
              aria-label={`${t('sample.run')}: ${t(`sample.items.${s.id}.title`)}`}
              className="mt-2 min-h-11 rounded-lg border border-primary px-4 font-semibold text-primary disabled:opacity-60"
            >
              {t('sample.run')}
            </button>
          </li>
        ))}
      </ul>
      {errorKey ? (
        <p role="alert" className="mt-3 font-semibold text-[#7F1D1D]">
          {t(errorKey)}
        </p>
      ) : null}
    </section>
  );
}

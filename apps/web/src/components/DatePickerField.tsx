// Native date input with min/max and "Today"/"Tomorrow" quick buttons (FRONTEND 5). Dates are India dates.
import type { UseFormRegisterReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

export function DatePickerField(props: {
  field: UseFormRegisterReturn;
  min: string;
  max: string;
  today: string;
  tomorrow: string;
  onQuickPick: (date: string) => void;
  error?: string | undefined;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const describedBy = ['date-help', props.error ? 'date-error' : ''].filter(Boolean).join(' ');
  return (
    <div>
      <label htmlFor="target-date" className="block font-semibold">
        {t('check.dateLabel')}
      </label>
      <p id="date-help" className="text-sm text-muted">
        {t('check.dateHelp')}
      </p>
      <input
        id="target-date"
        type="date"
        min={props.min}
        max={props.max}
        disabled={props.disabled}
        aria-describedby={describedBy}
        aria-invalid={props.error ? true : undefined}
        className="mt-2 block min-h-12 w-full rounded-lg border border-border bg-surface px-3"
        {...props.field}
      />
      <div className="mt-2 flex gap-2">
        <button type="button" disabled={props.disabled} onClick={() => props.onQuickPick(props.today)} className="min-h-11 rounded-lg border border-border px-4">
          {t('check.today')}
        </button>
        <button type="button" disabled={props.disabled} onClick={() => props.onQuickPick(props.tomorrow)} className="min-h-11 rounded-lg border border-border px-4">
          {t('check.tomorrow')}
        </button>
      </div>
      {props.error ? (
        <p id="date-error" className="mt-2 text-sm font-semibold text-[#7F1D1D]">
          {t(props.error)}
        </p>
      ) : null}
    </div>
  );
}

// 13 class options, Pre-primary to 12 (FRONTEND 5). Native radios in a fieldset: keyboard and screen-reader friendly.
import type { UseFormRegisterReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

export const CLASS_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

export function ClassPicker({ field, error, disabled }: { field: UseFormRegisterReturn; error?: string | undefined; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <fieldset aria-describedby={error ? 'class-error' : undefined} aria-invalid={error ? true : undefined} disabled={disabled}>
      <legend className="font-semibold">{t('check.classLabel')}</legend>
      <div className="mt-2 grid grid-cols-4 gap-2">
        {CLASS_LEVELS.map((n) => (
          <label key={n} className={`flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-border bg-surface px-2 text-center text-sm has-checked:border-primary has-checked:bg-primary has-checked:text-white ${n === 0 ? 'col-span-4' : ''}`}>
            <input type="radio" value={String(n)} className="sr-only" {...field} />
            {n === 0 ? t('check.classPrePrimary') : t('check.classN', { n })}
          </label>
        ))}
      </div>
      {error ? (
        <p id="class-error" className="mt-2 text-sm font-semibold text-[#7F1D1D]">
          {t(error)}
        </p>
      ) : null}
    </fieldset>
  );
}

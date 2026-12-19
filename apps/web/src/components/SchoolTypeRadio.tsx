// School type, 4 options with helper text (FRONTEND 5). Values are the API's UserSchoolCategory.
import { USER_SCHOOL_CATEGORIES } from '@ksh/shared';
import type { UseFormRegisterReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';

export function SchoolTypeRadio({ field, error, disabled }: { field: UseFormRegisterReturn; error?: string | undefined; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <fieldset aria-describedby={error ? 'school-type-error' : undefined} aria-invalid={error ? true : undefined} disabled={disabled}>
      <legend className="font-semibold">{t('check.schoolTypeLabel')}</legend>
      <div className="mt-2 space-y-2">
        {USER_SCHOOL_CATEGORIES.map((c) => (
          <label key={c} className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-border bg-surface p-3 has-checked:border-primary has-checked:border-2">
            <input type="radio" value={c} className="mt-1 size-5" aria-describedby={`school-type-${c}-help`} {...field} />
            <span>
              <span className="block font-semibold">{t(`check.schoolType.${c}.label`)}</span>
              <span id={`school-type-${c}-help`} className="block text-sm text-muted">
                {t(`check.schoolType.${c}.help`)}
              </span>
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p id="school-type-error" className="mt-2 text-sm font-semibold text-[#7F1D1D]">
          {t(error)}
        </p>
      ) : null}
    </fieldset>
  );
}

// Assisted correction (BACKEND 6.11, owner decision 19 Dec 2026; M6). On a REVIEW_REQUIRED result whose issue date or
// reference number could not be read (absent, or readable in more than one way), the parent may type the value
// exactly as printed on their copy. The API keeps it apart from what was read, uses it only to find the saved order,
// and runs the same fixed rules again at once (H-0..H-2). Nothing here is sent to anyone for review: the page says
// so, asks for no name or note, and shows the assisted result as a second, labelled result beside the unchanged one.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { ApiError } from '../../api/client.js';
import { useApiClient } from '../../api/context.js';
import type { ReviewView, Verification } from '../../api/schemas.js';
import { verificationApi } from '../../api/verifications.js';
import { fieldLabel, formatDate } from '../../lib/format.js';
import { OrderCard } from './OrderCard.js';
import { VerdictBanner, useDistrictOrders } from './ResultView.js';

type Field = 'issueDate' | 'orderNumber';
const FIELDS: Field[] = ['issueDate', 'orderNumber'];
const Status = z.object({ status: z.enum(['FOUND', 'AMBIGUOUS', 'ABSENT']), candidates: z.array(z.unknown()).optional() }).loose();
const Extraction = z.object({ fields: z.object({ issueDate: Status, orderNumber: Status }).loose() }).loose();

export const reviewKey = (id: string) => ['review', id] as const;

/** The fields a person may type: the ones the document did not give a single readable value for. */
export function correctableFields(extraction: unknown): { field: Field; candidates: string[] }[] {
  const x = Extraction.safeParse(extraction);
  if (!x.success) return [];
  return FIELDS.filter((f) => x.data.fields[f].status !== 'FOUND').map((f) => ({ field: f, candidates: (x.data.fields[f].candidates ?? []).map(String) }));
}

function display(field: Field, value: string | null | undefined, partial = false, t: ReturnType<typeof useTranslation>['t']) {
  if (value === null || value === undefined) return t('assisted.notRead');
  if (partial) return t('assisted.partial', { value });
  return field === 'issueDate' ? (formatDate(value) ?? value) : value;
}

function Typed({ review }: { review: ReviewView }) {
  const { t } = useTranslation();
  const rows = review.fields.filter((f) => f.userEntered);
  if (!rows.length) return null;
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{t('assisted.typedTitle')}</h3>
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr>
            <th scope="col" className="p-2">{t('result.colField')}</th>
            <th scope="col" className="p-2">{t('assisted.colRead')}</th>
            <th scope="col" className="p-2">{t('assisted.colTyped')}</th>
            <th scope="col" className="p-2">{t('assisted.colSaved')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.field} data-field={f.field} data-outcome={f.userEntered!.outcome} className="border-t border-hairline align-top">
              <th scope="row" className="p-2">{fieldLabel(t, f.field)}</th>
              <td className="p-2">{f.ocr?.status === 'FOUND' ? display(f.field, f.ocr.value, false, t) : t('assisted.notRead')}</td>
              <td className="p-2">
                <span className="font-semibold">{display(f.field, f.userEntered!.value, false, t)}</span>
                <span className="block text-xs">{t(`assisted.outcome.${f.userEntered!.outcome}`)}</span>
              </td>
              <td className="p-2">{f.official ? display(f.field, f.official.value, f.official.partial, t) : t('assisted.notRead')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AssistedResultView({ review, district }: { review: ReviewView; district: string }) {
  const { t } = useTranslation();
  const { all } = useDistrictOrders(district);
  const r = review.assistedResult;
  if (!r) return review.fields.some((f) => f.userEntered) ? <p>{t('assisted.nothingChanged')}</p> : null;
  const ids = [...new Set([r.matchedOrderId, r.successorOrderId].filter((x): x is string => x !== null))];
  return (
    <div className="space-y-3" data-testid="assisted-result">
      <VerdictBanner result={r} assisted />
      <ul className="list-disc space-y-1 pl-5">
        {r.reasonCodes.map((c) => (
          <li key={c} data-reason={c}>
            {t(`reason.${c}`)}
          </li>
        ))}
        {r.warnings
          .filter((w) => w === 'W_USER_ENTERED_VALUE_USED')
          .map((w) => (
            <li key={w} data-warning={w}>
              {t(`reason.${w}`)}
            </li>
          ))}
      </ul>
      {ids.map((id) => {
        const o = all.get(id);
        return o ? <OrderCard key={id} order={o} headingLevel={4} /> : null;
      })}
      <p className="text-sm">{t('assisted.resultNote')}</p>
    </div>
  );
}

export function AssistedReview({ verification }: { verification: Verification }) {
  const { t } = useTranslation();
  const api = verificationApi(useApiClient());
  const qc = useQueryClient();
  const id = verification.verificationId;
  const fields = correctableFields(verification.extraction);
  const review = useQuery({ queryKey: reviewKey(id), queryFn: ({ signal }) => api.review(id, { signal }), retry: false, staleTime: Infinity, enabled: fields.length > 0 });
  const [values, setValues] = useState<Record<Field, string>>({ issueDate: '', orderNumber: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const submit = useMutation({
    mutationFn: async (entries: { field: Field; value: string }[]) => {
      let last: ReviewView | null = null;
      for (const e of entries) last = await api.addCorrection(id, e);
      return last!;
    },
    onSuccess: (data) => qc.setQueryData(reviewKey(id), data),
  });
  if (!fields.length) return null;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const entries = fields.map(({ field }) => ({ field, value: values[field].trim() })).filter((x) => x.value !== '');
    if (!entries.length) return setFormError(t('assisted.empty'));
    if (entries.some((x) => x.field === 'issueDate' && !/^\d{4}-\d{2}-\d{2}$/.test(x.value))) return setFormError(t('assisted.invalidDate'));
    submit.mutate(entries);
  };
  const apiError = submit.error ? t(submit.error instanceof ApiError ? submit.error.messageKey : 'error.INTERNAL') : null;

  return (
    <section aria-labelledby="assisted-title" className="space-y-3 rounded-xl border border-dashed border-[#6B46C1] bg-surface p-4" data-testid="assisted-review">
      <h2 id="assisted-title" className="text-lg font-semibold">
        {t('assisted.title')}
      </h2>
      <p>{t('assisted.intro')}</p>
      <p className="text-sm">{t('assisted.how')}</p>
      <p className="text-sm font-semibold">{t('assisted.noGuess')}</p>
      <form onSubmit={onSubmit} noValidate className="space-y-3">
        {fields.map(({ field, candidates }) => (
          <div key={field}>
            <label htmlFor={`assisted-${field}`} className="block font-semibold">
              {t(`assisted.${field}Label`)}
            </label>
            {candidates.length ? (
              <p id={`assisted-${field}-hint`} className="text-sm text-muted">
                {t('assisted.candidates', { values: candidates.map((c) => display(field, c, false, t)).join(', ') })}
              </p>
            ) : null}
            <input
              id={`assisted-${field}`}
              type={field === 'issueDate' ? 'date' : 'text'}
              value={values[field]}
              maxLength={field === 'orderNumber' ? 60 : undefined}
              autoComplete="off"
              aria-describedby={candidates.length ? `assisted-${field}-hint` : undefined}
              onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
              className="mt-1 min-h-12 w-full rounded-lg border border-border bg-surface px-3"
            />
          </div>
        ))}
        {formError || apiError ? (
          <p role="alert" className="font-semibold text-[#7F1D1D]">
            {formError ?? apiError}
          </p>
        ) : null}
        <button type="submit" disabled={submit.isPending} aria-busy={submit.isPending || undefined} className="min-h-12 rounded-lg bg-primary px-6 font-semibold text-white disabled:opacity-60">
          {submit.isPending ? t('assisted.submitting') : t('assisted.submit')}
        </button>
      </form>
      <div className="space-y-4" aria-live="polite">
        {review.data ? (
          <>
            <Typed review={review.data} />
            <AssistedResultView review={review.data} district={verification.query.districtCode} />
          </>
        ) : null}
      </div>
    </section>
  );
}

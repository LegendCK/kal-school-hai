// The result for a COMPLETE check (FRONTEND 4.3; journeys J-4..J-9). Built only from the engine's
// `VerificationResult` and the saved orders it names; nothing is inferred beyond them. In order: verdict banner,
// reasons, selection, comparison (CONFLICT), saved orders, applicable orders, what we read, warnings, and the
// standing statements, then (M6) the sources compared with and the rule trace. Diff cells open their evidence.
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleHelp, Eye, MapPin, Replace, Split, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ApiError } from '../../api/client.js';
import { useApiClient } from '../../api/context.js';
import { ordersApi } from '../../api/orders.js';
import type { OrderPublic, Verification } from '../../api/schemas.js';
import { classLabel, fieldLabel, fieldValueLabel, formatDate, formatInstant, schoolTypeLabel } from '../../lib/format.js';
import { VERDICT_STYLES, verdictCopyKeys, type VerdictIcon } from '../../lib/verdict.js';
import { sampleBySha } from '../../samples/samples.js';
import { AssistedReview } from './AssistedReview.js';
import { EvidenceDetails, EvidenceSources, HowWeDecided } from './Evidence.js';
import { OrderCard } from './OrderCard.js';
import { ReadSummary } from './ReadSummary.js';

const ICONS: Record<VerdictIcon, LucideIcon> = { 'check-circle': CircleCheck, split: Split, replace: Replace, 'circle-help': CircleHelp, eye: Eye, 'map-pin': MapPin };
const BORDER = { solid: 'border-solid', double: 'border-double', dashed: 'border-dashed', dotted: 'border-dotted' } as const;
const SCHOOL_NOTICE = 'W_SCHOOL_NOTICE_NOT_COVERED';

export const ordersKey = (district: string) => ['orders', district] as const;

type Result = NonNullable<Verification['result']>;

/** The district's saved orders (one shared, cached request), and a map of them by id. */
export function useDistrictOrders(district: string) {
  const api = ordersApi(useApiClient());
  const orders = useQuery({ queryKey: ordersKey(district), queryFn: ({ signal }) => api.districtOrders(district, { signal }), staleTime: 60_000, retry: false });
  const all = new Map<string, OrderPublic>([...(orders.data?.orders ?? []), ...(orders.data?.knownLeads ?? [])].map((o) => [o.orderId, o]));
  return { orders, all };
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The verdict banner. `assisted`: the second banner for the result using a typed value (h3, its own ids, labelled). */
export function VerdictBanner({ result, assisted = false }: { result: Result; assisted?: boolean }) {
  const { t } = useTranslation();
  const style = VERDICT_STYLES[result.verdict];
  const Icon = ICONS[style.icon];
  const keys = verdictCopyKeys(result.verdict);
  const differs = result.verdict === 'CONFLICT' ? [...new Set(result.diffs.map((d) => fieldLabel(t, d.field)).filter((l): l is string => l !== null))] : [];
  const H = assisted ? 'h3' : 'h2';
  const titleId = assisted ? 'assisted-verdict-title' : 'verdict-title';
  return (
    <section
      aria-labelledby={titleId}
      data-testid={assisted ? 'assisted-banner' : 'verdict-banner'}
      data-verdict={result.verdict}
      className={`rounded-xl border-4 p-4 ${BORDER[style.borderPattern]}`}
      style={{ color: style.text, background: style.background, borderColor: style.border }}
    >
      {assisted ? <p className="mb-1 text-sm font-semibold uppercase">{t('assisted.resultTitle')}</p> : null}
      <H id={titleId} className="flex items-start gap-2 text-xl font-bold">
        <Icon aria-hidden="true" className="mt-1 size-6 shrink-0" />
        <span>{t(keys.title)}</span>
      </H>
      {differs.length ? <p className="mt-2 font-semibold">{t('result.differsOn', { fields: differs.join(', ') })}</p> : null}
      <p className="mt-2">{t(keys.meaning)}</p>
      <p className="mt-2">{t(keys.notMeaning)}</p>
    </section>
  );
}

function DiffTable({ result, district }: { result: Result; district: string }) {
  const { t } = useTranslation();
  const { all } = useDistrictOrders(district);
  const rows = result.diffs.filter((d) => fieldLabel(t, d.field) !== null);
  if (!rows.length) return null;
  return (
    <Section id="compare-title" title={t('result.compareTitle')}>
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr>
            <th scope="col" className="p-2">{t('result.colField')}</th>
            <th scope="col" className="p-2">{t('result.colYours')}</th>
            <th scope="col" className="p-2">{t('result.colOfficial')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d, i) => (
            <tr key={`${d.field}-${d.clauseId ?? ''}-${i}`} data-differs="true" className="border-l-4 border-dashed border-[#C53030] bg-[#FDECEC]">
              <th scope="row" className="p-2">
                {fieldLabel(t, d.field)} <span className="block text-xs font-semibold uppercase">{t('result.differs')}</span>
              </th>
              <td className="p-2">
                {fieldValueLabel(t, d.field, d.uploadedValue)}
                <EvidenceDetails evidenceId={d.uploadedEvidenceId} evidence={result.evidence} orders={all} />
              </td>
              <td className="p-2">
                {fieldValueLabel(t, d.field, d.officialValue)}
                <EvidenceDetails evidenceId={d.officialEvidenceId} evidence={result.evidence} orders={all} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{t('result.compareGuidance')}</p>
    </Section>
  );
}

/** Saved orders the result names, by role; the cards wait for the district's order list. */
function SavedOrders({ result, district }: { result: Result; district: string }) {
  const { t } = useTranslation();
  const { orders, all } = useDistrictOrders(district);
  const card = (id: string) => {
    const o = all.get(id);
    return o ? <OrderCard key={id} order={o} /> : <p key={id} className="rounded-xl border border-hairline p-4 text-muted">{t('result.orderMissing')}</p>;
  };
  const v = result.verdict;
  const groups: { id: string; title: string; ids: string[]; note?: ReactNode }[] = [];
  if (result.matchedOrderId && (v === 'MATCH' || v === 'CONFLICT' || v === 'NOT_APPLICABLE')) groups.push({ id: 'matched-title', title: t('result.matchedTitle'), ids: [result.matchedOrderId] });
  if (v === 'SUPERSEDED') {
    if (result.matchedOrderId) groups.push({ id: 'older-title', title: t('result.olderTitle'), ids: [result.matchedOrderId] });
    if (result.successorOrderId) {
      const rel = all.get(result.successorOrderId)?.relations.find((r) => r.targetOrderId === result.matchedOrderId);
      const note = rel ? <p className="text-sm">{t(rel.basis === 'STATED_IN_ORDER' ? 'result.relationStated' : 'result.relationCurator')}</p> : undefined;
      groups.push({ id: 'newer-title', title: t('result.newerTitle'), ids: [result.successorOrderId], ...(note ? { note } : {}) });
    }
  }
  if (v === 'UNVERIFIED' && result.lookalikeOrderIds.length) groups.push({ id: 'lookalike-title', title: t('result.lookalikeTitle'), ids: result.lookalikeOrderIds, note: <p className="text-sm">{t('result.lookalikeNote')}</p> });
  const applicableTitle = v === 'UNVERIFIED' ? t('result.applicableTitleUnverified') : t('result.applicableTitle');

  const status = orders.isPending ? (
    <p role="status" aria-busy="true" className="text-muted">
      {t('result.ordersLoading')}
    </p>
  ) : orders.isError ? (
    <div role="alert" className="rounded-xl border border-hairline p-4">
      <p>{t('result.ordersError')}</p>
      <p className="text-sm text-muted">{t(orders.error instanceof ApiError ? orders.error.messageKey : 'error.INTERNAL')}</p>
      <button type="button" onClick={() => void orders.refetch()} className="mt-2 min-h-11 rounded-lg border border-hairline px-4">
        {t('check.tryAgain')}
      </button>
    </div>
  ) : null;

  return (
    <>
      {groups.map((g) => (
        <Section key={g.id} id={g.id} title={g.title}>
          {g.note}
          {status ?? g.ids.map(card)}
        </Section>
      ))}
      <Section id="applicable-title" title={applicableTitle}>
        {result.applicableOrderIds.length === 0 ? <p>{t('result.noneApplicable')}</p> : (status ?? <div className="space-y-3">{result.applicableOrderIds.map(card)}</div>)}
        <p className="text-sm">{t('notice.notRanked')}</p>
        <p className="font-semibold">{t('notice.operatingStatus')}</p>
      </Section>
    </>
  );
}

function Sources({ result, district }: { result: Result; district: string }) {
  const { all } = useDistrictOrders(district);
  return <EvidenceSources evidence={result.evidence} orders={all} />;
}

export function ResultView({ verification, result }: { verification: Verification; result: Result }) {
  const { t } = useTranslation();
  const q = verification.query;
  const warnings = [...new Set([...result.warnings, SCHOOL_NOTICE])];
  const snapshot = formatInstant(result.indexSnapshot.indexedAt, true);
  const notStated = result.notStatedInUpload.map((f) => fieldLabel(t, f)).filter((l): l is string => l !== null);
  // A sample is recognised only by the exact bytes that were checked (FRONTEND 12 "Samples": persistent ribbon).
  const sample = sampleBySha(verification.document?.sha256);
  return (
    <div className="space-y-6" data-testid="result-view">
      {sample ? (
        <p role="note" data-testid="sample-ribbon" data-sample={sample.id} className="sticky top-0 z-10 rounded-lg border-2 border-dashed border-[#44337A] bg-[#F1ECFB] p-3 font-semibold text-[#44337A]">
          {t('sample.ribbon')}
        </p>
      ) : null}
      <VerdictBanner result={result} />

      <Section id="why-title" title={t('result.whyTitle')}>
        <ul className="list-disc space-y-1 pl-5">
          {result.reasonCodes.map((c) => (
            <li key={c} data-reason={c}>
              {t(`reason.${c}`)}
            </li>
          ))}
        </ul>
        {result.verdict === 'REVIEW_REQUIRED' ? (
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h3 className="font-semibold">{t('result.retakeTitle')}</h3>
            <ul className="mt-1 list-disc pl-5">
              <li>{t('result.retake1')}</li>
              <li>{t('result.retake2')}</li>
              <li>{t('result.retake3')}</li>
            </ul>
            <Link to="/check" className="mt-3 inline-flex min-h-12 items-center justify-center rounded-lg bg-primary px-6 font-semibold text-white">
              {t('result.uploadAgain')}
            </Link>
          </div>
        ) : null}
      </Section>

      {result.verdict === 'REVIEW_REQUIRED' ? <AssistedReview verification={verification} /> : null}

      <Section id="selection-title" title={t('result.selectionTitle')}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">{t('result.selectionClass')}</dt>
          <dd>{classLabel(t, q.classLevel) ?? t('result.unknownValue')}</dd>
          <dt className="text-muted">{t('result.selectionSchoolType')}</dt>
          <dd>{schoolTypeLabel(t, q.schoolCategory) ?? t('result.unknownValue')}</dd>
          <dt className="text-muted">{t('result.selectionDate')}</dt>
          <dd>{formatDate(q.targetDate) ?? t('result.unknownValue')}</dd>
        </dl>
      </Section>

      <DiffTable result={result} district={q.districtCode} />
      <SavedOrders result={result} district={q.districtCode} />

      <ReadSummary extraction={verification.extraction} confirmed={result.verdict === 'MATCH'} />
      {notStated.length ? (
        <Section id="not-stated-title" title={t('result.notStatedTitle')}>
          <p>{notStated.join(', ')}</p>
        </Section>
      ) : null}

      <Section id="warnings-title" title={t('result.warningsTitle')}>
        <ul className="list-disc space-y-1 pl-5">
          {warnings.map((w) => (
            <li key={w} data-warning={w}>
              {t(`reason.${w}`)}
            </li>
          ))}
          {result.exceptionNotes.map((n) => (
            <li key={`${n.orderId}-${n.exceptionId}`}>
              {t('result.alsoStated', { text: n.text })} <span className="text-muted">({t('result.alsoStatedNote')})</span>
            </li>
          ))}
        </ul>
        <p>{snapshot ? `${t('result.snapshot', { when: snapshot })} ` : ''}{t('notice.outOfDate')}</p>
      </Section>

      <Sources result={result} district={q.districtCode} />
      <HowWeDecided trace={result.trace} />

      <div className="flex flex-wrap gap-3">
        <Link to="/check" className="inline-flex min-h-11 items-center justify-center rounded-lg border border-hairline px-4">
          {t('result.newCheck')}
        </Link>
      </div>
    </div>
  );
}

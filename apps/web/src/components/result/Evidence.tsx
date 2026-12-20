// Evidence panel (FRONTEND 4.3 items 4, 5, 8; M6). Everything here comes from the engine's own `evidence` and `trace`
// in the stored result; nothing is inferred. A quote is shown exactly as it was read, with its page; a value the
// person typed is said to be typed, never read; official values point at the saved order they came from. The rule
// trace lists every check in order, so a parent can see that fixed rules, not AI, gave the verdict.
import type { EvidenceItem, RuleTrace } from '@ksh/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { OrderPublic } from '../../api/schemas.js';
import { fieldLabel } from '../../lib/format.js';

const https = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//.test(u);

/** The lines that hold an uploaded field: the OCR_LINE items listed just before it (engine/evidence order). */
function pageOf(items: readonly EvidenceItem[], index: number): number | null {
  for (let i = index - 1; i >= 0 && items[i]!.kind === 'OCR_LINE'; i--) {
    const p = items[i]!.ref.page;
    if (typeof p === 'number') return p;
  }
  return null;
}

/** "Where this comes from" for one evidence id (a diff cell). Renders nothing for an unknown id. */
export function EvidenceDetails({ evidenceId, evidence, orders }: { evidenceId: string | null; evidence: readonly EvidenceItem[]; orders: ReadonlyMap<string, OrderPublic> }) {
  const { t } = useTranslation();
  if (!evidenceId) return null;
  const index = evidence.findIndex((e) => e.evidenceId === evidenceId);
  const item = evidence[index];
  if (!item) return null;
  let body: string | null = null;
  let orderId: string | null = null;
  if (item.kind === 'UPLOAD_FIELD') {
    const page = pageOf(evidence, index) ?? 1;
    body = item.quote ? t('evidence.fromDocument', { page, text: item.quote }) : item.ref.parsedBy === 'HUMAN_ENTERED' ? t('evidence.typedByYou') : t('evidence.fromDocumentNoQuote', { page });
  } else if (item.kind === 'OFFICIAL_ORDER_FIELD') {
    orderId = typeof item.ref.orderId === 'string' ? item.ref.orderId : null;
    const field = fieldLabel(t, item.ref.field);
    body = field ? t('evidence.fromOrderField', { field }) : null;
  }
  if (!body) return null;
  const order = orderId ? orders.get(orderId) : undefined;
  return (
    <details className="mt-1 text-sm" data-evidence={item.evidenceId}>
      <summary className="cursor-pointer text-primary underline">{t('evidence.show')}</summary>
      <p className="mt-1">{body}</p>
      {order ? (
        <p className="mt-1">
          <Link to={`/orders/${encodeURIComponent(order.orderId)}`} className="text-primary underline">
            {t('evidence.fromOrder', { title: order.titleEn })}
          </Link>
        </p>
      ) : null}
    </details>
  );
}

/** The OFFICIAL_SOURCE items: each saved order the result used, with its official links. */
export function EvidenceSources({ evidence, orders }: { evidence: readonly EvidenceItem[]; orders: ReadonlyMap<string, OrderPublic> }) {
  const { t } = useTranslation();
  const sources = evidence.filter((e) => e.kind === 'OFFICIAL_SOURCE');
  return (
    <section aria-labelledby="sources-title" className="space-y-3">
      <h2 id="sources-title" className="text-lg font-semibold">
        {t('evidence.sourcesTitle')}
      </h2>
      {sources.length === 0 ? (
        <p>{t('evidence.noSources')}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{t('evidence.sourcesIntro')}</p>
          <ul className="space-y-3">
            {sources.map((s) => {
              const orderId = String(s.ref.orderId ?? '');
              const order = orders.get(orderId);
              const file = s.ref.url !== s.ref.pageUrl ? s.ref.url : null;
              return (
                <li key={s.evidenceId} data-source-order={orderId} className="rounded-xl border border-hairline bg-surface p-3 text-sm">
                  <p className="font-semibold">{order?.titleEn ?? orderId}</p>
                  <ul className="mt-1 space-y-1">
                    {https(s.ref.pageUrl) ? (
                      <li>
                        <a href={s.ref.pageUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                          {t('order.officialPage')}
                        </a>
                      </li>
                    ) : null}
                    {https(file) ? (
                      <li>
                        <a href={file} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                          {t('evidence.originalFile')}
                        </a>
                      </li>
                    ) : null}
                    {s.ref.sha256 ? null : <li className="text-muted">{t('evidence.noSavedCopy')}</li>}
                    <li>
                      <Link to={`/orders/${encodeURIComponent(orderId)}`} className="text-primary underline">
                        {t('evidence.orderDetails')}
                      </Link>
                    </li>
                  </ul>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/** "How we decided" (FRONTEND 4.3 item 8): the rule trace, collapsed by default. */
export function HowWeDecided({ trace }: { trace: readonly RuleTrace[] }) {
  const { t } = useTranslation();
  if (!trace.length) return null;
  return (
    <section aria-labelledby="trace-title">
      <details className="rounded-xl border border-hairline bg-surface p-4" data-testid="how-we-decided">
        <summary className="cursor-pointer">
          <h2 id="trace-title" className="inline text-lg font-semibold">
            {t('trace.title')}
          </h2>
        </summary>
        <p className="mt-2 text-sm text-muted">{t('trace.intro')}</p>
        <ol className="mt-3 space-y-2 text-sm">
          {trace.map((r, i) => (
            <li key={i} data-rule={r.ruleId} data-outcome={r.outcome} className="border-t border-hairline pt-2 first:border-t-0">
              <span className="font-mono text-[13px]">{r.ruleId}</span> {t(`rule.${r.ruleId}`, { defaultValue: r.ruleId })}: <span className="font-semibold">{t(`trace.outcome.${r.outcome}`)}</span>
              <span className="block font-mono text-[13px] text-muted" lang="en">
                {t('trace.technical')}: {r.detail}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

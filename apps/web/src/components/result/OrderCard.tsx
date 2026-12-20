// One saved official order: facts, what each clause covers, and its official source links (FRONTEND 4.3 item 5,
// 4.4, 12 display rules). Dates have four distinct labels; a missing end date is "not stated in the order", never
// "valid until further notice". Exceptions are shown as written and never interpreted.
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { OrderPublic } from '../../api/schemas.js';
import { authorityLabel, classRangeLabel, formatDate, formatInstant, instructionLabel, schoolCategoriesLabel, timingLabel } from '../../lib/format.js';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3">
      <dt className="text-muted">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** `link` (default true): the title opens the order detail page; the detail page itself turns it off. */
export function OrderCard({ order, headingLevel = 3, link = true }: { order: OrderPublic; headingLevel?: 2 | 3 | 4; link?: boolean }) {
  const { t } = useTranslation();
  const H = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const dash = t('result.unknownValue');
  const number =
    order.orderNumberStatus === 'FULL' && order.orderNumber
      ? order.orderNumber
      : order.orderNumberStatus === 'PARTIAL' && order.orderNumberPartial
        ? t('order.numberPartial', { partial: order.orderNumberPartial })
        : order.orderNumberStatus === 'NOT_PRESENT'
          ? t('order.numberNone')
          : dash;

  return (
    <article className="rounded-xl border border-hairline bg-surface p-4" data-order-id={order.orderId}>
      <H className="font-semibold" lang="en">
        {link ? (
          <Link to={`/orders/${encodeURIComponent(order.orderId)}`} className="text-primary underline">
            {order.titleEn}
          </Link>
        ) : (
          order.titleEn
        )}
      </H>
      {order.synthetic ? <p className="mt-1 inline-block rounded border border-dashed border-[#718096] px-2 text-sm">{t('order.synthetic')}</p> : null}
      <dl className="mt-3 space-y-1 text-sm">
        <Row label={t('order.issuedBy')} value={authorityLabel(order.issuer.authorityId) ?? t('order.unknownIssuer')} />
        <Row label={t('order.number')} value={number} />
        <Row label={t('order.issued')} value={formatDate(order.issueDate) ?? dash} />
      </dl>
      {order.clauses.map((c) => {
        const timing = timingLabel(t, c.schoolStart, c.schoolEnd);
        const categories = schoolCategoriesLabel(t, c.schoolCategories);
        return (
          <div key={c.clauseId} className="mt-3 border-t border-hairline pt-3 text-sm">
            <dl className="space-y-1">
            <Row label={t('order.instruction')} value={instructionLabel(t, c.instructionType) ?? dash} />
            <Row label={t('order.classes')} value={classRangeLabel(t, c.classRange) ?? dash} />
            <Row label={t('order.schoolTypes')} value={[categories ?? dash, c.schoolScopeWording ? `(“${c.schoolScopeWording}”)` : null].filter(Boolean).join(' ')} />
            {timing ? <Row label={t('order.timing')} value={timing} /> : null}
            <Row label={t('order.takesEffect')} value={c.effectiveFromStatus === 'STATED' ? (formatDate(c.effectiveFrom) ?? dash) : t('order.takesEffectAssumed')} />
            <Row label={t('order.ends')} value={c.effectiveToStatus === 'STATED' ? (formatDate(c.effectiveTo) ?? dash) : t('order.endsNotStated')} />
            </dl>
            {/* Exceptions sit after the list (a <dl> may hold only its rows). */}
            {(c.exceptions ?? []).map((x, i) =>
              x.text ? (
                <p key={i} className="mt-2 rounded border border-hairline px-2 py-1">
                  {t('result.alsoStated', { text: x.text })} <span className="text-muted">({t('result.alsoStatedNote')})</span>
                </p>
              ) : null,
            )}
          </div>
        );
      })}
      <ul className="mt-3 space-y-2 border-t border-hairline pt-3 text-sm">
        {order.sources.map((s) => {
          const saved = formatInstant(s.retrievedAt);
          const seen = formatDate(s.lastObservedOnOfficialSiteAt);
          return (
            <li key={s.sourceId}>
              {/^https:\/\//.test(s.pageUrl) ? (
                <a href={s.pageUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                  {t('order.officialPage')}
                </a>
              ) : null}
              {saved ? <span className="ml-2 text-muted">{t('order.savedOn', { date: saved })}</span> : null}
              {seen ? <span className="ml-2 text-muted">{`${t('order.lastSeen')}: ${seen}`}</span> : null}
            </li>
          );
        })}
      </ul>
    </article>
  );
}

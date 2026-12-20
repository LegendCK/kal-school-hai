// One saved order `/orders/:orderId` (FRONTEND 4.4, 12 "Provenance card"; M6). Lazy-loaded route. Shows what the
// order says (the same card as elsewhere), how it relates to other saved orders (with the basis and, when the order
// states it, its words), and where it comes from: issuing office as written, official links, whether this project
// holds a copy of the original, and how it was checked. Synthetic demo orders and unchecked leads say so plainly.
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { ApiError } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import { ordersApi } from '../api/orders.js';
import type { OrderPublic } from '../api/schemas.js';
import { OrderCard } from '../components/result/OrderCard.js';
import { ordersKey } from '../components/result/ResultView.js';
import { classRangeLabel, endedOn, fieldLabel, formatDate, istToday } from '../lib/format.js';
import { usePageCopy } from '../lib/lazy-copy.js';

const https = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//.test(u);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-3">
      <dt className="text-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Relations({ order, byId, successors }: { order: OrderPublic; byId: ReadonlyMap<string, OrderPublic>; successors: { orderId: string; relationType: string; basis: string }[] }) {
  const { t } = useTranslation();
  const title = (id: string) => (
    <Link to={`/orders/${encodeURIComponent(id)}`} className="text-primary underline">
      {byId.get(id)?.titleEn ?? id}
    </Link>
  );
  const type = (x: string) => t(`orders.relation.${x}`, { defaultValue: x }).toLowerCase();
  const basis = (b: string) => t(`orders.basis.${b}`, { defaultValue: t('orders.basis.CURATOR_INFERENCE') });
  return (
    <section aria-labelledby="relations-title" className="space-y-3">
      <h2 id="relations-title" className="text-lg font-semibold">
        {t('orderDetail.relationsTitle')}
      </h2>
      {order.relations.length === 0 && successors.length === 0 ? <p>{t('orderDetail.noRelations')}</p> : null}
      <ul className="space-y-3">
        {order.relations.map((r, i) => (
          <li key={`out-${i}`} data-relation={r.type} className="rounded-xl border border-hairline bg-surface p-3">
            <p>
              {t('orderDetail.replaces', { type: type(r.type) })} {title(r.targetOrderId)} <span className="text-muted">({basis(r.basis)})</span>
            </p>
            {r.scope?.classRange && r.scope.from ? (
              <p className="text-sm">{t('orderDetail.relationScope', { classes: classRangeLabel(t, r.scope.classRange) ?? '', from: formatDate(r.scope.from) ?? r.scope.from })}</p>
            ) : null}
            {r.basis === 'STATED_IN_ORDER' && r.evidenceQuote?.text ? <q className="mt-1 block text-sm text-muted">{t('orderDetail.relationQuote', { text: r.evidenceQuote.text })}</q> : null}
          </li>
        ))}
        {successors.map((s) => (
          <li key={`in-${s.orderId}`} data-successor={s.orderId} className="rounded-xl border border-hairline bg-surface p-3">
            <p>
              {t('orderDetail.replacedBy', { type: type(s.relationType) })} {title(s.orderId)} <span className="text-muted">({basis(s.basis)})</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Provenance({ order }: { order: OrderPublic }) {
  const { t } = useTranslation();
  const none = t('orderDetail.notRecorded');
  const method = (m: string | undefined) =>
    order.synthetic ? t('orderDetail.methodSynthetic') : m === 'OWNER_PREVERIFIED_FIXTURE' ? t('orderDetail.methodOwner') : m === 'OPERATOR_OPENED_ORIGINAL' ? t('orderDetail.methodOperator') : t('orderDetail.methodNone');
  return (
    <section aria-labelledby="provenance-title" className="space-y-3">
      <h2 id="provenance-title" className="text-lg font-semibold">
        {t('orderDetail.provenanceTitle')}
      </h2>
      <dl className="space-y-1 text-sm">
        <Row label={t('orderDetail.office')}>{order.issuingOfficeText ?? none}</Row>
      </dl>
      {order.sources.map((s) => (
        <div key={s.sourceId} data-source={s.sourceId} className="rounded-xl border border-hairline bg-surface p-3 text-sm">
          <dl className="space-y-1">
            <Row label={t('orderDetail.listing')}>{s.listingTitle ?? none}</Row>
            {s.listingSection ? <Row label={t('orderDetail.listingSection')}>{s.listingSection}</Row> : null}
            <Row label={t('orderDetail.method')}>{method(s.verification?.method)}</Row>
            {s.lastObservedOnOfficialSiteAt ? <Row label={t('order.lastSeen')}>{formatDate(s.lastObservedOnOfficialSiteAt) ?? none}</Row> : null}
          </dl>
          <ul className="mt-2 space-y-1">
            {https(s.pageUrl) && !order.synthetic ? (
              <li>
                <a href={s.pageUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                  {t('order.officialPage')}
                </a>
              </li>
            ) : null}
            {https(s.fileUrl) ? (
              <li>
                <a href={s.fileUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                  {t('evidence.originalFile')}
                </a>
              </li>
            ) : null}
            {s.hasSavedCopy ? null : <li className="text-muted">{t('evidence.noSavedCopy')}</li>}
          </ul>
        </div>
      ))}
      {order.provenance?.length ? (
        <>
          <h3 className="font-semibold">{t('orderDetail.fieldsTitle')}</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {order.provenance.map((p, i) => (
              <li key={i}>
                {fieldLabel(t, p.field) ?? p.field}: {t(`orderDetail.basis.${p.basis}`, { defaultValue: p.basis })}
                {p.note ? (
                  <span className="text-muted" lang="en">
                    {' '}
                    ({p.note})
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

export function OrderDetailPage({ now = () => new Date() }: { now?: () => Date }) {
  usePageCopy();
  const { t } = useTranslation();
  const { orderId = '' } = useParams();
  const api = ordersApi(useApiClient());
  const order = useQuery({ queryKey: ['order', orderId], queryFn: ({ signal }) => api.order(orderId, { signal }), staleTime: 60_000, retry: false });
  const sup = useQuery({ queryKey: ['superseding', orderId], queryFn: ({ signal }) => api.superseding(orderId, { signal }), staleTime: 60_000, retry: false, enabled: order.isSuccess });
  const district = order.data?.districtCode;
  const list = useQuery({
    queryKey: ordersKey(typeof district === 'string' ? district : 'UP-LKO'),
    queryFn: ({ signal }) => api.districtOrders(typeof district === 'string' ? district : 'UP-LKO', { signal }),
    staleTime: 60_000,
    retry: false,
    enabled: order.isSuccess,
  });

  let body;
  if (order.isPending) {
    body = (
      <p role="status" aria-busy="true" className="text-muted">
        {t('orderDetail.loading')}
      </p>
    );
  } else if (order.isError) {
    const missing = order.error instanceof ApiError && order.error.status === 404;
    body = (
      <div role="alert" className="rounded-xl border border-hairline bg-surface p-4">
        <p className="font-semibold">{missing ? t('orderDetail.notFound') : t('orderDetail.error')}</p>
        {missing ? null : (
          <button type="button" onClick={() => void order.refetch()} className="mt-3 min-h-11 rounded-lg border border-hairline px-4">
            {t('check.tryAgain')}
          </button>
        )}
      </div>
    );
  } else {
    const o = order.data;
    const byId = new Map([...(list.data?.orders ?? []), ...(list.data?.knownLeads ?? [])].map((x) => [x.orderId, x]));
    const ended = endedOn(o, istToday(now()));
    body = (
      <div className="space-y-6">
        {o.verdictEligible === false ? <p className="rounded-lg border border-dashed border-[#718096] p-3">{t('orderDetail.lead')}</p> : null}
        {ended ? <p className="inline-block rounded border border-hairline px-2 text-sm font-semibold">{t('orders.past', { date: formatDate(ended) })}</p> : null}
        <section aria-labelledby="facts-title" className="space-y-3">
          <h2 id="facts-title" className="text-lg font-semibold">
            {t('orderDetail.factsTitle')}
          </h2>
          <OrderCard order={o} headingLevel={3} link={false} />
        </section>
        <Relations order={o} byId={byId} successors={sup.data?.successors ?? []} />
        <Provenance order={o} />
      </div>
    );
  }

  return (
    <section aria-labelledby="page-title">
      <p className="mb-2">
        <Link to="/orders" className="text-primary underline">
          {t('orderDetail.back')}
        </Link>
      </p>
      <h1 id="page-title" lang={order.data ? 'en' : undefined} className="text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">
        {order.data?.titleEn ?? t('page.order')}
      </h1>
      <p className="mb-6 mt-1 text-sm text-muted">{t('notice.outOfDate')}</p>
      {body}
    </section>
  );
}

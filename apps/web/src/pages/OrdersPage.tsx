// Saved orders `/orders` (FRONTEND 4.4; API_SPECIFICATION 4.1). Lazy-loaded route. Lists the verdict-eligible orders
// newest first, with past orders labelled and relations named with their basis, and keeps reported-but-unchecked
// leads in a separate collapsed list. Saved copies can be out of date: the index freshness is shown with the same
// rules as the header badge. Each card title opens the order detail page (M6).
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import { ordersApi } from '../api/orders.js';
import type { OrderPublic } from '../api/schemas.js';
import { OrderCard } from '../components/result/OrderCard.js';
import { ordersKey } from '../components/result/ResultView.js';
import { formatIst, freshness } from '../lib/freshness.js';
import { endedOn, formatDate, istToday } from '../lib/format.js';
import { usePageCopy } from '../lib/lazy-copy.js';

export interface OrdersPageServices {
  now?: () => Date;
}

const CAUTION = 'rounded-lg border border-dashed border-[#B7791F] bg-[#FFF4DB] p-3 text-[#7A4B00]';

function Relations({ order, byId }: { order: OrderPublic; byId: Map<string, OrderPublic> }) {
  const { t } = useTranslation();
  if (!order.relations.length) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {order.relations.map((r, i) => (
        <li key={i}>
          {t('orders.relationLine', { type: t(`orders.relation.${r.type}`, { defaultValue: r.type }), target: byId.get(r.targetOrderId)?.titleEn ?? r.targetOrderId })}{' '}
          <span className="text-muted">({t(`orders.basis.${r.basis}`, { defaultValue: t('orders.basis.CURATOR_INFERENCE') })})</span>
        </li>
      ))}
    </ul>
  );
}

export function OrdersPage({ services = {} }: { services?: OrdersPageServices }) {
  usePageCopy();
  const { t } = useTranslation();
  const api = ordersApi(useApiClient());
  const now = (services.now ?? (() => new Date()))();
  const q = useQuery({ queryKey: ordersKey('UP-LKO'), queryFn: ({ signal }) => api.districtOrders('UP-LKO', { signal }), staleTime: 60_000, retry: false });

  let body;
  if (q.isPending) {
    body = (
      <p role="status" aria-busy="true" className="text-muted">
        {t('orders.loading')}
      </p>
    );
  } else if (q.isError) {
    body = (
      <div role="alert" className="rounded-xl border-2 border-[#C53030] bg-[#FDECEC] p-4 text-[#7F1D1D]">
        <p className="font-semibold">{t('orders.error')}</p>
        <p>{t(q.error instanceof ApiError ? q.error.messageKey : 'error.INTERNAL')}</p>
        <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching} className="mt-3 min-h-11 rounded-lg border border-hairline bg-paper px-4 text-ink">
          {t('check.tryAgain')}
        </button>
      </div>
    );
  } else {
    const all = [...q.data.orders, ...q.data.knownLeads];
    const byId = new Map(all.map((o) => [o.orderId, o]));
    const today = istToday(now);
    const orders = [...q.data.orders].sort((a, b) => (a.issueDate < b.issueDate ? 1 : a.issueDate > b.issueDate ? -1 : 0));
    const f = q.data.indexStatus ? freshness({ data: q.data.indexStatus, failed: false, loading: false }, now) : null;
    body = (
      <div className="space-y-6">
        {f?.state === 'stale' ? <p className={CAUTION}>{t('index.stale', { when: formatIst(f.indexedAt) })}</p> : null}
        {f?.state === 'current' ? <p className="text-sm text-muted">{t('index.current', { when: formatIst(f.indexedAt) })}</p> : null}
        {orders.length === 0 ? (
          <p className={CAUTION}>{t('orders.empty')}</p>
        ) : (
          <ol className="space-y-4" aria-label={t('page.orders')}>
            {orders.map((o) => {
              const ended = endedOn(o, today);
              return (
                <li key={o.orderId} data-past={ended ? 'true' : undefined}>
                  {ended ? <p className="mb-1 inline-block rounded border border-hairline px-2 text-sm font-semibold">{t('orders.past', { date: formatDate(ended) })}</p> : null}
                  <OrderCard order={o} headingLevel={3} />
                  <Relations order={o} byId={byId} />
                </li>
              );
            })}
          </ol>
        )}
        <details className="rounded-xl border border-hairline p-4">
          <summary className="cursor-pointer font-semibold">{t('orders.leadsTitle')}</summary>
          {q.data.knownLeads.length === 0 ? (
            <p className="mt-2 text-muted">{t('orders.noLeads')}</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {q.data.knownLeads.map((o) => (
                <li key={o.orderId} data-lead="true">
                  <p className="mb-1 inline-block rounded border border-dashed border-[#718096] px-2 text-sm">{t('orders.leadChip')}</p>
                  <OrderCard order={o} headingLevel={3} />
                </li>
              ))}
            </ul>
          )}
        </details>
      </div>
    );
  }

  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title" className="text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">
        {t('page.orders')}
      </h1>
      <p className="mt-2 text-muted">{t('orders.intro')}</p>
      <p className="mb-6 mt-1 text-sm text-muted">{t('notice.outOfDate')}</p>
      {body}
    </section>
  );
}

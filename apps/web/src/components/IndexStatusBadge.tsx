// "Saved orders last updated …" (FRONTEND 2, 5, 10.5). Every state is told by icon + text; stale, empty and error
// share the amber caution style. On error the page keeps working and the badge says freshness is unknown.
import { CircleAlert, Clock, Info, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIndexStatus } from '../hooks/useIndexStatus.js';
import { formatIst, freshness, type Freshness } from '../lib/freshness.js';

const CAUTION = 'border-[#B7791F] bg-[#FFF4DB] text-[#7A4B00] border-dashed';
const NEUTRAL = 'border-hairline bg-surface text-muted';

/** Re-render once a minute so a page left open moves from current to stale on time. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function IndexStatusBadge({ districtCode = 'UP-LKO' }: { districtCode?: string }) {
  const { t } = useTranslation();
  const q = useIndexStatus(districtCode);
  const now = useNow();
  const f: Freshness = freshness({ data: q.data, failed: q.isError, loading: q.isPending }, now);

  if (f.state === 'loading') {
    return (
      <p data-state="loading" aria-busy="true" className={`inline-flex min-h-8 items-center rounded-full border px-3 text-sm ${NEUTRAL}`}>
        <span className="sr-only">{t('index.loading')}</span>
        <span aria-hidden="true" className="h-3 w-48 animate-pulse rounded bg-hairline" />
      </p>
    );
  }
  const [Icon, style, text] =
    f.state === 'current'
      ? [Clock, NEUTRAL, t('index.current', { when: formatIst(f.indexedAt) })]
      : f.state === 'stale'
        ? [TriangleAlert, CAUTION, t('index.stale', { when: formatIst(f.indexedAt) })]
        : f.state === 'empty'
          ? [Info, CAUTION, t('index.empty')]
          : [CircleAlert, CAUTION, t('index.error')];
  return (
    <p data-state={f.state} className={`inline-flex items-start gap-2 rounded-2xl border px-3 py-1 text-sm ${style}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{text}</span>
    </p>
  );
}

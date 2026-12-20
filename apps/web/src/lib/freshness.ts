// Index freshness for the IndexStatusBadge (FRONTEND 5, 10.5; OpenAPI IndexStatus).
// Contract: `isStale` is true "when older than 24 hours or empty"; `indexedAt` is null when the index is empty.
// The badge must never report freshness it cannot show: anything unexpected falls to `stale`, `empty` or `error`,
// never to `current`.
import type { IndexStatus } from '../api/schemas-core.js';
import { dateLocale } from './locale.js';

/** The contract's staleness window (OpenAPI IndexStatus.isStale: "older than 24 hours"). */
export const STALE_AFTER_MS = 24 * 3_600_000;

export type Freshness =
  | { state: 'loading' }
  | { state: 'current'; indexedAt: Date }
  | { state: 'stale'; indexedAt: Date }
  | { state: 'empty' }
  | { state: 'error' };

export function freshness(input: { data?: IndexStatus | undefined; failed: boolean; loading: boolean }, now: Date): Freshness {
  if (input.failed) return { state: 'error' };
  if (!input.data) return input.loading ? { state: 'loading' } : { state: 'error' };
  const d = input.data;
  if (d.orderCount === 0 || d.indexedAt === null) return { state: 'empty' };
  const t = Date.parse(d.indexedAt);
  if (Number.isNaN(t)) return { state: 'error' };
  const indexedAt = new Date(t);
  // The server decides staleness; the client only ever adds caution (a page left open, cached data), never removes it.
  if (d.isStale || now.getTime() - t > STALE_AFTER_MS) return { state: 'stale', indexedAt };
  return { state: 'current', indexedAt };
}

/** "19 Dec, 3:30 pm" in India time, whatever the device's time zone (FRONTEND 11). */
export function formatIst(d: Date, locale = dateLocale()): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
}

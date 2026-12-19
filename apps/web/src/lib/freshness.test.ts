// M5 slice 3: index freshness rules (OpenAPI IndexStatus; FRONTEND 10.5). The badge never reports freshness it
// cannot show: `current` only when the server says not stale, the index has orders and indexedAt is within 24 h.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STALE_AFTER_MS, formatIst, freshness } from './freshness.js';

const NOW = new Date('2026-12-19T12:00:00Z');
const base: { districtCode: string; indexedAt: string | null; orderCount: number; verdictEligibleCount: number; isStale: boolean } = {
  districtCode: 'UP-LKO',
  indexedAt: '2026-12-19T10:00:00Z',
  orderCount: 2,
  verdictEligibleCount: 2,
  isStale: false,
};
const f = (over: Partial<typeof base> = {}) => freshness({ data: { ...base, ...over } as never, failed: false, loading: false }, NOW);

describe('freshness states', () => {
  it('current: server not stale, orders present, recent indexedAt', () => {
    expect(f()).toEqual({ state: 'current', indexedAt: new Date('2026-12-19T10:00:00Z') });
  });
  it('stale whenever the server says isStale', () => {
    expect(f({ isStale: true }).state).toBe('stale');
  });
  it('stale when the client sees indexedAt older than 24 h even if the server said fresh (page left open)', () => {
    expect(f({ indexedAt: new Date(NOW.getTime() - STALE_AFTER_MS - 1000).toISOString() }).state).toBe('stale');
  });
  it('exactly 24 h old is still current, matching the server rule (age <= 24 h)', () => {
    expect(f({ indexedAt: new Date(NOW.getTime() - STALE_AFTER_MS).toISOString() }).state).toBe('current');
  });
  it('empty: no orders, or indexedAt null (the contract sends null for an empty index)', () => {
    expect(f({ orderCount: 0, isStale: true, indexedAt: null }).state).toBe('empty');
    expect(f({ orderCount: 0 }).state).toBe('empty');
    expect(f({ indexedAt: null }).state).toBe('empty');
  });
  it('error: request failed, unparsable indexedAt, or no data after loading', () => {
    expect(freshness({ data: base as never, failed: true, loading: false }, NOW).state).toBe('error');
    expect(f({ indexedAt: 'yesterday' }).state).toBe('error');
    expect(freshness({ failed: false, loading: false }, NOW).state).toBe('error');
  });
  it('loading while the first request is pending', () => {
    expect(freshness({ failed: false, loading: true }, NOW).state).toBe('loading');
  });
});

describe('freshness never over-reports (property)', () => {
  it('current implies: not failed, not isStale, orderCount > 0, valid indexedAt within 24 h', async () => {
    // fast-check 5: fc.assert returns a promise; await it so a counterexample fails this test.
    const indexedAt = fc.oneof(
      fc.constant(null),
      fc.constant('not a date'),
      fc.integer({ min: -STALE_AFTER_MS, max: 3 * STALE_AFTER_MS }).map((ms) => new Date(NOW.getTime() - ms).toISOString()),
    );
    await fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.integer({ min: 0, max: 5 }), indexedAt, fc.boolean(), (failed, isStale, orderCount, at, loading) => {
        const r = freshness({ data: { ...base, isStale, orderCount, indexedAt: at } as never, failed, loading }, NOW);
        if (r.state !== 'current') return;
        expect(failed).toBe(false);
        expect(isStale).toBe(false);
        expect(orderCount).toBeGreaterThan(0);
        expect(at).not.toBeNull();
        const age = NOW.getTime() - Date.parse(at!);
        expect(age).toBeLessThanOrEqual(STALE_AFTER_MS);
      }),
      { numRuns: 500 },
    );
  });
});

describe('formatIst', () => {
  it('formats in India time whatever the device zone', () => {
    expect(formatIst(new Date('2026-12-19T10:00:00Z'))).toBe('19 Dec, 3:30 pm');
    expect(formatIst(new Date('2026-12-19T20:00:00Z'))).toBe('20 Dec, 1:30 am');
  });
});

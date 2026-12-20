// M6 slice 1: the SYNTHETIC demo orders (corpus/demo) that let the local app show SUPERSEDED. They must be impossible
// to mistake for government records, never eligible on prod, and loaded by the dev server only when asked.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isVerdictEligible } from '@ksh/shared';
import { loadCorpus } from '../../scripts/dev-server.js';
import { ROOT, corpusOrders, demoOrders } from '../helpers.js';

describe('synthetic demo orders', () => {
  const demo = demoOrders();

  it('are marked synthetic everywhere a reader could see them', () => {
    expect(demo.length).toBe(2);
    for (const o of demo) {
      expect(o.synthetic).toBe(true);
      expect(o.orderId).toMatch(/^syn-/);
      expect(o.titleEn).toMatch(/^SYNTHETIC DEMO ORDER \d - NOT A GOVERNMENT RECORD/);
      expect(o.issuingOfficeText).toMatch(/^SYNTHETIC/);
      expect(o.sources.every((s) => s.pageUrl.startsWith('https://example.invalid/') && s.fileKey === null && s.fileUrl === null)).toBe(true);
      expect(o.orderNumberStatus).toBe('NOT_PRESENT');
    }
    expect(readFileSync(join(ROOT, 'tests/demo-text/demo-order-1.hi.txt'), 'utf8')).toMatch(/^# SYNTHETIC DEMO TEXT/);
  });

  it('are eligible on dev only, never on prod', () => {
    for (const o of demo) {
      expect(isVerdictEligible(o, { stage: 'dev' })).toBe(true);
      expect(isVerdictEligible(o, { stage: 'prod' })).toBe(false);
    }
  });

  it('relate only to each other, and never to the saved corpus or its dates', () => {
    const ids = new Set(demo.map((o) => o.orderId));
    const real = new Set(corpusOrders().map((o) => o.orderId));
    for (const o of demo) for (const r of o.relations) expect(ids.has(r.targetOrderId)).toBe(true);
    for (const o of corpusOrders()) for (const r of o.relations) expect(ids.has(r.targetOrderId)).toBe(false);
    expect([...ids].some((i) => real.has(i))).toBe(false);
    // January 2026 only: no clause is in force on any date the real fixtures cover (2023, and from 17 Dec 2026).
    for (const c of demo.flatMap((o) => o.clauses)) {
      expect(c.effectiveFrom! >= '2026-01-01' && c.effectiveTo! <= '2026-01-31').toBe(true);
    }
  });

  it('the dev server loads them only when asked', async () => {
    const without = await loadCorpus(ROOT, 'dev', '2026-12-20T00:00:00Z');
    const withDemo = await loadCorpus(ROOT, 'dev', '2026-12-20T00:00:00Z', { demo: true });
    const ids = async (r: typeof without) => (await r.listByDistrict('UP-LKO')).map((s) => s.order.orderId).sort();
    expect((await ids(without)).some((i) => i.startsWith('syn-'))).toBe(false);
    expect(await ids(withDemo)).toEqual([...(await ids(without)), ...demo.map((o) => o.orderId)].sort());
  });

  it('a non-synthetic record in corpus/demo stops start-up', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ksh-demo-'));
    cpSync(join(ROOT, 'corpus/orders'), join(root, 'corpus/orders'), { recursive: true });
    mkdirSync(join(root, 'corpus/demo'));
    writeFileSync(join(root, 'corpus/demo/x.json'), JSON.stringify(corpusOrders()[0]));
    await expect(loadCorpus(root, 'dev', '2026-12-20T00:00:00Z', { demo: true })).rejects.toThrow(/must be a synthetic order/);
  });
});

describe('dev server --rate-per-hour', () => {
  it('accepts whole numbers from 1 to 10000 and refuses anything else', async () => {
    const { parseRate } = await import('../../scripts/dev-server.js');
    expect(parseRate(undefined)).toBeUndefined();
    expect(parseRate('100')).toBe(100);
    for (const bad of ['0', '-5', '1.5', 'abc', '10001', '']) expect(() => parseRate(bad), bad).toThrow(/rate-per-hour/);
  });
});

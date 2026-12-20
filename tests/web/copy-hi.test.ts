// M6 slice 5: Hindi copy (FRONTEND 7, 10.1, 11). Same keys and placeholders as English, the FRONTEND 7 Hindi verdict
// titles, and the forbidden-claims lint in both languages. The Hindi text is a draft pending native review
// (apps/web/src/locales/hi/REVIEW.md).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VERDICTS } from '@ksh/shared';
import { FORBIDDEN } from '../lint/forbidden.js';
import { ROOT } from '../helpers.js';

const load = (lang: string, f: string) => JSON.parse(readFileSync(join(ROOT, `apps/web/src/locales/${lang}/${f}.json`), 'utf8')) as Record<string, unknown>;
const en = { ...load('en', 'common'), ...load('en', 'result') };
const hi = { ...load('hi', 'common'), ...load('hi', 'result') };
const HI_FORBIDDEN = (JSON.parse(readFileSync(join(ROOT, 'tests/lint/forbidden.hi.json'), 'utf8')) as { phrases: string[] }).phrases;

function leaves(v: unknown, prefix = ''): [string, string][] {
  if (typeof v === 'string') return [[prefix, v]];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => leaves(x, prefix ? `${prefix}.${k}` : k));
}
const enLeaves = new Map(leaves(en));
const hiLeaves = new Map(leaves(hi));
const placeholders = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

describe('Hindi copy', () => {
  it('has exactly the English keys (FRONTEND 11 missing-key test)', () => {
    expect([...hiLeaves.keys()].sort()).toEqual([...enLeaves.keys()].sort());
  });
  it('keeps every placeholder of each English string', () => {
    for (const [k, s] of enLeaves) expect(placeholders(hiLeaves.get(k)!), k).toEqual(placeholders(s));
  });
  it('every string is translated, except names and codes kept as they are', () => {
    const same = [...enLeaves].filter(([k, s]) => hiLeaves.get(k) === s).map(([k]) => k);
    expect(same.sort()).toEqual(['app.name', 'app.nameHi', 'orders.relationLine', 'shell.english', 'shell.hindi']);
  });
  it('verdict titles are the FRONTEND 7 Hindi labels', () => {
    const titles = Object.fromEntries(VERDICTS.map((v) => [v, hiLeaves.get(`verdict.${v}.title`)]));
    expect(titles).toEqual({
      MATCH: 'हमारे सहेजे गए सरकारी आदेश से मेल खाता है',
      CONFLICT: 'सरकारी आदेश से अंतर मिला',
      SUPERSEDED: 'अब नया सरकारी आदेश लागू है',
      UNVERIFIED: 'हमारे सहेजे गए आदेशों में नहीं मिला',
      REVIEW_REQUIRED: 'हम इसे साफ़ तौर पर पढ़ नहीं पाए',
      NOT_APPLICABLE: 'यह आदेश आपके चयन के लिए नहीं है',
    });
  });
  it('forbidden-claims lint, Hindi list and English list, on every Hindi string', () => {
    expect(HI_FORBIDDEN.length).toBeGreaterThan(10);
    for (const [k, s] of hiLeaves) {
      for (const p of HI_FORBIDDEN) expect(s, `${k}: ${p}`).not.toContain(p);
      for (const re of [...FORBIDDEN, /\blive\b/i]) expect(s, `${k}: ${re}`).not.toMatch(re);
    }
  });
  it('the Hindi list catches the claims it is meant to', () => {
    for (const s of ['यह परिपत्र नकली है', 'आज स्कूल खुला है', 'सरकार द्वारा सत्यापित', 'लाइव जानकारी']) expect(HI_FORBIDDEN.some((p) => s.includes(p)), s).toBe(true);
  });
  it('the standing sentences and "does not mean false" exist in Hindi', () => {
    for (const k of ['notice.operatingStatus', 'notice.outOfDate', 'verdict.UNVERIFIED.notMeaning', 'verdict.REVIEW_REQUIRED.notMeaning']) expect(hiLeaves.get(k), k).toMatch(/\S/);
    expect(hiLeaves.get('verdict.UNVERIFIED.notMeaning')).toContain('इसका मतलब यह नहीं कि परिपत्र ग़लत है');
  });
  it('time wording keeps AFTER and AT_OR_AFTER apart', () => {
    expect(hiLeaves.get('order.start.AFTER')).not.toBe(hiLeaves.get('order.start.AT_OR_AFTER'));
    expect(hiLeaves.get('order.start.AFTER')).toContain('के बाद');
    expect(hiLeaves.get('order.start.AFTER')).not.toContain('या');
  });
});

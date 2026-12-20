// M5 slice 1: English copy completeness and product-rule safeguards (FRONTEND_SPECIFICATION 7, 10; TESTING 9).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, FAILURE_CODES, PROCESSING_STATUSES, REASON_CODES, VERDICTS, WARNING_CODES } from '@ksh/shared';
import { VERDICT_STYLES, verdictCopyKeys } from '../../apps/web/src/lib/verdict.js';
import { FORBIDDEN } from '../lint/forbidden.js';
import { ROOT } from '../helpers.js';

const en = JSON.parse(readFileSync(join(ROOT, 'apps/web/src/locales/en/common.json'), 'utf8')) as Record<string, any>;
// Page copy loaded with the result and saved-orders pages (lib/lazy-copy.ts); the same rules apply to it.
const pageCopy = JSON.parse(readFileSync(join(ROOT, 'apps/web/src/locales/en/result.json'), 'utf8')) as Record<string, any>;

function leaves(v: unknown, prefix = ''): [string, string][] {
  if (typeof v === 'string') return [[prefix, v]];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => leaves(x, prefix ? `${prefix}.${k}` : k));
}
const strings = [...leaves(en), ...leaves(pageCopy)];

describe('page copy bundles', () => {
  it('never redefine a key of the always-loaded copy', () => {
    for (const k of Object.keys(pageCopy)) expect(en, k).not.toHaveProperty(k);
  });
});
const get = (key: string) => key.split('.').reduce<any>((o, k) => o?.[k], en);

describe('English copy completeness (FRONTEND 7)', () => {
  it('every reason and warning code has a plain-language line, and no others exist', () => {
    expect(Object.keys(en.reason).sort()).toEqual([...REASON_CODES, ...WARNING_CODES].sort());
  });
  it('every API error code has a message, plus the two client-side kinds', () => {
    expect(Object.keys(en.error).sort()).toEqual([...ERROR_CODES, 'BAD_RESPONSE', 'NETWORK'].sort());
  });
  it('every failure code and processing status has copy', () => {
    expect(Object.keys(en.failure).sort()).toEqual([...FAILURE_CODES].sort());
    for (const s of PROCESSING_STATUSES) expect(typeof en.status[s]).toBe('string');
  });
  it('every verdict has a title, a meaning and a "what this does not mean" line', () => {
    for (const v of VERDICTS) for (const key of Object.values(verdictCopyKeys(v))) expect(get(key), key).toMatch(/\S/);
  });
  it('verdict titles are exactly the FRONTEND 7 labels', () => {
    expect(Object.fromEntries(VERDICTS.map((v) => [v, en.verdict[v].title]))).toEqual({
      MATCH: 'Matches an official order we have saved',
      CONFLICT: 'Differs from the official order',
      SUPERSEDED: 'A newer official order applies',
      UNVERIFIED: 'Not found in our saved orders',
      REVIEW_REQUIRED: 'We could not read this clearly enough',
      NOT_APPLICABLE: 'This order is not for your selection',
    });
  });
});

describe('product-rule safeguards on copy (FRONTEND 10, TESTING 9)', () => {
  it('10.1: no forbidden phrase in any English string', () => {
    for (const [key, s] of strings) for (const re of FORBIDDEN) expect(s, `${key}: ${re}`).not.toMatch(re);
  });
  it('"live" is never used: results compare with saved copies', () => {
    for (const [key, s] of strings) expect(s, key).not.toMatch(/\blive\b/i);
  });
  it('"false" appears only in the required "does not mean ... false" sentence', () => {
    for (const [key, s] of strings) if (/\bfalse\b/i.test(s)) expect(s, key).toMatch(/does not mean the circular is false/);
  });
  it('10.3: UNVERIFIED and REVIEW_REQUIRED copy says it does not mean false / check the original', () => {
    expect(en.verdict.UNVERIFIED.notMeaning).toMatch(/does not mean the circular is false/);
    expect(en.verdict.REVIEW_REQUIRED.notMeaning).toMatch(/does not mean the circular is false/);
    expect(en.verdict.REVIEW_REQUIRED.notMeaning).toMatch(/check the original/);
  });
  it('10.4: the operating-status line is the owner-approved sentence', () => {
    expect(en.notice.operatingStatus).toBe("This result does not determine the school's operating status.");
    expect(en.notice.outOfDate).toBe('Saved copies can be out of date.');
    expect(en.notice.notLive).toContain('Saved copies can be out of date.');
  });
  it('the spec wordings replaced by owner decision are still rejected by the scan', () => {
    const rejected = ['We never say school is open.', 'This is not a statement about whether school is open or closed.', 'Saved copies, not live.'];
    for (const s of rejected) expect([...FORBIDDEN, /\blive\b/i].some((re) => re.test(s)), s).toBe(true);
  });
  it('the independence disclaimer is the exact FRONTEND 1 sentence', () => {
    expect(en.notice.independent).toBe('Independent project. Not run by or affiliated with any government.');
  });
});

describe('verdict presentation (FRONTEND 8.1, 10.2)', () => {
  const GREENS = new Set(['#14532D', '#E6F4EA', '#2F855A']);
  it('the style map is exhaustive over verdicts', () => {
    expect(Object.keys(VERDICT_STYLES).sort()).toEqual([...VERDICTS].sort());
  });
  it('MATCH is the only green verdict', () => {
    for (const v of VERDICTS) {
      const s = VERDICT_STYLES[v];
      const green = [s.text, s.background, s.border].some((c) => GREENS.has(c));
      expect(green, v).toBe(v === 'MATCH');
    }
  });
  it('border patterns follow 8.1 (CONFLICT double, SUPERSEDED dashed, uncertain dotted, MATCH solid)', () => {
    expect(VERDICT_STYLES.MATCH.borderPattern).toBe('solid');
    expect(VERDICT_STYLES.CONFLICT.borderPattern).toBe('double');
    expect(VERDICT_STYLES.SUPERSEDED.borderPattern).toBe('dashed');
    expect(VERDICT_STYLES.UNVERIFIED.borderPattern).toBe('dotted');
    expect(VERDICT_STYLES.REVIEW_REQUIRED.borderPattern).toBe('dotted');
  });
  it('only UNVERIFIED and REVIEW_REQUIRED are marked uncertain', () => {
    expect(VERDICTS.filter((v) => VERDICT_STYLES[v].uncertain)).toEqual(['UNVERIFIED', 'REVIEW_REQUIRED']);
  });
  it('every verdict has a distinct icon', () => {
    expect(new Set(VERDICTS.map((v) => VERDICT_STYLES[v].icon)).size).toBe(VERDICTS.length);
  });
});

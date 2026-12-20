// M5 slice 7: the "Try a sample" set (apps/web/src/samples/samples.ts) is complete and honest: every file exists,
// is a PNG within the upload limit, has the recorded hash, has copy, and carries a valid query. Fast; the real-OCR
// verdicts are pinned in samples-ocr.test.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Query } from '@ksh/shared';
import { SAMPLES, sampleBySha } from '../../apps/web/src/samples/samples.js';
import { ROOT } from '../helpers.js';
import { sha } from '../m4/helpers.js';

const copy = JSON.parse(readFileSync(join(ROOT, 'apps/web/src/locales/en/result.json'), 'utf8')).sample;

describe('sample set', () => {
  it('covers the scenarios TESTING 10 needs for J-4..J-9: every verdict', () => {
    expect(SAMPLES.map((s) => s.expect.verdict)).toEqual(['MATCH', 'CONFLICT', 'UNVERIFIED', 'UNVERIFIED', 'SUPERSEDED', 'NOT_APPLICABLE', 'REVIEW_REQUIRED', 'REVIEW_REQUIRED']);
    expect(SAMPLES.flatMap((s) => s.expect.reasons ?? [])).toEqual(expect.arrayContaining(['UNVERIFIED_LOOKALIKE_OF_INDEXED_ORDER', 'UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE']));
  });
  for (const s of SAMPLES) {
    it(`${s.id}: file, hash, copy and query`, () => {
      const bytes = new Uint8Array(readFileSync(join(ROOT, 'apps/web/public', s.file)));
      expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      expect(bytes.byteLength).toBeLessThan(8 * 1024 * 1024);
      expect(sha(bytes)).toBe(s.sha256);
      expect(Query.parse(s.query)).toEqual(s.query);
      expect(copy.items[s.id].title).toMatch(/^Sample \d: /);
      expect(sampleBySha(s.sha256)).toBe(s);
    });
  }
  it('only an exact lowercase hash identifies a sample', () => {
    expect(sampleBySha(SAMPLES[0]!.sha256.toUpperCase())).toBeUndefined();
    expect(sampleBySha(null)).toBeUndefined();
  });
});

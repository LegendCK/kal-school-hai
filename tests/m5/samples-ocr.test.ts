// M5 slice 7: the "Try a sample" images (apps/web/public/samples, synthetic, reconstructed wording) go through the
// whole local pipeline with the real OCR: upload, Tesseract.js (eng+hin, local data), extraction and the engine
// against the saved corpus plus the synthetic demo orders the dev server loads (corpus/demo). Pins the verdict each
// sample is offered for (TESTING 10: J-4..J-9), and for the missing-date sample the assisted result after typing the date.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TesseractReader } from '@ksh/api';
import { SAMPLES } from '../../apps/web/src/samples/samples.js';
import { ROOT, corpusOrders, demoOrders } from '../helpers.js';
import { setup, sha } from '../m4/helpers.js';

const reader = new TesseractReader();
afterAll(() => reader.close());

describe('sample images through the real local pipeline', () => {
  for (const s of SAMPLES) {
    it(`${s.id}: ${s.expect.verdict}`, { timeout: 180_000 }, async () => {
      const file = new Uint8Array(readFileSync(join(ROOT, 'apps/web/public', s.file)));
      expect(sha(file)).toBe(s.sha256);
      const t = await setup({ reader, orders: [...corpusOrders(), ...demoOrders()] });
      const v = await t.verifyNow({ file, query: { ...s.query } });
      expect(v.status).toBe('COMPLETE');
      expect(v.document.ocrProvider).toBe('tesseract');
      expect(v.result.verdict).toBe(s.expect.verdict);
      for (const r of s.expect.reasons ?? []) expect(v.result.reasonCodes).toContain(r);
      for (const w of s.expect.warnings ?? []) expect(v.result.warnings).toContain(w);
      if (s.correction) {
        const r = await t.call('POST', `/v1/verifications/${v.verificationId}/corrections`, { field: s.correction.field, value: s.correction.value });
        expect(r.status).toBe(201);
        expect(r.body.corrections.map((c: { outcome: string }) => c.outcome)).toEqual(['USED']);
        expect(r.body.assistedResult.verdict).toBe(s.correction.assistedVerdict);
        expect(r.body.assistedResult.warnings).toContain('W_USER_ENTERED_VALUE_USED');
        // The OCR-only result is kept as it was.
        expect(r.body.result.verdict).toBe(s.expect.verdict);
      }
    });
  }
});

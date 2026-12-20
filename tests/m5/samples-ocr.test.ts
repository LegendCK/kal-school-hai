// M5 slice 7: the "Try a sample" images (apps/web/public/samples, synthetic, reconstructed wording) go through the
// whole local pipeline with the real OCR: upload, Tesseract.js (eng+hin, local data), extraction and the engine
// against the saved corpus. Pins the verdict each sample is offered for (TESTING 10: J-4, J-5, J-7).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TesseractReader } from '@ksh/api';
import { SAMPLES } from '../../apps/web/src/samples/samples.js';
import { ROOT } from '../helpers.js';
import { setup, sha } from '../m4/helpers.js';

const reader = new TesseractReader();
afterAll(() => reader.close());

describe('sample images through the real local pipeline', () => {
  for (const s of SAMPLES) {
    it(`${s.id}: ${s.expect.verdict}`, { timeout: 180_000 }, async () => {
      const file = new Uint8Array(readFileSync(join(ROOT, 'apps/web/public', s.file)));
      expect(sha(file)).toBe(s.sha256);
      const t = await setup({ reader });
      const v = await t.verifyNow({ file, query: { ...s.query } });
      expect(v.status).toBe('COMPLETE');
      expect(v.document.ocrProvider).toBe('tesseract');
      expect(v.result.verdict).toBe(s.expect.verdict);
      for (const r of s.expect.reasons ?? []) expect(v.result.reasonCodes).toContain(r);
      for (const w of s.expect.warnings ?? []) expect(v.result.warnings).toContain(w);
    });
  }
});

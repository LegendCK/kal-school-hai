// M4 end to end with the real local OCR: the synthetic Fixture A image (Hindi, reconstructed wording) is uploaded through
// the API, read by Tesseract.js (eng+hin, local language data, no network) and verified against the saved corpus.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TesseractReader } from '@ksh/api';
import { A_ID } from '../helpers.js';
import { ASSETS } from '../m3/helpers.js';
import { setup } from './helpers.js';

const reader = new TesseractReader();
afterAll(() => reader.close());

describe('upload to result with Tesseract.js', () => {
  it('fixture-a.hi.png: COMPLETE with MATCH against the saved Fixture A order', { timeout: 180_000 }, async () => {
    const t = await setup({ reader });
    const v = await t.verifyNow({ file: new Uint8Array(readFileSync(join(ASSETS, 'fixture-a.hi.png'))) });
    expect(v.status).toBe('COMPLETE');
    expect(v.document.ocrProvider).toBe('tesseract');
    expect(v.document.ocrMeanConfidence).toBeGreaterThan(85);
    expect(v.result.verdict).toBe('MATCH');
    expect(v.result.matchedOrderId).toBe(A_ID);
    const ocr = (await t.call('GET', `/v1/verifications/${v.verificationId}/ocr`)).body;
    expect(ocr.providerVersion).toMatch(/^tesseract\.js .*\(eng\+hin\)$/);
  });
});

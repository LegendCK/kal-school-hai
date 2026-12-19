// Real Tesseract.js (eng+hin) runs on committed synthetic images, with language data from disk (no download).
// Synthetic images only (English drawn with PIL, Hindi rendered by a browser; see assets/README.md). Accuracy on real
// scanned or photographed notices is not measured here: M3-7 calibration needs real samples.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_DOCUMENT_LIMITS, OcrDocument } from '@ksh/shared';
import { TESSERACT_LANGS, TESSERACT_VERSION, TesseractProvider, TesseractReader, createOcrProvider, readDocument, readPdfText, traineddataPath } from '@ksh/api';
import { ROOT, q } from '../helpers.js';
import { ASSETS, fixtureLines, fixtureOcr, makePdf, runEngine } from './helpers.js';

const img = (name: string) => new Uint8Array(readFileSync(join(ASSETS, name)));
const PNG = img('fixture-b.en.png');
const digits = (s: string) => s.match(/\d+/g) ?? [];

/** Character similarity 0..1 (1 - Levenshtein distance / longer length). */
function similarity(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[y.length]! / Math.max(x.length, y.length, 1);
}
const B_LINES = fixtureLines('fixture-b.en.txt');
const reader = new TesseractReader();
afterAll(() => reader.close());

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

describe('Tesseract.js provider (local, offline)', () => {
  it('uses the pinned version and bundled hin and eng LSTM data', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'node_modules/tesseract.js/package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe(TESSERACT_VERSION);
    for (const lang of ['hin', 'eng'] as const) {
      expect(traineddataPath(lang)).toMatch(/4\.0\.0_best_int[\\/](hin|eng)\.traineddata\.gz$/);
      expect(existsSync(traineddataPath(lang))).toBe(true);
    }
    expect(TESSERACT_LANGS).toEqual(['eng', 'hin']); // English primary: see the comment on TESSERACT_LANGS
  });

  it('reads the synthetic English image: every digit exact, text near-exact, confidence and boxes', { timeout: 120_000 }, async () => {
    const before = new Set(readdirSync(process.cwd()));
    const page = await reader.readPage(1, PNG);
    expect(page).toMatchObject({ page: 1, widthPx: 2300, heightPx: 800 });
    const got = page.lines.map((l) => norm(l.text));
    expect(got.map(digits)).toEqual(B_LINES.map(digits)); // dates, times, order number, class numbers
    expect(similarity(got.join('\n'), B_LINES.map(norm).join('\n'))).toBeGreaterThan(0.98);
    for (const l of page.lines) {
      expect(l.confidence).toBeGreaterThan(80);
      expect(l.bbox!.left).toBeGreaterThan(0);
      expect(l.bbox!.left + l.bbox!.width).toBeLessThanOrEqual(1);
    }
    // cacheMethod 'none' and a private langPath: nothing is written next to the process.
    expect(readdirSync(process.cwd()).filter((f) => !before.has(f))).toEqual([]);
  });

  const cases = [
    { image: 'fixture-b.hi.png', text: 'fixture-b.hi.txt', query: q(3, 'AIDED', '2023-01-05'), order: '7544/2022-23' },
    { image: 'fixture-a.hi.png', text: 'fixture-a.hi.txt', query: q(5, 'GOVERNMENT', '2026-12-19'), order: null },
  ];
  for (const c of cases) {
    it(`${c.image}: OCR keeps every digit and the engine gives the same verdict as the reconstructed text`, { timeout: 120_000 }, async () => {
      const out = await readDocument({ kind: 'image', bytes: img(c.image) }, { reader, limits: DEFAULT_DOCUMENT_LIMITS, readPdfText, now: () => new Date('2026-12-19T06:00:00Z') });
      if (out.kind !== 'ok') throw new Error(out.kind);
      expect(OcrDocument.safeParse(out.document).success).toBe(true);
      expect(out.document.provider).toBe('tesseract');
      expect(out.document.meanConfidence).toBeGreaterThan(85);
      const truth = fixtureLines(c.text);
      expect(out.document.pages[0]!.lines.map((l) => digits(l.text))).toEqual(truth.map(digits));
      const ocr = runEngine(out.document, c.query);
      const text = runEngine(fixtureOcr(c.text), c.query);
      expect(ocr.result.verdict).toBe('MATCH');
      expect(ocr.result.verdict).toBe(text.result.verdict);
      expect(ocr.result.reasonCodes).toEqual(text.result.reasonCodes);
      if (c.order) expect(ocr.x.document.orderNumber.value).toBe(c.order);
      expect(ocr.x.document.issueDate.value).toBe(text.x.document.issueDate.value);
    });
  }

  it('fixture-b.en.png: a misread Roman "I" fails safe to review, never to a wrong verdict', { timeout: 120_000 }, async () => {
    // In a sans-serif font capital I is a plain bar; Tesseract reads "Classes I to VIII" as "Classes | to VIII".
    // The text is kept as read (evidence is never rewritten), the extractor finds no class range, and the engine
    // asks for review. Every digit on the line is still exact. Recorded as a calibration finding (M3-7).
    const out = await readDocument({ kind: 'image', bytes: PNG }, { reader, limits: DEFAULT_DOCUMENT_LIMITS, readPdfText, now: () => new Date('2026-12-19T06:00:00Z') });
    if (out.kind !== 'ok') throw new Error(out.kind);
    const lines = out.document.pages[0]!.lines.map((l) => l.text);
    expect(lines.map(digits)).toEqual(B_LINES.map(digits));
    const { result, x } = runEngine(out.document, q(3, 'AIDED', '2023-01-05'));
    expect(lines[2]).toContain('Classes | to VIII');
    expect(result.verdict).toBe('REVIEW_REQUIRED');
    expect(result.reasonCodes).toEqual(['REVIEW_MISSING_INSTRUCTION']);
    expect(x.document.orderNumber.value).toBe('7544/2022-23');
  });

  it('a scanned PDF page goes through the same reader via its render', { timeout: 120_000 }, async () => {
    const out = await readDocument(
      { kind: 'pdf', bytes: makePdf([[]]), renders: [{ page: 1, bytes: PNG }] },
      { reader, limits: DEFAULT_DOCUMENT_LIMITS, readPdfText, now: () => new Date('2026-12-19T06:00:00Z') },
    );
    expect(out).toMatchObject({ kind: 'ok', ocrPages: [1], document: { provider: 'tesseract', pages: [{ source: 'OCR', quality: { usable: false } }] } });
  });

  it('the factory builds the Tesseract provider by default', () => {
    const p = createOcrProvider({ OCR_PROVIDER: 'tesseract', OCR_PROVIDER_FALLBACK: 'none', ENABLE_TEXTRACT: false, ENABLE_BEDROCK: false });
    expect(p).toBeInstanceOf(TesseractProvider);
    expect(p.id).toBe('tesseract');
  });
});

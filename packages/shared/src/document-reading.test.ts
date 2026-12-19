// M3: text-layer quality checks, PDF line building and whole-document limits (M3-0 design sections 3, 4, 7).
import { describe, expect, it } from 'vitest';
import { DEFAULT_DOCUMENT_LIMITS, buildPageLines, checkDocumentLimits, failureCodeFor, lineId, renderScale, textQuality, type DocumentManifest, type PdfTextItem } from './index.js';

const HINDI =
  'कार्यालय जिलाधिकारी लखनऊ। आदेश दिनांक 17 दिसम्बर 2026। शीतलहर के कारण जनपद के सभी बोर्डों के प्री-प्राइमरी से कक्षा 12 तक के समस्त विद्यालयों में शिक्षण कार्य प्रातः 09:30 बजे के बाद प्रारम्भ होगा।';
const ENGLISH =
  'Office of the Basic Education Officer, Lucknow. Letter No. 7544/2022-23 dated 01.01.2023. Due to the cold wave, the timing of all aided and recognised schools for classes 1 to 8 is from 10:00 am to 2:00 pm.';
// The same kind of notice as stored by a legacy non-Unicode Hindi font (Kruti Dev style): Hindi glyphs as Latin bytes.
const LEGACY = "dk;kZy; ftykf/kdkjh y[kuÅA vkns'k fnukad 17 fnlEcj 2026A 'khrygj ds dkj.k tuin ds lHkh cksMksZa ds fo|ky;ksa esa f'k{k.k dk;Z izkr% 09%30 cts ds ckn izkjEHk gksxkA";
// Visual-order extraction: the short-i sign comes before its consonant, so many words start with a dependent sign.
const VISUAL_ORDER = 'िवद्यालय िदनांक िशक्षा अिधकारी िजला लखनऊ के सभी िवद्यालयों में िशक्षण कार्य प्रातः 09:30 बजे के बाद होगा िनदेश';

describe('textQuality (deterministic text-layer checks)', () => {
  it('accepts Unicode Hindi, English and mixed notices', () => {
    for (const t of [HINDI, ENGLISH, `${HINDI}\n${ENGLISH}`]) {
      const q = textQuality(t);
      expect(q.reasons, t.slice(0, 30)).toEqual([]);
      expect(q.usable).toBe(true);
    }
  });

  it('rejects legacy-font Hindi stored as Latin bytes', () => {
    const q = textQuality(LEGACY);
    expect(q.usable).toBe(false);
    expect(q.reasons).toContain('LIKELY_LEGACY_FONT');
  });

  it('rejects visual-order Devanagari', () => {
    const q = textQuality(VISUAL_ORDER);
    expect(q.usable).toBe(false);
    expect(q.reasons).toContain('BROKEN_DEVANAGARI_ORDER');
  });

  it('rejects unmapped glyphs (replacement and private-use characters)', () => {
    expect(textQuality(`${ENGLISH} \uFFFD\uFFFD\uFFFD`).reasons).toContain('UNMAPPED_GLYPHS');
    expect(textQuality(`${HINDI} \uE001\uE002\uE003`).reasons).toContain('UNMAPPED_GLYPHS');
  });

  it('rejects pages with too little text or no letters (scans, page numbers)', () => {
    expect(textQuality('').reasons).toEqual(['TOO_LITTLE_TEXT', 'NO_LETTERS']);
    expect(textQuality('Page 2 of 3').reasons).toContain('TOO_LITTLE_TEXT');
    expect(textQuality('1234567890 '.repeat(10)).reasons).toEqual(['NO_LETTERS']);
  });

  it('rejects Latin text with many legacy-font symbols even when some common words appear', () => {
    const q = textQuality(`${ENGLISH} {{{ ~~~ ||| ;;; {{{ ~~~ ||| ;;; {{{ ~~~`);
    expect(q.reasons).toContain('LIKELY_LEGACY_FONT');
  });

  it('is deterministic and reports its statistics', () => {
    expect(textQuality(LEGACY)).toEqual(textQuality(LEGACY));
    const s = textQuality(HINDI).stats;
    expect(s.devanagariLetters).toBeGreaterThan(50);
    expect(s.brokenDevanagariWords).toBe(0);
    expect(textQuality(ENGLISH).stats.commonLatinWords).toBeGreaterThan(5);
  });
});

const item = (str: string, x: number, y: number, width = str.length * 6, height = 12): PdfTextItem => ({ str, transform: [height, 0, 0, height, x, y], width, height });

describe('buildPageLines (PDF.js items -> ordered lines)', () => {
  const W = 595;
  const H = 842;

  it('joins items on one baseline left to right and orders lines top to bottom', () => {
    const items = [item('Lucknow', 200, 700), item('Order', 50, 760), item('dated 17.12.2026', 120, 760), item('District Magistrate', 50, 700.5)];
    const lines = buildPageLines(2, items, W, H);
    expect(lines.map((l) => l.text)).toEqual(['Order dated 17.12.2026', 'District Magistrate Lucknow']);
    expect(lines.map((l) => l.lineId)).toEqual(['p2-l01', 'p2-l02']);
  });

  it('normalises boxes to the page with a top-left origin', () => {
    const [l] = buildPageLines(1, [item('Order', 59.5, 757.8, 59.5, 12)], W, H);
    expect(l!.bbox.left).toBeCloseTo(0.1, 5);
    expect(l!.bbox.width).toBeCloseTo(0.1, 5);
    expect(l!.bbox.top).toBeCloseTo(1 - (757.8 + 12) / H, 5);
    for (const v of Object.values(l!.bbox)) expect(v).toBeGreaterThanOrEqual(0);
  });

  it('ignores blank items, keeps the input order irrelevant, and returns nothing for an empty page', () => {
    const items = [item('B', 100, 500), item('   ', 10, 500), item('A', 50, 500)];
    expect(buildPageLines(1, items, W, H)).toEqual(buildPageLines(1, [...items].reverse(), W, H));
    expect(buildPageLines(1, items, W, H).map((l) => l.text)).toEqual(['A B']);
    expect(buildPageLines(1, [], W, H)).toEqual([]);
  });

  it('line ids match the OcrLine pattern', () => {
    expect(lineId(3, 7)).toBe('p3-l07');
    expect(lineId(1, 123)).toBe('p1-l123');
    expect(/^p\d+-l\d+$/.test(lineId(10, 1))).toBe(true);
  });
});

describe('checkDocumentLimits (whole document)', () => {
  const page = (p: number, sizeBytes = 500_000, widthPx = 1414, heightPx = 2000) => ({ page: p, sizeBytes, widthPx, heightPx });
  const pdf = (pageCount: number, images = [page(1)], sizeBytes = 1_000_000): DocumentManifest => ({ kind: 'pdf', sizeBytes, pageCount, images });

  it('accepts a multi-page PDF within every limit, including one with no renders (all text layer)', () => {
    expect(checkDocumentLimits(pdf(10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => page(p))))).toEqual([]);
    expect(checkDocumentLimits(pdf(4, []))).toEqual([]);
  });

  it('applies file size and page count at their boundaries', () => {
    const L = DEFAULT_DOCUMENT_LIMITS;
    expect(checkDocumentLimits(pdf(L.maxPages, [], L.maxUploadBytes))).toEqual([]);
    expect(checkDocumentLimits(pdf(L.maxPages + 1, [], L.maxUploadBytes + 1)).map((v) => v.code)).toEqual(['FILE_TOO_LARGE', 'TOO_MANY_PAGES']);
    expect(checkDocumentLimits(pdf(0, [])).map((v) => v.code)).toEqual(['NO_PAGES']);
  });

  it('applies render limits per page and in total, and the OCR page count', () => {
    const big = Array.from({ length: 7 }, (_, i) => page(i + 1, 3_900_000));
    expect(checkDocumentLimits(pdf(7, big)).map((v) => v.code)).toEqual(['RENDERS_TOO_LARGE']);
    expect(checkDocumentLimits(pdf(2, [page(1, 5_000_000), page(2, 100, 4000, 4000)])).map((v) => v.code)).toEqual(['RENDER_TOO_LARGE', 'TOO_MANY_PIXELS']);
    expect(checkDocumentLimits(pdf(10, Array.from({ length: 10 }, (_, i) => page(i + 1))), { ...DEFAULT_DOCUMENT_LIMITS, maxOcrPages: 3 }).map((v) => v.code)).toEqual(['TOO_MANY_OCR_PAGES']);
  });

  it('applies image size limits and rejects pages outside the document or repeated', () => {
    expect(checkDocumentLimits(pdf(2, [page(1, 100, 500, 900), page(2, 100, 600, 10_001)])).map((v) => v.code)).toEqual(['IMAGE_TOO_SMALL', 'IMAGE_TOO_LONG']);
    expect(checkDocumentLimits(pdf(2, [page(1), page(1), page(3)])).map((v) => v.code)).toEqual(['DUPLICATE_PAGE', 'PAGE_OUT_OF_RANGE']);
  });

  it('treats an image upload as a one-page document', () => {
    expect(checkDocumentLimits({ kind: 'image', sizeBytes: 900_000, pageCount: 1, images: [page(1)] })).toEqual([]);
    expect(checkDocumentLimits({ kind: 'image', sizeBytes: 900_000, pageCount: 2, images: [page(1)] }).map((v) => v.code)).toEqual(['IMAGE_DOCUMENT_HAS_PAGES']);
  });

  it('maps violations to existing failure codes only', () => {
    expect(failureCodeFor({ code: 'TOO_MANY_PAGES', limit: 10, actual: 11 })).toBe('TOO_MANY_PAGES');
    expect(failureCodeFor({ code: 'TOO_MANY_OCR_PAGES', limit: 10, actual: 11 })).toBe('TOO_MANY_PAGES');
    expect(failureCodeFor({ code: 'FILE_TOO_LARGE', limit: 1, actual: 2 })).toBe('UNSUPPORTED_FILE');
  });

  it('render scale is deterministic and capped at 2', () => {
    expect(renderScale(595, 842)).toBe(2);
    expect(renderScale(1200, 1600)).toBe(1.25);
    expect(renderScale(0, 0)).toBe(0);
  });
});

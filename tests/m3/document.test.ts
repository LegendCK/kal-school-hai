// M3 document reading: image headers, worker PDF text, whole-document limits (CS-09), coverage rule and assembly
// (M3-0 design sections 3-7, contracts C1-C3, C9). OCR is a stub here; the real Tesseract run is in tesseract.test.ts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_DOCUMENT_LIMITS, OcrDocument, type OcrLine } from '@ksh/shared';
import {
  PDFJS_VERSION,
  PdfReadError,
  assembleOcrDocument,
  readDocument,
  readImageHeader,
  readPdfText,
  type PageImageReader,
  type ReadDeps,
} from '@ksh/api';
import { ROOT, q } from '../helpers.js';
import { ASSETS, fixtureLines, fixtureOcr, makePdf, runEngine } from './helpers.js';

const PNG = new Uint8Array(readFileSync(join(ASSETS, 'fixture-b.en.png')));
const B_LINES = fixtureLines('fixture-b.en.txt');
const NOW = new Date('2026-12-19T06:00:00.000Z');

/** A minimal valid PNG header (IHDR only) of the given size; enough for header and limit checks. */
function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return b;
}

function jpegHeader(w: number, h: number): Uint8Array {
  // SOI, APP0 (length 4, two payload bytes), SOF0 (length 11: precision, height, width, 1 component).
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x01, 0x01, 0x11, 0x00]);
}

function stubReader(lines: (page: number) => string[] = () => ['Scanned page text read by OCR'], confidence = 91.5) {
  const calls: number[] = [];
  const reader: PageImageReader = {
    async readPage(page, image) {
      calls.push(page);
      const h = readImageHeader(image)!;
      return {
        page,
        widthPx: h.widthPx,
        heightPx: h.heightPx,
        lines: lines(page).map((text, i): OcrLine => ({ lineId: `p${page}-l${String(i + 1).padStart(2, '0')}`, text, confidence, bbox: null })),
      };
    },
  };
  return { reader, calls };
}

const deps = (reader: PageImageReader, over: Partial<ReadDeps> = {}): ReadDeps => ({
  reader,
  limits: DEFAULT_DOCUMENT_LIMITS,
  readPdfText,
  now: () => NOW,
  ...over,
});

describe('image header (magic bytes, not the declared type)', () => {
  it('reads PNG and JPEG sizes', () => {
    expect(readImageHeader(PNG)).toEqual({ type: 'png', widthPx: 2300, heightPx: 800 });
    expect(readImageHeader(pngHeader(1200, 1700))).toEqual({ type: 'png', widthPx: 1200, heightPx: 1700 });
    expect(readImageHeader(jpegHeader(1600, 900))).toEqual({ type: 'jpeg', widthPx: 1600, heightPx: 900 });
  });
  it('rejects anything else', () => {
    expect(readImageHeader(new Uint8Array(0))).toBeNull();
    expect(readImageHeader(makePdf([['x']]))).toBeNull();
    expect(readImageHeader(pngHeader(0, 10))).toBeNull();
    expect(readImageHeader(PNG.slice(0, 20))).toBeNull();
  });
});

describe('worker PDF text extraction (every page)', () => {
  it('reads every page, keeps line order and flags a page without text', async () => {
    const pdf = makePdf([B_LINES, [], ['Page three: a second section of the same notice, with enough words.']]);
    const copy = pdf.slice();
    const t = await readPdfText(pdf, { maxPages: 10 });
    expect(t.pageCount).toBe(3);
    expect(t.pages.map((p) => p.page)).toEqual([1, 2, 3]);
    expect(t.pages[0]!.lines.map((l) => l.text)).toEqual(B_LINES);
    expect(t.pages[0]!.lines.map((l) => l.lineId)).toEqual(B_LINES.map((_, i) => `p1-l${String(i + 1).padStart(2, '0')}`));
    expect(t.pages[0]!.quality.usable).toBe(true);
    expect(t.pages[1]!.lines).toEqual([]);
    expect(t.pages[1]!.quality).toMatchObject({ usable: false, reasons: expect.arrayContaining(['TOO_LITTLE_TEXT']) });
    expect(t.pages[2]!.quality.usable).toBe(true);
    expect(t.pages[2]!.lines[0]!.lineId).toBe('p3-l01');
    expect(pdf).toEqual(copy); // the caller's bytes are not consumed
  });

  it('counts all pages but reads no more than maxPages', async () => {
    const t = await readPdfText(makePdf([['a'], ['b'], ['c'], ['d']]), { maxPages: 2 });
    expect(t.pageCount).toBe(4);
    expect(t.pages).toHaveLength(2);
  });

  it('refuses bytes that are not a PDF', async () => {
    await expect(readPdfText(new TextEncoder().encode('not a pdf at all'), { maxPages: 10 })).rejects.toBeInstanceOf(PdfReadError);
  });

  it('PDFJS_VERSION matches the installed pdfjs-dist', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'node_modules/pdfjs-dist/package.json'), 'utf8')) as { version: string };
    expect(pkg.version).toBe(PDFJS_VERSION);
  });
});

describe('whole-document reading', () => {
  it('all pages with usable text: pdf-text provider, no OCR, null confidence (C3)', async () => {
    const { reader, calls } = stubReader();
    const out = await readDocument({ kind: 'pdf', bytes: makePdf([B_LINES, ['Second page of the same order with plenty of readable words.']]), renders: [] }, deps(reader));
    expect(calls).toEqual([]);
    expect(out.kind).toBe('ok');
    if (out.kind !== 'ok') return;
    const d = out.document;
    expect(OcrDocument.safeParse(d).success).toBe(true);
    expect(d.provider).toBe('pdf-text');
    expect(d.providerVersion).toBe(`pdfjs-dist ${PDFJS_VERSION}`);
    expect(d.meanConfidence).toBeNull();
    expect(d.pages.map((p) => [p.page, p.source, p.quality?.usable])).toEqual([
      [1, 'TEXT_LAYER', true],
      [2, 'TEXT_LAYER', true],
    ]);
    expect(d.pages.flatMap((p) => p.lines).every((l) => l.confidence === null)).toBe(true);
    expect(out.textPages).toEqual([1, 2]);
  });

  it('mixed document: OCR only where the text is unusable, tesseract provider, mean over OCR lines only', async () => {
    const { reader, calls } = stubReader();
    const render = pngHeader(1200, 1700);
    const out = await readDocument({ kind: 'pdf', bytes: makePdf([B_LINES, [], B_LINES]), renders: [{ page: 2, bytes: render }, { page: 3, bytes: pngHeader(1200, 1700) }] }, deps(reader));
    expect(calls).toEqual([2]); // page 3 had a render but usable text: the render is not OCR'd
    expect(out.kind).toBe('ok');
    if (out.kind !== 'ok') return;
    const d = out.document;
    expect(d.provider).toBe('tesseract');
    expect(d.providerVersion).toMatch(/^pdfjs-dist 6\.5\.438 \+ tesseract\.js 7\.0\.0 \(eng\+hin\)$/);
    expect(d.meanConfidence).toBe(91.5);
    const p2 = d.pages[1]!;
    expect(p2).toMatchObject({ page: 2, source: 'OCR', widthPx: 1200, heightPx: 1700, quality: { usable: false } });
    expect(p2.renderSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(d.pages[0]!.renderSha256).toBeUndefined();
    expect(out).toMatchObject({ ocrPages: [2], textPages: [1, 3] });
  });

  it('coverage rule: a page that needs OCR without a render is a gap, and nothing is OCR\'d', async () => {
    const { reader, calls } = stubReader();
    const out = await readDocument({ kind: 'pdf', bytes: makePdf([[], B_LINES, []]), renders: [{ page: 1, bytes: pngHeader(1200, 1700) }] }, deps(reader));
    expect(out).toEqual({ kind: 'coverage-gap', reasonCode: 'REVIEW_UNREADABLE_DOCUMENT', missing: [{ page: 3, why: 'NO_RENDER' }] });
    expect(calls).toEqual([]);
  });

  it('coverage rule: a render that is not an image, or an OCR failure, is a gap', async () => {
    const notImage = await readDocument({ kind: 'pdf', bytes: makePdf([[]]), renders: [{ page: 1, bytes: new TextEncoder().encode('<svg/>') }] }, deps(stubReader().reader));
    expect(notImage).toMatchObject({ kind: 'coverage-gap', missing: [{ page: 1, why: 'RENDER_NOT_AN_IMAGE' }] });

    const failing: PageImageReader = { readPage: vi.fn(async () => Promise.reject(new Error('worker crashed'))) };
    const failed = await readDocument({ kind: 'pdf', bytes: makePdf([[], B_LINES]), renders: [{ page: 1, bytes: pngHeader(1200, 1700) }] }, deps(failing));
    expect(failed).toEqual({ kind: 'coverage-gap', reasonCode: 'REVIEW_UNREADABLE_DOCUMENT', missing: [{ page: 1, why: 'OCR_FAILED' }] });
  });

  it('CS-09: limits apply to the whole document before any OCR call', async () => {
    const { reader, calls } = stubReader();
    const r = (page: number) => ({ page, bytes: pngHeader(1200, 1700) });

    const tooManyPages = await readDocument({ kind: 'pdf', bytes: makePdf(Array.from({ length: 11 }, () => [] as string[])), renders: [r(1)] }, deps(reader));
    expect(tooManyPages).toMatchObject({ kind: 'rejected', failureCode: 'TOO_MANY_PAGES', violations: [{ code: 'TOO_MANY_PAGES', limit: 10, actual: 11 }] });

    // The worker's own count of pages needing OCR, even when fewer renders were uploaded.
    const limits = { ...DEFAULT_DOCUMENT_LIMITS, maxOcrPages: 2 };
    const tooManyOcr = await readDocument({ kind: 'pdf', bytes: makePdf([[], [], []]), renders: [r(1)] }, deps(reader, { limits }));
    expect(tooManyOcr).toMatchObject({ kind: 'rejected', failureCode: 'TOO_MANY_PAGES', violations: [{ code: 'TOO_MANY_OCR_PAGES', limit: 2, actual: 3 }] });

    const tiny = await readDocument({ kind: 'pdf', bytes: makePdf([[]]), renders: [{ page: 1, bytes: pngHeader(300, 400) }] }, deps(reader));
    expect(tiny).toMatchObject({ kind: 'rejected', failureCode: 'UNSUPPORTED_FILE', violations: [{ code: 'IMAGE_TOO_SMALL', page: 1 }] });

    const outOfRange = await readDocument({ kind: 'pdf', bytes: makePdf([[]]), renders: [r(1), r(2)] }, deps(reader));
    expect(outOfRange).toMatchObject({ kind: 'rejected', violations: [{ code: 'PAGE_OUT_OF_RANGE', page: 2 }] });

    const big = await readDocument({ kind: 'pdf', bytes: new Uint8Array(DEFAULT_DOCUMENT_LIMITS.maxUploadBytes + 1), renders: [] }, deps(reader));
    expect(big).toMatchObject({ kind: 'rejected', failureCode: 'UNSUPPORTED_FILE', violations: [{ code: 'FILE_TOO_LARGE' }] });

    const notPdf = await readDocument({ kind: 'pdf', bytes: new TextEncoder().encode('hello'), renders: [] }, deps(reader));
    expect(notPdf).toMatchObject({ kind: 'rejected', failureCode: 'UNSUPPORTED_FILE' });

    expect(calls).toEqual([]);
  });

  it('image upload: one OCR page; bad images are refused before OCR', async () => {
    const { reader, calls } = stubReader();
    const ok = await readDocument({ kind: 'image', bytes: PNG }, deps(reader));
    expect(ok).toMatchObject({ kind: 'ok', ocrPages: [1], document: { provider: 'tesseract', pages: [{ page: 1, source: 'OCR', widthPx: 2300, heightPx: 800 }] } });
    expect(await readDocument({ kind: 'image', bytes: makePdf([['x']]) }, deps(reader))).toMatchObject({ kind: 'rejected', failureCode: 'UNSUPPORTED_FILE' });
    expect(await readDocument({ kind: 'image', bytes: pngHeader(4000, 4000) }, deps(reader))).toMatchObject({ kind: 'rejected', violations: [{ code: 'TOO_MANY_PIXELS' }] });
    expect(calls).toEqual([1]);
  });

  it('assembly sorts pages and validates against the shared schema', () => {
    const doc = assembleOcrDocument(
      [
        { page: 2, source: 'OCR', widthPx: 10, heightPx: 10, lines: [{ lineId: 'p2-l01', text: 'abcd', confidence: 50, bbox: null }] },
        { page: 1, source: 'TEXT_LAYER', widthPx: null, heightPx: null, lines: [{ lineId: 'p1-l01', text: 'abcdefgh', confidence: null, bbox: null }] },
      ],
      NOW,
    );
    expect(doc.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(doc.meanConfidence).toBe(50); // text-layer lines do not dilute the OCR mean
    expect(() => assembleOcrDocument([{ page: 1, source: 'OCR', widthPx: 1, heightPx: 1, lines: [], renderSha256: 'nothex' }], NOW)).toThrow();
  });
});

describe('the M1 engine is unchanged by where the text came from', () => {
  it('Fixture B from the PDF text layer gives the same verdict as the reconstructed-text fixture', async () => {
    const out = await readDocument({ kind: 'pdf', bytes: makePdf([B_LINES]), renders: [] }, deps(stubReader().reader));
    if (out.kind !== 'ok') throw new Error(out.kind);
    const query = q(3, 'AIDED', '2023-01-05');
    const fromPdf = runEngine(out.document, query);
    const fromFixture = runEngine(fixtureOcr('fixture-b.en.txt'), query);
    expect(fromPdf.result.verdict).toBe('MATCH');
    expect(fromPdf.result.verdict).toBe(fromFixture.result.verdict);
    expect(fromPdf.result.reasonCodes).toEqual(fromFixture.result.reasonCodes);
    expect(fromPdf.x.document.orderNumber.value).toBe('7544/2022-23');
    expect(fromPdf.x.document.issueDate.value).toBe(fromFixture.x.document.issueDate.value);
    expect(fromPdf.x.document.instructions).toHaveLength(fromFixture.x.document.instructions.length);
  });
});

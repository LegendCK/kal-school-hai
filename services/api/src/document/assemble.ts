/**
 * Whole-document reading (M3-0 design sections 3-5, contracts C1-C3, C9).
 *
 * Order matters and is tested:
 *   1. size and format checks on the original;
 *   2. the worker's own PDF text extraction (authoritative; the browser's choice is never trusted);
 *   3. whole-document limits, including how many pages would need OCR — all before any OCR call (CS-09);
 *   4. each page becomes TEXT_LAYER (usable embedded text) or OCR (its uploaded render read by Tesseract);
 *   5. coverage rule: if any page could not be read, no OcrDocument is produced and the caller records
 *      REVIEW_REQUIRED / REVIEW_UNREADABLE_DOCUMENT without calling the engine. A partial document is never verified.
 *
 * This module decides nothing about verdicts: it only reports what was read and how.
 */
import { createHash } from 'node:crypto';
import {
  OcrDocument,
  checkDocumentLimits,
  failureCodeFor,
  type DocumentLimits,
  type LimitViolation,
  type OcrLine,
  type PageImage,
} from '@ksh/shared';
import { TESSERACT_LANGS, TESSERACT_VERSION, meanLineConfidence, type PageReading } from '../adapters/ocr/tesseract.js';

const DEFAULT_OCR_LABEL = `tesseract.js ${TESSERACT_VERSION} (${TESSERACT_LANGS.join('+')})`;
import { readImageHeader } from './image-header.js';
import { PdfReadError, type PdfText } from './pdf-text.js';

export const PDFJS_VERSION = '6.5.438';

/** Anything that can read one page image (TesseractReader in production, a stub in tests). */
export interface PageImageReader {
  readPage(page: number, image: Uint8Array): Promise<PageReading>;
  /** Engine and language order for providerVersion (TesseractReader.label). */
  readonly label?: string;
}

export interface RenderedPage {
  page: number;
  bytes: Uint8Array;
}

export type DocumentInput =
  | { kind: 'pdf'; bytes: Uint8Array; renders: readonly RenderedPage[] }
  | { kind: 'image'; bytes: Uint8Array };

export interface ReadDeps {
  reader: PageImageReader;
  limits: DocumentLimits;
  readPdfText: (bytes: Uint8Array, opts: { maxPages: number }) => Promise<PdfText>;
  now: () => Date;
}

export type MissingReason = 'NO_RENDER' | 'RENDER_NOT_AN_IMAGE' | 'OCR_FAILED';

export type ReadOutcome =
  | { kind: 'ok'; document: OcrDocument; ocrPages: number[]; textPages: number[] }
  | { kind: 'rejected'; failureCode: 'TOO_MANY_PAGES' | 'UNSUPPORTED_FILE'; violations: LimitViolation[]; detail: string }
  | { kind: 'coverage-gap'; reasonCode: 'REVIEW_UNREADABLE_DOCUMENT'; missing: { page: number; why: MissingReason }[] };

/** One page as it will appear in the OcrDocument. */
export interface AssembledPage {
  page: number;
  source: 'TEXT_LAYER' | 'OCR';
  widthPx: number | null;
  heightPx: number | null;
  lines: OcrLine[];
  quality?: { usable: boolean; reasons: string[] };
  renderSha256?: string;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

const reject = (violations: LimitViolation[], detail: string): ReadOutcome => ({
  kind: 'rejected',
  // The first violation decides the code; TOO_MANY_PAGES wins when present so the user hears about pages first.
  failureCode: violations.some((v) => failureCodeFor(v) === 'TOO_MANY_PAGES') ? 'TOO_MANY_PAGES' : 'UNSUPPORTED_FILE',
  violations,
  detail,
});

const unsupported = (detail: string): ReadOutcome => ({ kind: 'rejected', failureCode: 'UNSUPPORTED_FILE', violations: [], detail });

function pageImage(page: number, bytes: Uint8Array): PageImage | null {
  const h = readImageHeader(bytes);
  return h ? { page, sizeBytes: bytes.byteLength, widthPx: h.widthPx, heightPx: h.heightPx } : null;
}

/** Provider id and version string for a set of pages (C3). */
export function providerFor(pages: readonly AssembledPage[], ocrLabel = DEFAULT_OCR_LABEL): Pick<OcrDocument, 'provider' | 'providerVersion'> {
  const anyOcr = pages.some((p) => p.source === 'OCR');
  const anyText = pages.some((p) => p.source === 'TEXT_LAYER');
  const parts: string[] = [];
  if (anyText) parts.push(`pdfjs-dist ${PDFJS_VERSION}`);
  if (anyOcr) parts.push(ocrLabel);
  return { provider: anyOcr ? 'tesseract' : 'pdf-text', providerVersion: parts.join(' + ') };
}

/** Pure assembly (C2, C3). Validates the result against the shared OcrDocument schema. */
export function assembleOcrDocument(pages: readonly AssembledPage[], now: Date, ocrLabel?: string): OcrDocument {
  const sorted = [...pages].sort((a, b) => a.page - b.page);
  const ocrLines = sorted.filter((p) => p.source === 'OCR').flatMap((p) => p.lines);
  return OcrDocument.parse({
    schemaVersion: '1',
    ...providerFor(sorted, ocrLabel),
    createdAt: now.toISOString(),
    meanConfidence: meanLineConfidence(ocrLines),
    pages: sorted.map((p) => ({
      page: p.page,
      widthPx: p.widthPx,
      heightPx: p.heightPx,
      lines: p.lines,
      source: p.source,
      ...(p.quality ? { quality: p.quality } : {}),
      ...(p.renderSha256 ? { renderSha256: p.renderSha256 } : {}),
    })),
  });
}

async function ocrPage(reader: PageImageReader, page: number, bytes: Uint8Array): Promise<AssembledPage | MissingReason> {
  try {
    const r = await reader.readPage(page, bytes);
    return { page, source: 'OCR', widthPx: r.widthPx, heightPx: r.heightPx, lines: r.lines, renderSha256: sha256(bytes) };
  } catch {
    return 'OCR_FAILED';
  }
}

export async function readDocument(input: DocumentInput, deps: ReadDeps): Promise<ReadOutcome> {
  const { limits } = deps;
  if (input.bytes.byteLength > limits.maxUploadBytes) {
    return reject([{ code: 'FILE_TOO_LARGE', limit: limits.maxUploadBytes, actual: input.bytes.byteLength }], 'The file is too large');
  }

  if (input.kind === 'image') {
    const img = pageImage(1, input.bytes);
    if (!img) return unsupported('The image is not a PNG or JPEG');
    const v = checkDocumentLimits({ kind: 'image', sizeBytes: input.bytes.byteLength, pageCount: 1, images: [img] }, limits);
    if (v.length) return reject(v, 'The image is outside the limits');
    const page = await ocrPage(deps.reader, 1, input.bytes);
    if (typeof page === 'string') return { kind: 'coverage-gap', reasonCode: 'REVIEW_UNREADABLE_DOCUMENT', missing: [{ page: 1, why: page }] };
    return { kind: 'ok', document: assembleOcrDocument([page], deps.now(), deps.reader.label), ocrPages: [1], textPages: [] };
  }

  // ---- PDF ----
  let text: PdfText;
  try {
    text = await deps.readPdfText(input.bytes, { maxPages: limits.maxPages });
  } catch (e) {
    if (e instanceof PdfReadError) return unsupported(e.message);
    throw e;
  }

  // Renders are untrusted: only real PNG/JPEG headers count as images; anything else is unreadable for its page.
  const renders = new Map<number, Uint8Array>();
  const images: PageImage[] = [];
  const notImages = new Set<number>();
  for (const r of input.renders) {
    const img = pageImage(r.page, r.bytes);
    if (img) images.push(img);
    else notImages.add(r.page);
    renders.set(r.page, r.bytes);
  }
  const violations = checkDocumentLimits({ kind: 'pdf', sizeBytes: input.bytes.byteLength, pageCount: text.pageCount, images }, limits);
  // The worker's own count of pages that need OCR, checked before any OCR call.
  const needOcr = text.pages.filter((p) => !p.quality.usable).map((p) => p.page);
  if (needOcr.length > limits.maxOcrPages && !violations.some((v) => v.code === 'TOO_MANY_OCR_PAGES')) {
    violations.push({ code: 'TOO_MANY_OCR_PAGES', limit: limits.maxOcrPages, actual: needOcr.length });
  }
  if (violations.length) return reject(violations, 'The document is outside the limits');

  // Pages that cannot be read are known before any OCR call: report the gap without spending OCR time.
  const missing: { page: number; why: MissingReason }[] = [];
  for (const page of needOcr) {
    if (notImages.has(page)) missing.push({ page, why: 'RENDER_NOT_AN_IMAGE' });
    else if (!renders.has(page)) missing.push({ page, why: 'NO_RENDER' });
  }
  if (missing.length) return { kind: 'coverage-gap', reasonCode: 'REVIEW_UNREADABLE_DOCUMENT', missing };

  const pages: AssembledPage[] = [];
  for (const p of text.pages) {
    const quality = { usable: p.quality.usable, reasons: [...p.quality.reasons] };
    if (p.quality.usable) {
      pages.push({
        page: p.page,
        source: 'TEXT_LAYER',
        widthPx: null,
        heightPx: null,
        lines: p.lines.map((l) => ({ lineId: l.lineId, text: l.text, confidence: null, bbox: l.bbox })),
        quality,
      });
      continue;
    }
    const read = await ocrPage(deps.reader, p.page, renders.get(p.page)!);
    if (typeof read === 'string') missing.push({ page: p.page, why: read });
    else pages.push({ ...read, quality });
  }

  if (missing.length) return { kind: 'coverage-gap', reasonCode: 'REVIEW_UNREADABLE_DOCUMENT', missing };
  return {
    kind: 'ok',
    document: assembleOcrDocument(pages, deps.now(), deps.reader.label),
    ocrPages: pages.filter((p) => p.source === 'OCR').map((p) => p.page),
    textPages: pages.filter((p) => p.source === 'TEXT_LAYER').map((p) => p.page),
  };
}

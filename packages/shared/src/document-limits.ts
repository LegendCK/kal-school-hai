/**
 * Whole-document limits (M3-0 design, section 4). Checked in the browser before upload and again by the API and the
 * worker before any OCR call. Defaults are provisional until calibration and the Lambda timing (M0.5b).
 */

export interface DocumentLimits {
  maxUploadBytes: number;
  maxPages: number;
  maxOcrPages: number;
  maxRenderBytes: number;
  maxRenderBytesTotal: number;
  maxPagePixels: number;
  minShortSidePx: number;
  maxLongSidePx: number;
}

export const DEFAULT_DOCUMENT_LIMITS: DocumentLimits = {
  maxUploadBytes: 8 * 1024 * 1024,
  maxPages: 10,
  maxOcrPages: 10,
  maxRenderBytes: 4 * 1024 * 1024,
  maxRenderBytesTotal: 24 * 1024 * 1024,
  maxPagePixels: 12_000_000,
  minShortSidePx: 600,
  maxLongSidePx: 10_000,
};

export interface PageImage {
  page: number;
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
}

export interface DocumentManifest {
  kind: 'pdf' | 'image';
  sizeBytes: number;
  pageCount: number;
  /** Rendered pages (PDF) or the image itself (image upload, page 1). */
  images: readonly PageImage[];
}

export type LimitViolation =
  | { code: 'FILE_TOO_LARGE'; limit: number; actual: number }
  | { code: 'NO_PAGES' }
  | { code: 'TOO_MANY_PAGES'; limit: number; actual: number }
  | { code: 'IMAGE_DOCUMENT_HAS_PAGES'; actual: number }
  | { code: 'TOO_MANY_OCR_PAGES'; limit: number; actual: number }
  | { code: 'PAGE_OUT_OF_RANGE'; page: number }
  | { code: 'DUPLICATE_PAGE'; page: number }
  | { code: 'RENDER_TOO_LARGE'; page: number; limit: number; actual: number }
  | { code: 'RENDERS_TOO_LARGE'; limit: number; actual: number }
  | { code: 'TOO_MANY_PIXELS'; page: number; limit: number; actual: number }
  | { code: 'IMAGE_TOO_SMALL'; page: number; limit: number; actual: number }
  | { code: 'IMAGE_TOO_LONG'; page: number; limit: number; actual: number };

/** Existing failure codes (no new ones): page counts map to TOO_MANY_PAGES, everything else to UNSUPPORTED_FILE. */
export const failureCodeFor = (v: LimitViolation): 'TOO_MANY_PAGES' | 'UNSUPPORTED_FILE' =>
  v.code === 'TOO_MANY_PAGES' || v.code === 'TOO_MANY_OCR_PAGES' ? 'TOO_MANY_PAGES' : 'UNSUPPORTED_FILE';

/** Every violation across the whole document (empty = within limits). Order is deterministic. */
export function checkDocumentLimits(m: DocumentManifest, l: DocumentLimits = DEFAULT_DOCUMENT_LIMITS): LimitViolation[] {
  const v: LimitViolation[] = [];
  if (m.sizeBytes > l.maxUploadBytes) v.push({ code: 'FILE_TOO_LARGE', limit: l.maxUploadBytes, actual: m.sizeBytes });
  if (m.pageCount < 1) v.push({ code: 'NO_PAGES' });
  if (m.pageCount > l.maxPages) v.push({ code: 'TOO_MANY_PAGES', limit: l.maxPages, actual: m.pageCount });
  if (m.kind === 'image' && m.pageCount !== 1) v.push({ code: 'IMAGE_DOCUMENT_HAS_PAGES', actual: m.pageCount });
  if (m.images.length > l.maxOcrPages) v.push({ code: 'TOO_MANY_OCR_PAGES', limit: l.maxOcrPages, actual: m.images.length });

  const seen = new Set<number>();
  let total = 0;
  for (const img of [...m.images].sort((a, b) => a.page - b.page)) {
    if (img.page < 1 || img.page > m.pageCount) v.push({ code: 'PAGE_OUT_OF_RANGE', page: img.page });
    if (seen.has(img.page)) v.push({ code: 'DUPLICATE_PAGE', page: img.page });
    seen.add(img.page);
    total += img.sizeBytes;
    if (img.sizeBytes > l.maxRenderBytes) v.push({ code: 'RENDER_TOO_LARGE', page: img.page, limit: l.maxRenderBytes, actual: img.sizeBytes });
    const pixels = img.widthPx * img.heightPx;
    if (pixels > l.maxPagePixels) v.push({ code: 'TOO_MANY_PIXELS', page: img.page, limit: l.maxPagePixels, actual: pixels });
    const short = Math.min(img.widthPx, img.heightPx);
    const long = Math.max(img.widthPx, img.heightPx);
    if (short < l.minShortSidePx) v.push({ code: 'IMAGE_TOO_SMALL', page: img.page, limit: l.minShortSidePx, actual: short });
    if (long > l.maxLongSidePx) v.push({ code: 'IMAGE_TOO_LONG', page: img.page, limit: l.maxLongSidePx, actual: long });
  }
  if (total > l.maxRenderBytesTotal) v.push({ code: 'RENDERS_TOO_LARGE', limit: l.maxRenderBytesTotal, actual: total });
  return v;
}

/** Deterministic render scale for a PDF page given its size in PDF points: min(2, 2000 / longest side). */
export function renderScale(widthPt: number, heightPt: number): number {
  const longest = Math.max(widthPt, heightPt);
  return longest <= 0 ? 0 : Math.min(2, 2000 / longest);
}

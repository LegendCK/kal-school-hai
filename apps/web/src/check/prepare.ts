// Turns the chosen file into the C5 upload set (API_SPECIFICATION 3.2): the original, plus a PNG render of page 1
// for a PDF. Checks run here for fast feedback; the API and worker repeat them.
import { checkDocumentLimits } from '@ksh/shared';
import { MAX_PDF_PAGES, checkFile, sha256Hex, type UploadType } from './file-checks.js';
import type { PdfPreparation } from './pdf.js';

export interface PreparedObject {
  bytes: Uint8Array;
  sizeBytes: number;
  sha256: string;
}
export interface PreparedDocument {
  original: PreparedObject & { contentType: UploadType; pageCount?: number };
  renders: (PreparedObject & { page: number; widthPx: number; heightPx: number })[];
}

/** A file the browser refuses, with the locale key that explains why. */
export class PrepareError extends Error {
  override readonly name = 'PrepareError';
  constructor(
    readonly messageKey: string,
    readonly values: Record<string, unknown> = {},
  ) {
    super(messageKey);
  }
}

export type PdfPreparer = (bytes: Uint8Array, maxPages: number) => Promise<PdfPreparation>;
const loadPdfPreparer: PdfPreparer = async (bytes, maxPages) => (await import('./pdf.js')).preparePdf(bytes, maxPages);

/** The bytes of a file. FileReader works in every supported browser (and in jsdom, used by the component tests). */
export function readBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error ?? new Error('file could not be read'));
    r.readAsArrayBuffer(blob);
  });
}

export async function prepareDocument(file: Blob, preparePdf: PdfPreparer = loadPdfPreparer): Promise<PreparedDocument> {
  // Size before anything is read, so an oversized file is refused without loading it.
  const early = checkFile(file.size, new Uint8Array(0));
  if (!early.ok && early.messageKey !== 'check.fileErrors.type') throw new PrepareError(early.messageKey, early.values);
  const bytes = await readBytes(file);
  const check = checkFile(bytes.byteLength, bytes.subarray(0, 8));
  if (!check.ok) throw new PrepareError(check.messageKey, check.values);
  const original = { bytes, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes), contentType: check.type };
  if (check.type !== 'application/pdf') return { original, renders: [] };

  let pdf: PdfPreparation;
  try {
    pdf = await preparePdf(bytes, MAX_PDF_PAGES);
  } catch {
    throw new PrepareError('check.fileErrors.pdfUnreadable');
  }
  if (pdf.pageCount > MAX_PDF_PAGES) throw new PrepareError('check.fileErrors.tooManyPages', { count: pdf.pageCount });
  if (!pdf.render) throw new PrepareError('check.fileErrors.pdfUnreadable');
  const r = pdf.render;
  const render = { page: 1, bytes: r.bytes, sizeBytes: r.bytes.byteLength, sha256: await sha256Hex(r.bytes), widthPx: r.widthPx, heightPx: r.heightPx };
  // The same whole-document limits the worker applies (render size, pixels, sides); anything over them is refused here.
  const violations = checkDocumentLimits({ kind: 'pdf', sizeBytes: original.sizeBytes, pageCount: pdf.pageCount, images: [render] });
  if (violations.length) throw new PrepareError('check.fileErrors.renderLimits');
  return { original: { ...original, pageCount: pdf.pageCount }, renders: [render] };
}

// One-page PDF to PNG in the browser (FRONTEND 4.2; M3-0 design C5). pdf.js is loaded only here, on demand, with the
// worker served from this origin and the backend's safe options (no font loading, no XFA, no worker fetches).
// The original PDF is uploaded too; the worker re-reads its text layer itself and uses the render only for OCR.
import { renderScale } from '@ksh/shared';

export interface PdfRender {
  bytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}
export interface PdfPreparation {
  pageCount: number;
  /** Page 1 as PNG; null when the PDF has more pages than allowed (nothing is rendered then). */
  render: PdfRender | null;
}

export class PdfUnreadableError extends Error {
  override readonly name = 'PdfUnreadableError';
}

export async function preparePdf(bytes: Uint8Array, maxPages: number): Promise<PdfPreparation> {
  const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  const task = lib.getDocument({
    data: bytes.slice(),
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    verbosity: 0,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy();
    throw new PdfUnreadableError('pdf could not be opened');
  }
  try {
    if (doc.numPages > maxPages) return { pageCount: doc.numPages, render: null };
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: renderScale(base.width, base.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new PdfUnreadableError('page could not be rendered');
    return { pageCount: doc.numPages, render: { bytes: new Uint8Array(await blob.arrayBuffer()), widthPx: canvas.width, heightPx: canvas.height } };
  } catch (e) {
    throw e instanceof PdfUnreadableError ? e : new PdfUnreadableError('pdf could not be rendered');
  } finally {
    await task.destroy();
  }
}

/**
 * Worker-side PDF text reader (M3-0 design C7). Reads the embedded text of **every** page from the original PDF with
 * pdfjs-dist (the same pinned version the browser uses), never renders, and runs the shared quality checks, so the
 * worker's own result decides which pages are text and which need OCR. The bytes are untrusted: no font loading, no
 * XFA, no worker or network fetches, and the loading task is destroyed after reading. (pdf.js 6 no longer compiles
 * fonts with eval, so the older isEvalSupported switch no longer exists.)
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { buildPageLines, textQuality, type PageLine, type PdfTextItem, type TextQuality } from '@ksh/shared';

export interface PdfPageText {
  page: number;
  widthPt: number;
  heightPt: number;
  lines: PageLine[];
  quality: TextQuality;
}

export interface PdfText {
  pageCount: number;
  pages: PdfPageText[];
}

export class PdfReadError extends Error {}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjs: Promise<PdfJs> | null = null;

const load = () =>
  (pdfjs ??= (async () => {
    // Resolved through Node's resolver so that, in Lambda, the copy in the OCR layer (/opt/nodejs/node_modules, on
    // NODE_PATH) is found; importing by file URL also keeps bundlers from inlining pdf.js (M2 packaging).
    const require = createRequire(import.meta.url);
    const lib = (await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href)) as PdfJs;
    lib.GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
    return lib;
  })());

/** Reads every page up to `maxPages`; a document with more pages is reported by pageCount and not read further. */
export async function readPdfText(bytes: Uint8Array, opts: { maxPages: number }): Promise<PdfText> {
  const lib = await load();
  // pdf.js takes ownership of the buffer it is given; pass a copy so the caller's bytes stay intact.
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
  } catch (e) {
    await task.destroy();
    throw new PdfReadError(`The PDF could not be opened: ${(e as Error).name ?? 'error'}`);
  }
  try {
    const pageCount = doc.numPages;
    const pages: PdfPageText[] = [];
    for (let p = 1; p <= Math.min(pageCount, opts.maxPages); p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: PdfTextItem[] = [];
      for (const i of content.items) if ('str' in i) items.push(i);
      const lines = buildPageLines(p, items, vp.width, vp.height);
      pages.push({ page: p, widthPt: vp.width, heightPt: vp.height, lines, quality: textQuality(lines.map((l) => l.text).join('\n')) });
      page.cleanup();
    }
    return { pageCount, pages };
  } finally {
    await task.destroy();
  }
}

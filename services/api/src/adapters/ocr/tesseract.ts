/**
 * Tesseract.js page reader and the default OCR provider (TD-06, M3-0 design section 7).
 * Hindi and English data come from the bundled @tesseract.js-data packages on disk, never from the network (without a
 * local langPath, tesseract.js downloads them from a CDN). tesseract.js 7.0.0 cannot take the data as bytes: it loads
 * `{code, data}` objects but then passes `data` as the language name at init. So the reader copies the two bundled files
 * once into a private temporary folder (mkdtemp, removed on close) and gives that folder as a local langPath. The cache
 * is disabled, so nothing else is written. One worker is reused for all pages of a document.
 */
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { OcrDocument, OcrLine } from '@ksh/shared';
import { lineId } from '@ksh/shared';
import { readImageHeader } from '../../document/image-header.js';
import type { OcrInput, OcrProvider } from '../ports.js';
import { TESSERACT_LANGS, type TesseractLang } from './langs.js';

export { TESSERACT_LANG_CODES, TESSERACT_LANGS, parseTesseractLangs, type TesseractLang } from './langs.js';

export const TESSERACT_VERSION = '7.0.0';
/** LSTM-only integer models (smaller and faster); the same files the bundled packages ship. */
const MODEL_DIR = '4.0.0_best_int';

export interface PageReading {
  page: number;
  widthPx: number;
  heightPx: number;
  lines: OcrLine[];
}

type TesseractModule = typeof import('tesseract.js');
type TWorker = Awaited<ReturnType<TesseractModule['createWorker']>>;

const require = createRequire(import.meta.url);

/** Absolute path of a bundled traineddata file (exported for the no-download test). */
export function traineddataPath(lang: TesseractLang): string {
  return join(dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`)), MODEL_DIR, `${lang}.traineddata.gz`);
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

export class OcrTimeout extends Error {}

/** Rejects if `p` has not settled within `ms`; the timer never keeps the process alive. */
function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new OcrTimeout(`${what} did not finish within ${ms} ms`)), ms);
    timer.unref();
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

export interface TesseractReaderOptions {
  /** Language order, primary first. Default TESSERACT_LANGS. */
  langs?: readonly TesseractLang[];
  /** Worker start-up, including loading the language data. */
  startTimeoutMs?: number;
  /** One page. A stuck worker is closed so the next page starts a fresh one. */
  pageTimeoutMs?: number;
}

export class TesseractReader {
  private readonly startTimeoutMs: number;
  private readonly pageTimeoutMs: number;
  readonly langs: readonly TesseractLang[];
  /** Engine and language order, recorded as the OcrDocument's providerVersion. */
  readonly label: string;
  constructor(opts: TesseractReaderOptions = {}) {
    this.langs = opts.langs ?? TESSERACT_LANGS;
    if (!this.langs.length || new Set(this.langs).size !== this.langs.length) throw new Error('Invalid Tesseract language list');
    this.label = `tesseract.js ${TESSERACT_VERSION} (${this.langs.join('+')})`;
    this.startTimeoutMs = opts.startTimeoutMs ?? 60_000;
    this.pageTimeoutMs = opts.pageTimeoutMs ?? 60_000;
  }

  private worker: Promise<TWorker> | null = null;
  private langDir: string | null = null;

  private start(): Promise<TWorker> {
    return (this.worker ??= (async () => {
      // Loaded through Node's resolver (not an ESM import) so that, in Lambda, the copy in the OCR layer
      // (/opt/nodejs/node_modules, on NODE_PATH) is found; bundlers leave this call alone (M2 packaging).
      const { createWorker, OEM } = require('tesseract.js') as TesseractModule;
      const dir = await mkdtemp(join(tmpdir(), 'ksh-tessdata-'));
      this.langDir = dir;
      await Promise.all(this.langs.map((l) => copyFile(traineddataPath(l), join(dir, `${l}.traineddata.gz`))));
      // A plain local path (not a URL) makes tesseract.js read the files from disk; cacheMethod 'none' writes no cache.
      return createWorker([...this.langs], OEM.LSTM_ONLY, { langPath: dir, cacheMethod: 'none', gzip: true, logger: () => {}, errorHandler: () => {} });
    })());
  }

  /** Reads one page image (PNG or JPEG) into lines with confidence (0-100) and boxes normalised to the image. */
  async readPage(page: number, image: Uint8Array): Promise<PageReading> {
    const header = readImageHeader(image);
    if (!header) throw new Error('Not a PNG or JPEG image');
    let data: Awaited<ReturnType<TWorker['recognize']>>['data'];
    try {
      const worker = await withTimeout(this.start(), this.startTimeoutMs, 'Tesseract start-up');
      ({ data } = await withTimeout(worker.recognize(Buffer.from(image), {}, { blocks: true, text: true }), this.pageTimeoutMs, `OCR of page ${page}`));
    } catch (e) {
      // Fail closed: drop the worker (it may be stuck) and let the caller record the page as unread.
      await this.close().catch(() => {});
      throw e;
    }
    const lines: OcrLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const l of para.lines) {
          const text = l.text.replace(/\s+/gu, ' ').trim();
          if (!text) continue;
          const { x0, y0, x1, y1 } = l.bbox;
          lines.push({
            lineId: lineId(page, lines.length + 1),
            text,
            confidence: round1(Math.min(100, Math.max(0, l.confidence))),
            bbox: {
              left: r6(clamp01(x0 / header.widthPx)),
              top: r6(clamp01(y0 / header.heightPx)),
              width: r6(clamp01((x1 - x0) / header.widthPx)),
              height: r6(clamp01((y1 - y0) / header.heightPx)),
            },
          });
        }
      }
    }
    return { page, widthPx: header.widthPx, heightPx: header.heightPx, lines };
  }

  async close(): Promise<void> {
    const w = this.worker;
    const dir = this.langDir;
    this.worker = null;
    this.langDir = null;
    try {
      // If start-up itself is stuck there is no worker handle to terminate (tesseract.js returns it only after init);
      // wait briefly, then give up so the caller is never blocked.
      if (w) await withTimeout(w, 5_000, 'Tesseract start-up').then((x) => x.terminate(), () => undefined);
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  }
}

/** Character-weighted mean confidence over lines that have one (text-layer lines have none). */
export function meanLineConfidence(lines: readonly OcrLine[]): number | null {
  let sum = 0;
  let weight = 0;
  for (const l of lines) {
    if (l.confidence === null) continue;
    const w = [...l.text].length;
    sum += l.confidence * w;
    weight += w;
  }
  return weight === 0 ? null : round1(sum / weight);
}

/** Default OCR provider for a single image upload (one page). Multi-page PDFs go through document/assemble.ts. */
export class TesseractProvider implements OcrProvider {
  readonly id = 'tesseract' as const;
  constructor(
    private readonly reader: TesseractReader = new TesseractReader(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async read(file: OcrInput): Promise<OcrDocument> {
    if (!file.bytes) throw new Error('TesseractProvider needs the image bytes');
    const p = await this.reader.readPage(1, file.bytes);
    return {
      schemaVersion: '1',
      provider: 'tesseract',
      providerVersion: this.reader.label,
      createdAt: this.now().toISOString(),
      meanConfidence: meanLineConfidence(p.lines),
      pages: [{ page: 1, widthPx: p.widthPx, heightPx: p.heightPx, lines: p.lines }],
    };
  }
}

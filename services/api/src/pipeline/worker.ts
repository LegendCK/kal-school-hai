/**
 * The processing worker (M4, BACKEND 2): one verification from QUEUED to COMPLETE or FAILED.
 *
 *   QUEUED -> OCR_RUNNING   readDocument (M3): limits before any OCR, text layer or Tesseract per page, coverage rule
 *          -> EXTRACTING    extractRules + groundAndMerge (rules only; no LLM)
 *          -> VERIFYING     verify() (M1 engine, unchanged rules) against the district's saved orders
 *          -> COMPLETE      result persisted with its evidence and trace
 *
 * Failures: a document outside the limits or not a real PDF/image => FAILED (UNSUPPORTED_FILE / TOO_MANY_PAGES, not
 * retried). A page that cannot be read => COMPLETE with REVIEW_REQUIRED (REVIEW_UNREADABLE_DOCUMENT), the engine never
 * sees a partial document. A storage outage => back to QUEUED and retried until `maxAttempts`, then FAILED
 * (STORAGE_ERROR, retryable). Any other error is not transient => FAILED (INTERNAL) at once. The job queue itself
 * never redelivers (BACKEND 9); a redelivered job for a verification that already started is ignored anyway
 * (markWorkerStarted is conditional). A job unfinished after 5 minutes is marked FAILED (TIMEOUT) by the API.
 */
import { DEFAULT_ENGINE_CONFIG, ENGINE_VERSION, extractRules, groundAndMerge, verify, type EngineConfig } from '@ksh/engine';
import { istDate, type DocumentLimits, type DroppedField, type IndexMeta, type OcrDocument, type OfficialOrder, type ProcessingStatus, type Query, type VerificationRecord, type VerificationResult } from '@ksh/shared';
import type { Config } from '../config.js';
import { ConditionFailed, StorageError, type BlobStore, type Clock, type JobQueue, type LogEntry, type Logger, type OpsRepository, type OrderRepository, type VerificationRepository } from '../adapters/ports.js';
import { readDocument, type PageImageReader, type ReadDeps, type RenderedPage } from '../document/assemble.js';

/** What the API stores in `VerificationRecord.document` (DATABASE_SCHEMA 5.3). */
export interface StoredDocument {
  sha256: string;
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf';
  sizeBytes: number;
  pages: number | null;
  s3Key: string;
  renderKeys: { page: number; key: string }[];
  ocrKey: string | null;
  ocrProvider: OcrDocument['provider'] | null;
  ocrMeanConfidence: number | null;
  ocrCacheHit: boolean;
  /** Gate G-1 inputs from the extractor, kept for re-runs (assisted review). */
  textChars?: number;
  alnumRatio?: number;
}

export interface PipelineDeps {
  verifications: VerificationRepository;
  orders: OrderRepository;
  ops: OpsRepository;
  blobs: BlobStore;
  queue: JobQueue;
  reader: PageImageReader;
  readPdfText: ReadDeps['readPdfText'];
  limits: DocumentLimits;
  clock: Clock;
  config: Pick<Config, 'STAGE' | 'AWS_REGION' | 'OCR_MEAN_MIN_TESSERACT' | 'OCR_FIELD_MIN_TESSERACT' | 'OCR_MEAN_MIN' | 'OCR_FIELD_MIN' | 'OCR_PROVIDER'>;
  runtime: string;
  /** Attempts before FAILED (the first run counts). */
  maxAttempts: number;
  /** Structured log (BACKEND 10): ids, stage, provider, verdict, codes and durations only. Never OCR text. */
  log: Logger;
}

function logLine(deps: PipelineDeps, entry: LogEntry) {
  try {
    deps.log({ msg: 'verification', ...entry });
  } catch {
    // A failing log sink never changes processing.
  }
}

export const ocrKeyFor = (sha256: string) => `ocr/${sha256}.json`;

/** Engine thresholds from configuration (BACKEND 8); the provisional defaults stay until calibration. */
export function engineConfig(c: PipelineDeps['config']): Partial<EngineConfig> {
  return {
    ocrMeanMin: { ...DEFAULT_ENGINE_CONFIG.ocrMeanMin, tesseract: c.OCR_MEAN_MIN_TESSERACT, textract: c.OCR_MEAN_MIN },
    ocrFieldMin: { ...DEFAULT_ENGINE_CONFIG.ocrFieldMin, tesseract: c.OCR_FIELD_MIN_TESSERACT, textract: c.OCR_FIELD_MIN },
    stage: c.STAGE,
  };
}

/** The district's saved orders and index metadata, as verify() takes them. */
export async function loadIndex(deps: Pick<PipelineDeps, 'orders' | 'ops'>, districtCode: string): Promise<{ orders: OfficialOrder[]; meta: IndexMeta }> {
  const stored = await deps.orders.listByDistrict(districtCode);
  const orders = stored.map((s) => s.order);
  const meta = (await deps.ops.getIndexMeta(districtCode)) ?? {
    // No published metadata: describe what is loaded. An empty index gives the epoch, so W_INDEX_STALE is raised.
    indexedAt: stored.map((s) => s.updatedAt).sort().at(-1) ?? new Date(0).toISOString(),
    orderCount: stored.length,
    verdictEligibleCount: stored.filter((s) => s.verdictEligible).length,
    corpusRevision: 'unpublished',
  };
  return { orders, meta };
}

export interface VerifyContext {
  query: Query;
  now: Date;
}

/** One engine run over a stored extraction (also used by assisted review). */
export async function runEngine(
  deps: Pick<PipelineDeps, 'orders' | 'ops' | 'config'>,
  extraction: unknown,
  ocr: { provider: OcrDocument['provider']; meanConfidence: number | null; textChars: number; alnumRatio: number; pages: number },
  ctx: VerifyContext,
  dropped: DroppedField[] = [],
): Promise<VerificationResult> {
  const index = await loadIndex(deps, ctx.query.districtCode);
  return verify({
    extraction,
    dropped,
    ocr,
    query: ctx.query,
    index,
    today: istDate(ctx.now),
    now: ctx.now.toISOString(),
    config: engineConfig(deps.config),
  });
}

export async function processVerification(id: string, deps: PipelineDeps, workerRequestId: string): Promise<void> {
  const started = deps.clock.now();
  try {
    await deps.verifications.markWorkerStarted(id, {
      lambdaRequestId: workerRequestId,
      startedAt: started.toISOString(),
      region: deps.config.AWS_REGION ?? 'local',
      runtime: deps.runtime,
      ocrProvider: deps.config.OCR_PROVIDER,
    });
  } catch (e) {
    if (e instanceof ConditionFailed) return; // redelivered or already processed
    throw e;
  }

  let stage: ProcessingStatus = 'OCR_RUNNING';
  try {
    const v = await deps.verifications.get(id, started);
    if (!v) return; // deleted meanwhile
    const doc = v.document as unknown as StoredDocument;
    const original = await deps.blobs.get(doc.s3Key);
    if (!original) throw new StorageError('The uploaded file is missing');
    const renders: RenderedPage[] = [];
    for (const r of doc.renderKeys) {
      const bytes = await deps.blobs.get(r.key);
      if (bytes) renders.push({ page: r.page, bytes });
    }

    const read = await readDocument(doc.mimeType === 'application/pdf' ? { kind: 'pdf', bytes: original, renders } : { kind: 'image', bytes: original }, {
      reader: deps.reader,
      limits: deps.limits,
      readPdfText: deps.readPdfText,
      now: () => deps.clock.now(),
    });
    const finish = (extra: Partial<VerificationRecord>) => {
      const at = deps.clock.now();
      return { completedAt: at.toISOString(), updatedAt: at.toISOString(), processing: v.processing ? { ...v.processing, durationMs: at.getTime() - started.getTime() } : null, ...extra };
    };

    if (read.kind === 'rejected') {
      await deps.verifications.transition(id, stage, 'FAILED', finish({ failure: { code: read.failureCode, message: read.detail, retryable: false } }));
      logLine(deps, { level: 'WARN', verificationId: id, lambdaRequestId: workerRequestId, status: 'FAILED', failureCode: read.failureCode, durationMs: deps.clock.now().getTime() - started.getTime() });
      return;
    }
    if (read.kind === 'coverage-gap') {
      // The engine never verifies a partial document: G-1 on zero text gives REVIEW_UNREADABLE_DOCUMENT.
      const result = await runEngine(deps, {}, { provider: deps.config.OCR_PROVIDER, meanConfidence: null, textChars: 0, alnumRatio: 0, pages: doc.pages ?? 1 }, { query: v.query, now: deps.clock.now() });
      result.trace.push({
        ruleId: 'COVERAGE',
        outcome: 'FAIL',
        detail: `Pages not read: ${read.missing.map((m) => `${m.page} (${m.why})`).join(', ')}`,
        inputs: { missing: read.missing },
      });
      await deps.verifications.complete(id, result, finish({}));
      logLine(deps, { level: 'INFO', verificationId: id, lambdaRequestId: workerRequestId, status: 'COMPLETE', stage: 'OCR_RUNNING', verdict: result.verdict, reasonCodes: result.reasonCodes, pagesNotRead: read.missing.length, durationMs: deps.clock.now().getTime() - started.getTime() });
      return;
    }

    const ocr = read.document;
    const ocrKey = ocrKeyFor(doc.sha256);
    await deps.blobs.put(ocrKey, new TextEncoder().encode(JSON.stringify(ocr)));
    const document: StoredDocument = { ...doc, pages: ocr.pages.length, ocrKey, ocrProvider: ocr.provider, ocrMeanConfidence: ocr.meanConfidence };
    await deps.verifications.transition(id, stage, 'EXTRACTING', { document: document as unknown as Record<string, unknown>, updatedAt: deps.clock.now().toISOString() });
    stage = 'EXTRACTING';

    const rules = extractRules(ocr);
    const grounded = groundAndMerge(ocr, rules.document, null);
    const extraction = { method: 'RULES_ONLY' as const, modelId: null, fields: grounded.document, dropped: grounded.dropped };
    const withStats: StoredDocument = { ...document, textChars: rules.textChars, alnumRatio: rules.alnumRatio };
    await deps.verifications.transition(id, stage, 'VERIFYING', { extraction, document: withStats as unknown as Record<string, unknown>, updatedAt: deps.clock.now().toISOString() });
    stage = 'VERIFYING';

    const result = await runEngine(
      deps,
      extraction.fields,
      { provider: ocr.provider, meanConfidence: ocr.meanConfidence, textChars: rules.textChars, alnumRatio: rules.alnumRatio, pages: ocr.pages.length },
      { query: v.query, now: deps.clock.now() },
      extraction.dropped,
    );
    await deps.verifications.complete(id, result, { ...finish({}), engineVersion: ENGINE_VERSION });
    logLine(deps, { level: 'INFO', verificationId: id, lambdaRequestId: workerRequestId, status: 'COMPLETE', ocrProvider: ocr.provider, cacheHit: false, verdict: result.verdict, reasonCodes: result.reasonCodes, durationMs: deps.clock.now().getTime() - started.getTime() });
  } catch (e) {
    await failOrRetry(id, stage, e, deps, started, workerRequestId);
  }
}

async function failOrRetry(id: string, stage: ProcessingStatus, e: unknown, deps: PipelineDeps, started: Date, workerRequestId: string): Promise<void> {
  const v = await deps.verifications.get(id, deps.clock.now()).catch(() => null);
  if (!v || v.status !== stage) return;
  const at = deps.clock.now().toISOString();
  const storage = e instanceof StorageError;
  const base = { verificationId: id, lambdaRequestId: workerRequestId, stage, attempts: v.attempts, durationMs: Date.parse(at) - started.getTime() };
  if (storage && v.attempts < deps.maxAttempts) {
    await deps.verifications.transition(id, stage, 'QUEUED', { updatedAt: at });
    logLine(deps, { level: 'WARN', ...base, status: 'QUEUED', failureCode: 'STORAGE_ERROR', retry: true });
    deps.queue.enqueue(id);
    return;
  }
  // The error class only; its message may quote document content, so it is never logged.
  logLine(deps, { level: 'ERROR', ...base, status: 'FAILED', failureCode: storage ? 'STORAGE_ERROR' : 'INTERNAL', errorName: e instanceof Error ? e.constructor.name.replace(/[^A-Za-z]/g, '').slice(0, 40) || 'Error' : 'NonError' });
  await deps.verifications.transition(id, stage, 'FAILED', {
    // Messages are fixed and safe: no stack traces or internal detail reach the client.
    failure: storage
      ? { code: 'STORAGE_ERROR', message: 'The uploaded file could not be read from storage', retryable: true }
      : { code: 'INTERNAL', message: 'Processing failed', retryable: false },
    completedAt: at,
    updatedAt: at,
    processing: v.processing ? { ...v.processing, durationMs: Date.parse(at) - started.getTime() } : null,
  });
}

/** Runs queued work in this process (local dev server and tests). Deployed, an asynchronous Lambda invoke does this. */
export class InProcessQueue implements JobQueue {
  private readonly pending = new Set<Promise<void>>();
  private worker: ((id: string) => Promise<void>) | null = null;

  setWorker(worker: (id: string) => Promise<void>) {
    this.worker = worker;
  }

  enqueue(id: string): void {
    const p: Promise<void> = new Promise<void>((r) => setImmediate(r))
      .then(() => this.worker?.(id))
      .catch(() => undefined)
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  /** Resolves when no work is queued or running (tests). */
  async idle(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending]);
  }
}

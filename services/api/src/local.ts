/**
 * Local wiring (dev server and tests): in-memory repositories and object store, the in-process queue, and a page
 * reader (Tesseract.js locally, a stub in fast tests). Nothing here can reach AWS: no AWS client is constructed, and
 * loadConfig refuses ADAPTERS=aws outside Lambda unless the user deliberately opts in (KSH_ALLOW_LIVE_AWS=1).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_DOCUMENT_LIMITS, type DocumentLimits } from '@ksh/shared';
import type { Config } from './config.js';
import { MemoryBlobStore, MemoryOpsRepository, MemoryUploadRepository, MemoryVerificationRepository, type MemoryOrderRepository } from './adapters/memory/index.js';
import type { Clock, Logger, SourceLinker } from './adapters/ports.js';
import { StaticFlags, type FlagsSource } from './flags.js';
import { RATE_LIMIT_PER_HOUR, createApp } from './app.js';
import type { PageImageReader } from './document/assemble.js';
import { readPdfText } from './document/pdf-text.js';
import { InProcessQueue, processVerification, type PipelineDeps } from './pipeline/worker.js';

export interface LocalAppOptions {
  config: Config;
  orders: MemoryOrderRepository;
  reader: PageImageReader;
  localUploadBase: string;
  clock?: Clock;
  limits?: DocumentLimits;
  ratePerHour?: number;
  maxAttempts?: number;
  readPdfText?: PipelineDeps['readPdfText'];
  runtime?: string;
  /** Runtime flags; default: not paused. */
  flags?: FlagsSource;
  /** Structured log sink; default: discard. The dev server writes JSON lines to stdout. */
  log?: Logger;
  /** Saved-copy links; default none (local), so the source-file endpoint answers 404. */
  sourceLinker?: SourceLinker | null;
}

export async function createLocalApp(opts: LocalAppOptions) {
  if (opts.config.ADAPTERS !== 'memory') throw new Error('createLocalApp runs on in-memory adapters only');
  const clock = opts.clock ?? { now: () => new Date() };
  const verifications = new MemoryVerificationRepository();
  const uploads = new MemoryUploadRepository();
  const blobs = new MemoryBlobStore();
  const ops = new MemoryOpsRepository();
  const queue = new InProcessQueue();
  const limits = opts.limits ?? DEFAULT_DOCUMENT_LIMITS;
  const runtime = opts.runtime ?? `node-${process.version}`;
  const flags = opts.flags ?? new StaticFlags();
  const log: Logger = opts.log ?? (() => {});

  // Index metadata for the loaded corpus (published by corpus-publish when deployed).
  const loaded = await opts.orders.listByDistrict('UP-LKO');
  await ops.putIndexMeta('UP-LKO', {
    indexedAt: clock.now().toISOString(),
    orderCount: loaded.length,
    verdictEligibleCount: loaded.filter((s) => s.verdictEligible).length,
    corpusRevision: 'local-corpus',
    publishedBy: 'local',
  });

  const pipeline: PipelineDeps = {
    verifications,
    orders: opts.orders,
    ops,
    blobs,
    queue,
    reader: opts.reader,
    readPdfText: opts.readPdfText ?? readPdfText,
    limits,
    clock,
    config: opts.config,
    runtime,
    maxAttempts: opts.maxAttempts ?? 2,
    log,
  };
  queue.setWorker((id) => processVerification(id, pipeline, randomUUID()));

  const app = createApp({
    config: opts.config,
    verifications,
    uploads,
    orders: opts.orders,
    ops,
    blobs,
    queue,
    clock,
    limits,
    runtime,
    ipHashSecret: randomBytes(32).toString('hex'),
    ratePerHour: opts.ratePerHour ?? RATE_LIMIT_PER_HOUR,
    localUploadBase: opts.localUploadBase,
    pipeline,
    flags,
    log,
    sourceLinker: opts.sourceLinker ?? null,
  });
  return { app, verifications, uploads, blobs, ops, queue, pipeline, flags };
}

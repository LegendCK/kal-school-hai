import { DEFAULT_DOCUMENT_LIMITS } from '@ksh/shared';
import { RATE_LIMIT_PER_HOUR, createApp } from '../../app.js';
import type { Config } from '../../config.js';
import type { PageImageReader } from '../../document/assemble.js';
import { readPdfText } from '../../document/pdf-text.js';
import { TesseractReader } from '../ocr/tesseract.js';
import { parseTesseractLangs } from '../ocr/langs.js';
import { processVerification, type PipelineDeps } from '../../pipeline/worker.js';
import type { Clock, Logger } from '../ports.js';
import { assertLiveAwsAllowed, createDocumentClient, createLambdaClient, createS3Client, createSsmClient } from './clients.js';
import { DynamoOpsRepository, DynamoOrderRepository, DynamoVerificationRepository } from './dynamo.js';
import { LambdaQueue } from './lambda-queue.js';
import { S3BlobStore, S3SourceLinker, S3UploadSigner } from './s3.js';
import { SsmFlags, readSecureParameter } from './ssm.js';
import { DynamoUploadRepository } from './uploads.js';

/**
 * Deployed wiring (ADAPTERS=aws): the same createApp and processVerification as local, on the AWS adapters.
 * Reached only from the Lambda entry points. Fails closed at cold start: the live-AWS guard runs first, every
 * resource name must be set by the template, and only the free local OCR engine (Tesseract.js) can be wired here;
 * there is no fallback to in-memory adapters or to another provider.
 */
export class AwsWiringError extends Error {}

const REQUIRED = ['TABLE_ORDERS', 'TABLE_VERIFICATIONS', 'TABLE_OPS', 'BUCKET_DATA', 'BUCKET_CORPUS', 'PROCESS_FUNCTION_NAME', 'IP_HASH_SECRET_PARAM'] as const;
type Required = (typeof REQUIRED)[number];

export interface AwsRuntimeOptions {
  log?: Logger;
  clock?: Clock;
  /** Page reader; default Tesseract.js with TESSERACT_LANGS. */
  reader?: PageImageReader;
}

export async function createAwsRuntime(config: Config, opts: AwsRuntimeOptions = {}) {
  assertLiveAwsAllowed(config);
  const missing = REQUIRED.filter((k) => !config[k]);
  if (missing.length) throw new AwsWiringError(`Missing configuration: ${missing.join(', ')}`);
  const env = config as Config & Record<Required, string>;
  if (config.OCR_PROVIDER !== 'tesseract') throw new AwsWiringError(`OCR_PROVIDER=${config.OCR_PROVIDER} is not wired for deployment; only tesseract is`);

  const clock = opts.clock ?? { now: () => new Date() };
  const log: Logger = opts.log ?? (() => {});
  const doc = createDocumentClient(config);
  const s3 = createS3Client(config);
  const lambda = createLambdaClient(config);
  const ssm = createSsmClient(config);

  const orders = new DynamoOrderRepository(doc, env.TABLE_ORDERS);
  const verifications = new DynamoVerificationRepository(doc, env.TABLE_VERIFICATIONS);
  const uploads = new DynamoUploadRepository(doc, env.TABLE_VERIFICATIONS);
  const ops = new DynamoOpsRepository(doc, env.TABLE_OPS);
  const blobs = new S3BlobStore(s3, env.BUCKET_DATA);
  const queue = new LambdaQueue(lambda, env.PROCESS_FUNCTION_NAME, log);
  const flags = new SsmFlags(ssm, `/ksh/${config.STAGE}/flags`, clock);
  const runtime = config.AWS_EXECUTION_ENV ?? `node-${process.version}`;
  const limits = DEFAULT_DOCUMENT_LIMITS;
  const langs = parseTesseractLangs(config.TESSERACT_LANGS);
  if (!langs) throw new AwsWiringError('TESSERACT_LANGS is not a valid language list');
  const reader = opts.reader ?? new TesseractReader({ langs });

  const pipeline: PipelineDeps = { verifications, orders, ops, blobs, queue, reader, readPdfText, limits, clock, config, runtime, maxAttempts: 2, log };
  const ipHashSecret = await readSecureParameter(ssm, env.IP_HASH_SECRET_PARAM);
  const app = createApp({
    config,
    verifications,
    uploads,
    orders,
    ops,
    blobs,
    queue,
    clock,
    limits,
    runtime,
    ipHashSecret,
    ratePerHour: RATE_LIMIT_PER_HOUR,
    localUploadBase: null,
    uploadSigner: new S3UploadSigner(s3, env.BUCKET_DATA),
    pipeline,
    flags,
    log,
    sourceLinker: new S3SourceLinker(s3, env.BUCKET_CORPUS),
  });
  return {
    app,
    pipeline,
    queue,
    /** Runs one verification as the process function (its own request id; BACKEND 11). */
    process: (verificationId: string, workerRequestId: string) => processVerification(verificationId, pipeline, workerRequestId),
  };
}

export type AwsRuntime = Awaited<ReturnType<typeof createAwsRuntime>>;

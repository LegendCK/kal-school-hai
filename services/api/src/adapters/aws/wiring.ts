import { DEFAULT_DOCUMENT_LIMITS } from '@ksh/shared';
import { RATE_LIMIT_PER_HOUR, createApp } from '../../app.js';
import type { Config } from '../../config.js';
import type { PageImageReader } from '../../document/assemble.js';
import { readPdfText } from '../../document/pdf-text.js';
import { TesseractReader } from '../ocr/tesseract.js';
import { parseTesseractLangs } from '../ocr/langs.js';
import { processVerification, type PipelineDeps } from '../../pipeline/worker.js';
import type { Clock, Logger } from '../ports.js';
import { GetCallerIdentityCommand, type STSClient } from '@aws-sdk/client-sts';
import { ModeBRefused, isExpectedRoleArn } from '../../sam-aws-data.js';
import { assertAwsAdaptersAllowed, assertModeBAllowed, createDocumentClient, createLambdaClient, createS3Client, createSsmClient, createStsClient, type ModeBSettings } from './clients.js';
import { DynamoOpsRepository, DynamoOrderRepository, DynamoVerificationRepository } from './dynamo.js';
import { LambdaQueue } from './lambda-queue.js';
import { S3BlobStore, S3SourceLinker, S3UploadSigner } from './s3.js';
import { SsmFlags, readSecureParameter } from './ssm.js';
import { DynamoUploadRepository } from './uploads.js';

/**
 * AWS wiring (ADAPTERS=aws when deployed, or sam-aws-data under SAM Local, Mode B): the same createApp and processVerification as local, on the AWS adapters.
 * Reached only from the Lambda entry points. Fails closed at cold start: the live-AWS guard runs first, every
 * resource name must be set by the template, and only the free local OCR engine (Tesseract.js) can be wired here;
 * there is no fallback to in-memory adapters or to another provider.
 */
export class AwsWiringError extends Error {}

const REQUIRED = ['TABLE_ORDERS', 'TABLE_VERIFICATIONS', 'TABLE_OPS', 'BUCKET_DATA', 'BUCKET_CORPUS', 'PROCESS_FUNCTION_NAME', 'IP_HASH_SECRET_PARAM'] as const;
type Required = (typeof REQUIRED)[number];

/**
 * Mode B start-up checks, before any request is served (docs/M2_HYBRID_PLAN.md 3.3): the credentials must be the
 * dedicated role's in the expected account, and SAM's local Lambda endpoint must answer. Either failure stops start-up.
 */
export async function checkModeB(b: ModeBSettings, sts: STSClient, probe: (url: string) => Promise<unknown> = (url) => fetch(url, { signal: AbortSignal.timeout(3000) })): Promise<void> {
  let id: { Account?: string | undefined; Arn?: string | undefined };
  try {
    id = await sts.send(new GetCallerIdentityCommand({}));
  } catch (e) {
    if (e instanceof ModeBRefused) throw e;
    throw new ModeBRefused('Mode B could not confirm the AWS identity (are the dedicated role credentials present and current?)');
  }
  if (id.Account !== b.accountId) throw new ModeBRefused('Mode B refused: the credentials belong to another AWS account');
  if (!isExpectedRoleArn(id.Arn, b.accountId, b.roleName)) throw new ModeBRefused(`Mode B refused: the credentials are not the dedicated role ${b.roleName}`);
  try {
    await probe(b.lambdaEndpoint);
  } catch {
    throw new ModeBRefused(`Mode B refused: SAM's local Lambda endpoint ${b.lambdaEndpoint} is not reachable (start it with the Mode B start script)`);
  }
}

export interface AwsRuntimeOptions {
  log?: Logger;
  clock?: Clock;
  /** Page reader; default Tesseract.js with TESSERACT_LANGS. */
  reader?: PageImageReader;
  /** Mode B start-up check (tests replace it); default checkModeB with an STS client. */
  checkModeB?: (b: ModeBSettings) => Promise<void>;
}

export async function createAwsRuntime(config: Config, opts: AwsRuntimeOptions = {}) {
  assertAwsAdaptersAllowed(config);
  const missing = REQUIRED.filter((k) => !config[k]);
  if (missing.length) throw new AwsWiringError(`Missing configuration: ${missing.join(', ')}`);
  const env = config as Config & Record<Required, string>;
  if (config.OCR_PROVIDER !== 'tesseract') throw new AwsWiringError(`OCR_PROVIDER=${config.OCR_PROVIDER} is not wired for deployment; only tesseract is`);

  const clock = opts.clock ?? { now: () => new Date() };
  const log: Logger = opts.log ?? (() => {});
  if (config.ADAPTERS === 'sam-aws-data') {
    const b = assertModeBAllowed(config);
    await (opts.checkModeB ?? ((x: ModeBSettings) => checkModeB(x, createStsClient(config))))(b);
  }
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
  const flags = new SsmFlags(ssm, config.FLAGS_PARAM ?? `/ksh/${config.STAGE}/flags`, clock);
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
    // The documented limit; Mode B may raise it for a local demo (KSH_RATE_PER_HOUR is refused in every other mode).
    ratePerHour: config.ADAPTERS === 'sam-aws-data' && config.KSH_RATE_PER_HOUR ? Number(config.KSH_RATE_PER_HOUR) : RATE_LIMIT_PER_HOUR,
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

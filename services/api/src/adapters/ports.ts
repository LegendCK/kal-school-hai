import type { IndexMeta, OcrDocument, OcrProviderId, OfficialOrder, ProcessingStatus, Review, UploadRecord, VerificationRecord, VerificationResult } from '@ksh/shared';

/** Ports (BACKEND 3). The engine never sees these. */

export interface StoredOrder {
  order: OfficialOrder;
  revision: number;
  contentHash: string;
  verdictEligible: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRepository {
  listByDistrict(districtCode: string): Promise<StoredOrder[]>;
  get(orderId: string): Promise<StoredOrder | null>;
  history(orderId: string): Promise<StoredOrder[]>;
  /** Writes REV#n and CURRENT; `expectedRevision` is the current revision (0 for a new order). No-op when unchanged. */
  put(order: OfficialOrder, expectedRevision: number, opts: { stage: 'dev' | 'prod' | 'test'; now: string }): Promise<{ revision: number; changed: boolean }>;
}

export class ConditionFailed extends Error {}
export class AlreadyExists extends Error {}

export interface VerificationRepository {
  /** Creates VER# and IDEM# atomically; a repeated clientRequestId returns the existing verificationId. */
  create(v: VerificationRecord, clientRequestId: string): Promise<{ verificationId: string; created: boolean }>;
  get(verificationId: string, now: Date): Promise<VerificationRecord | null>;
  /**
   * Worker start (DATABASE addendum): QUEUED -> OCR_RUNNING only if still QUEUED, storing the worker's own
   * `context.awsRequestId` as processing.lambdaRequestId. Throws ConditionFailed for a redelivered event.
   */
  markWorkerStarted(verificationId: string, worker: { lambdaRequestId: string; startedAt: string; region: string; runtime: string; ocrProvider: OcrProviderId }): Promise<void>;
  transition(verificationId: string, from: ProcessingStatus, to: ProcessingStatus, patch?: Partial<VerificationRecord>): Promise<void>;
  complete(verificationId: string, result: VerificationResult, patch?: Partial<VerificationRecord>): Promise<void>;
  /** Assisted review (M4): replaces `review` on a COMPLETE verification only; never touches `result` or `extraction`. */
  putReview(verificationId: string, review: Review): Promise<void>;
  delete(verificationId: string): Promise<void>;
}

/** UPL# records (DATABASE_SCHEMA 5.4): what the client declared for an upload set. */
export interface UploadRepository {
  put(u: UploadRecord): Promise<void>;
  get(uploadId: string, now: Date): Promise<UploadRecord | null>;
  delete(uploadId: string): Promise<void>;
  /** An upload starts one verification (API 3.3 "unused"); a second use fails with ConditionFailed. */
  markUsed(uploadId: string, verificationId: string): Promise<void>;
}

/**
 * Presigned POST targets for uploads (S3 when deployed; API 3.2). The policy pins the bucket, the exact key and
 * content type, `content-length-range [1, maxBytes]`, server-side encryption and the expiry. Locally there is none:
 * the app's own `PUT /local-uploads/...` stands in.
 */
export interface UploadSigner {
  sign(key: string, opts: { contentType: string; maxBytes: number; expiresInSeconds: number }): Promise<{ url: string; fields: Record<string, string> }>;
}

/** Short-lived links to saved copies of official files (S3 presigned GET when deployed). None locally. */
export interface SourceLinker {
  link(fileKey: string, expiresInSeconds: number): Promise<string>;
}

/**
 * Structured log sink (BACKEND 10). Callers pass only operational metadata: ids, method, route template, status,
 * stage, codes and durations. Never OCR text, quotes, document bytes, file names, request bodies, free-text values,
 * headers or IP addresses.
 */
export type LogEntry = Record<string, string | number | boolean | null | readonly string[]>;
export type Logger = (entry: LogEntry) => void;

/** Private object storage (S3 `data` bucket when deployed): uploads under `uploads/<id>/`, OCR JSON under `ocr/`. */
export interface BlobStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  /** Deletes every object whose key starts with `prefix`. */
  deletePrefix(prefix: string): Promise<void>;
}

/** A storage call that failed for a reason other than "not found": retried by the worker, then STORAGE_ERROR. */
export class StorageError extends Error {}

/** Hands a verification to the processing worker (asynchronous Lambda invoke when deployed). */
export interface JobQueue {
  enqueue(verificationId: string): void;
}

export interface OpsRepository {
  incrementIpHour(ipHash: string, hourKey: string): Promise<number>;
  incrementDaily(dateKey: string): Promise<number>;
  /** The day's count without changing it (uploads check the cap; only created verifications count). */
  getDaily(dateKey: string): Promise<number>;
  audit(record: { actorArn: string; action: string; targetType: string; targetId: string; beforeHash: string | null; afterHash: string | null; requestId: string; at: string }): Promise<void>;
  getIndexMeta(districtCode: string): Promise<IndexMeta | null>;
  putIndexMeta(districtCode: string, meta: IndexMeta & { publishedBy: string }): Promise<void>;
}

export interface OcrInput {
  bytes?: Uint8Array;
  s3Key: string;
  mimeType: string;
  pages: number;
  sha256: string;
}

export interface OcrProvider {
  readonly id: OcrDocument['provider'];
  read(file: OcrInput): Promise<OcrDocument>;
}

export interface Clock {
  now(): Date;
}

import type { IndexMeta, OcrDocument, OcrProviderId, OfficialOrder, ProcessingStatus, VerificationRecord, VerificationResult } from '@ksh/shared';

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
  delete(verificationId: string): Promise<void>;
}

export interface OpsRepository {
  incrementIpHour(ipHash: string, hourKey: string): Promise<number>;
  incrementDaily(dateKey: string): Promise<number>;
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

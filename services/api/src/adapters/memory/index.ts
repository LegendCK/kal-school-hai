import { isVerdictEligible, type IndexMeta, type OcrProviderId, type OfficialOrder, type ProcessingStatus, type Review, type UploadRecord, type VerificationRecord, type VerificationResult } from '@ksh/shared';
import { contentHash } from '../canonical.js';
import { ConditionFailed, StorageError as StorageErrorImpl, type BlobStore, type OpsRepository, type OrderRepository, type StoredOrder, type UploadRepository, type VerificationRepository } from '../ports.js';

/** In-memory adapters for local tests and the dev server. Refused inside Lambda by config (ADAPTERS guard). */

export class MemoryOrderRepository implements OrderRepository {
  private readonly revisions = new Map<string, StoredOrder[]>();

  async listByDistrict(districtCode: string): Promise<StoredOrder[]> {
    return [...this.revisions.values()]
      .map((r) => structuredClone(r.at(-1)!))
      .filter((s) => s.order.districtCode === districtCode)
      .sort((a, b) => (a.order.issueDate + a.order.orderId).localeCompare(b.order.issueDate + b.order.orderId));
  }

  async get(orderId: string): Promise<StoredOrder | null> {
    const r = this.revisions.get(orderId);
    return r ? structuredClone(r.at(-1)!) : null;
  }

  async history(orderId: string): Promise<StoredOrder[]> {
    return structuredClone(this.revisions.get(orderId) ?? []);
  }

  async put(order: OfficialOrder, expectedRevision: number, opts: { stage: 'dev' | 'prod' | 'test'; now: string }) {
    const revs = this.revisions.get(order.orderId) ?? [];
    const current = revs.at(-1);
    if ((current?.revision ?? 0) !== expectedRevision) throw new ConditionFailed('REVISION_MISMATCH');
    const hash = contentHash(order);
    if (current && current.contentHash === hash) return { revision: current.revision, changed: false };
    const revision = expectedRevision + 1;
    revs.push({
      order: structuredClone(order),
      revision,
      contentHash: hash,
      verdictEligible: isVerdictEligible(order, { stage: opts.stage }),
      createdAt: current?.createdAt ?? opts.now,
      updatedAt: opts.now,
    });
    this.revisions.set(order.orderId, revs);
    return { revision, changed: true };
  }
}

export class MemoryVerificationRepository implements VerificationRepository {
  readonly items = new Map<string, VerificationRecord>();
  private readonly idem = new Map<string, string>();

  async create(v: VerificationRecord, clientRequestId: string) {
    const existing = this.idem.get(clientRequestId);
    if (existing) return { verificationId: existing, created: false };
    if (this.items.has(v.verificationId)) throw new ConditionFailed('verification exists');
    this.items.set(v.verificationId, structuredClone(v));
    this.idem.set(clientRequestId, v.verificationId);
    return { verificationId: v.verificationId, created: true };
  }

  async get(id: string, now: Date) {
    const v = this.items.get(id);
    // TTL deletes lazily, so expired items are treated as not found (DATABASE 10).
    if (!v || v.expiresAt * 1000 <= now.getTime()) return null;
    return structuredClone(v);
  }

  async markWorkerStarted(id: string, w: { lambdaRequestId: string; startedAt: string; region: string; runtime: string; ocrProvider: OcrProviderId }) {
    const v = this.items.get(id);
    if (!v || v.status !== 'QUEUED') throw new ConditionFailed('not QUEUED');
    v.status = 'OCR_RUNNING';
    v.attempts += 1;
    v.startedAt = w.startedAt;
    v.updatedAt = w.startedAt;
    v.processing = {
      region: w.region,
      runtime: w.runtime,
      ocrProvider: w.ocrProvider,
      lambdaRequestId: w.lambdaRequestId,
      attempts: [{ lambdaRequestId: w.lambdaRequestId, startedAt: w.startedAt }],
    };
  }

  async transition(id: string, from: ProcessingStatus, to: ProcessingStatus, patch: Partial<VerificationRecord> = {}) {
    const v = this.items.get(id);
    if (!v || v.status !== from) throw new ConditionFailed(`expected ${from}`);
    Object.assign(v, structuredClone(patch), { status: to });
  }

  async complete(id: string, result: VerificationResult, patch: Partial<VerificationRecord> = {}) {
    const v = this.items.get(id);
    if (!v || v.status === 'COMPLETE' || v.status === 'FAILED') throw new ConditionFailed('already terminal');
    Object.assign(v, structuredClone(patch), { status: 'COMPLETE', result: structuredClone(result) });
  }

  async putReview(id: string, review: Review) {
    const v = this.items.get(id);
    if (!v || v.status !== 'COMPLETE') throw new ConditionFailed('not COMPLETE');
    v.review = structuredClone(review);
    v.updatedAt = review.updatedAt;
  }

  async delete(id: string) {
    this.items.delete(id);
  }
}

export class MemoryUploadRepository implements UploadRepository {
  readonly items = new Map<string, UploadRecord>();
  async put(u: UploadRecord) {
    if (this.items.has(u.uploadId)) throw new ConditionFailed('upload exists');
    this.items.set(u.uploadId, structuredClone(u));
  }
  async get(id: string, now: Date) {
    const u = this.items.get(id);
    return u && u.expiresAt * 1000 > now.getTime() ? structuredClone(u) : null;
  }
  async delete(id: string) {
    this.items.delete(id);
  }
  async markUsed(id: string, verificationId: string) {
    const u = this.items.get(id);
    if (!u || u.usedBy) throw new ConditionFailed('upload missing or already used');
    u.usedBy = verificationId;
  }
}

/** In-memory object store. `failNext` lets tests simulate a storage outage for the next N calls. */
export class MemoryBlobStore implements BlobStore {
  readonly objects = new Map<string, Uint8Array>();
  failNext = 0;
  private check() {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new StorageErrorImpl('simulated storage outage');
    }
  }
  async put(key: string, bytes: Uint8Array) {
    this.check();
    this.objects.set(key, new Uint8Array(bytes));
  }
  async get(key: string) {
    this.check();
    const b = this.objects.get(key);
    return b ? new Uint8Array(b) : null;
  }
  async deletePrefix(prefix: string) {
    for (const k of [...this.objects.keys()]) if (k.startsWith(prefix)) this.objects.delete(k);
  }
}

export class MemoryOpsRepository implements OpsRepository {
  readonly counters = new Map<string, number>();
  readonly audits: unknown[] = [];
  private readonly metas = new Map<string, IndexMeta & { publishedBy: string }>();

  async incrementIpHour(ipHash: string, hourKey: string) {
    return this.bump(`RL#${ipHash}#${hourKey}`);
  }
  async incrementDaily(dateKey: string) {
    return this.bump(`CAP#${dateKey}`);
  }
  async getDaily(dateKey: string) {
    return this.counters.get(`CAP#${dateKey}`) ?? 0;
  }
  private bump(k: string) {
    const n = (this.counters.get(k) ?? 0) + 1;
    this.counters.set(k, n);
    return n;
  }
  async audit(record: Parameters<OpsRepository['audit']>[0]) {
    this.audits.push(structuredClone(record));
  }
  async getIndexMeta(code: string) {
    const m = this.metas.get(code);
    if (!m) return null;
    const { publishedBy: _p, ...meta } = m;
    return meta;
  }
  async putIndexMeta(code: string, meta: IndexMeta & { publishedBy: string }) {
    this.metas.set(code, structuredClone(meta));
  }
}

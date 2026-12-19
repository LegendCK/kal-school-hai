/**
 * The public API (M4) as one transport-neutral function: `handle(request) -> HttpResponse`. The local dev server adapts
 * node:http to it; API Gateway/Lambda adapters come with deployment. Endpoint numbers follow API_SPECIFICATION:
 * 1 health, 2 ready, 3 index-status, 4 uploads, 5 create verification, 6 status, 7 get, 8 delete, 9 OCR, 10 evidence,
 * 11 list orders, 12 get order, 13 history, 14 superseding, 15 source file; plus assisted review (corrections, review)
 * and, locally only, the upload target that stands in for S3.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { DEFAULT_ENGINE_CONFIG, ENGINE_VERSION, findGoverningClauses } from '@ksh/engine';
import {
  CorrectionRequest,
  CreateVerificationRequest,
  DISTRICT_CODES,
  DateOnly,
  OfficialOrder,
  UploadRequest,
  UserSchoolCategory,
  istDate,
  type DocumentLimits,
  type ERROR_CODES,
  type Query,
  type UploadRecord,
  type VerificationRecord,
} from '@ksh/shared';
import type { Config } from './config.js';
import { ConditionFailed, type BlobStore, type Clock, type JobQueue, type OpsRepository, type OrderRepository, type UploadRepository, type VerificationRepository } from './adapters/ports.js';
import { errorResponse, json, type HttpResponse } from './handlers/http.js';
import { health } from './handlers/health.js';
import { addCorrection, assistedResult, provenanceView } from './pipeline/review.js';
import { loadIndex, ocrKeyFor, type PipelineDeps, type StoredDocument } from './pipeline/worker.js';

type ErrorCode = (typeof ERROR_CODES)[number];

export interface AppRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Uint8Array | null;
  /** Client address; only its keyed hash is ever stored (rate limits). */
  ip: string;
  requestId: string;
}

export interface AppDeps {
  config: Config;
  verifications: VerificationRepository;
  uploads: UploadRepository;
  orders: OrderRepository;
  ops: OpsRepository;
  blobs: BlobStore;
  queue: JobQueue;
  clock: Clock;
  limits: DocumentLimits;
  runtime: string;
  /** Secret for hashing client addresses (SSM parameter when deployed; random per process locally). */
  ipHashSecret: string;
  /** Requests per client per hour for uploads and verifications (API 2.3). */
  ratePerHour: number;
  /** Base URL of the local upload target; null when deployed (S3 presigned POST instead). */
  localUploadBase: string | null;
  pipeline: Pick<PipelineDeps, 'orders' | 'ops' | 'config'>;
}

const TICKET_SECONDS = 10 * 60;
const STUCK_MS = 5 * 60 * 1000;
const UPLOAD_SECONDS = 2 * 24 * 60 * 60; // DATABASE_SCHEMA 5.1 (the files themselves expire after 1 day)
const VERIFICATION_SECONDS = 7 * 24 * 60 * 60;
const STAGE_INDEX: Record<string, number> = { QUEUED: 0, OCR_RUNNING: 1, EXTRACTING: 2, VERIFYING: 3, COMPLETE: 4 };
const NOTICE = 'Results compare your notice with saved copies of official orders. Saved copies can be out of date; check the index status before relying on a result.';

const newId = (prefix: 'upl' | 'ver') => `${prefix}_${randomBytes(16).toString('base64url')}`;
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const sec = (d: Date) => Math.floor(d.getTime() / 1000);

/** Real file type from the first bytes; the declared type must agree (API 4.1). */
export function sniff(b: Uint8Array): 'application/pdf' | 'image/png' | 'image/jpeg' | null {
  if (b.length >= 5 && String.fromCharCode(...b.subarray(0, 5)) === '%PDF-') return 'application/pdf';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: { path: string; issue: string }[],
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

function parseJson<T>(req: AppRequest, schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }): T {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(req.body ?? new Uint8Array()));
  } catch {
    throw new HttpError(400, 'VALIDATION_ERROR', 'The request body is not valid JSON');
  }
  const r = schema.safeParse(raw);
  if (!r.success) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'The request failed validation', r.error.issues.map((i) => ({ path: i.path.map(String).join('.'), issue: i.message })));
  }
  return r.data;
}

export function createApp(deps: AppDeps) {
  const now = () => deps.clock.now();

  async function rateLimit(req: AppRequest) {
    const d = now();
    const hourKey = d.toISOString().slice(0, 13);
    const n = await deps.ops.incrementIpHour(createHmac('sha256', deps.ipHashSecret).update(req.ip).digest('hex'), hourKey);
    if (n > deps.ratePerHour) {
      const retry = 3600 - (sec(d) % 3600);
      throw new HttpError(429, 'RATE_LIMITED', 'Too many requests; please try again later', undefined, { 'retry-after': String(retry) });
    }
  }

  async function capacity() {
    if ((await deps.ops.incrementDaily(istDate(now()))) > deps.config.DAILY_VERIFICATION_CAP) {
      throw new HttpError(503, 'DAILY_CAPACITY_REACHED', 'Daily capacity reached; please try again tomorrow');
    }
  }

  async function verification(id: string): Promise<VerificationRecord> {
    const v = /^ver_[A-Za-z0-9_-]{22}$/.test(id) ? await deps.verifications.get(id, now()) : null;
    if (!v) throw new HttpError(404, 'NOT_FOUND', 'Not found');
    // Stuck jobs (BACKEND 9): unfinished 5 minutes after creation => FAILED (TIMEOUT), retryable. Conditional on the
    // state just read, so a worker that finishes meanwhile wins and a late worker cannot overwrite the failure.
    if (v.status !== 'COMPLETE' && v.status !== 'FAILED' && now().getTime() - Date.parse(v.createdAt) > STUCK_MS) {
      const at = now().toISOString();
      const failure = { code: 'TIMEOUT' as const, message: 'Processing took too long; please try again', retryable: true };
      await deps.verifications.transition(id, v.status, 'FAILED', { failure, completedAt: at, updatedAt: at }).catch((e) => {
        if (!(e instanceof ConditionFailed)) throw e;
      });
      return verification(id);
    }
    return v;
  }

  // ---- 4: upload ticket (contract C5: the original and its page renders) ----
  async function requestUpload(req: AppRequest): Promise<HttpResponse> {
    const body = parseJson(req, UploadRequest);
    const { original, renders } = body;
    if (original.sizeBytes > deps.limits.maxUploadBytes) throw new HttpError(413, 'FILE_TOO_LARGE', 'The file is larger than 8 MB');
    if (original.contentType !== 'application/pdf' && renders.length) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Only a PDF has page renders', [{ path: 'renders', issue: 'must be empty for an image' }]);
    }
    const pages = renders.map((r) => r.page);
    if (new Set(pages).size !== pages.length) throw new HttpError(400, 'VALIDATION_ERROR', 'Each page may be rendered once', [{ path: 'renders', issue: 'duplicate page' }]);
    if (renders.some((r) => r.sizeBytes > deps.limits.maxRenderBytes) || renders.reduce((s, r) => s + r.sizeBytes, 0) > deps.limits.maxRenderBytesTotal) {
      throw new HttpError(413, 'FILE_TOO_LARGE', 'The page images are too large');
    }
    if (renders.length > deps.limits.maxOcrPages) throw new HttpError(400, 'VALIDATION_ERROR', 'Too many page images', [{ path: 'renders', issue: `at most ${deps.limits.maxOcrPages}` }]);
    await rateLimit(req);
    await capacity();
    const d = now();
    const record: UploadRecord = { uploadId: newId('upl'), original, renders, createdAt: d.toISOString(), ticketExpiresAt: sec(d) + TICKET_SECONDS, expiresAt: sec(d) + UPLOAD_SECONDS };
    await deps.uploads.put(record);
    if (!deps.localUploadBase) throw new HttpError(500, 'INTERNAL', 'Uploads are not configured');
    const target = (name: string) => `${deps.localUploadBase}/${record.uploadId}/${name}`;
    return json(
      201,
      {
        uploadId: record.uploadId,
        url: target('original'),
        fields: {},
        method: 'PUT',
        expiresAt: new Date(record.ticketExpiresAt * 1000).toISOString(),
        maxBytes: original.sizeBytes,
        renders: renders.map((r) => ({ page: r.page, url: target(`p${r.page}.png`), fields: {}, method: 'PUT', maxBytes: r.sizeBytes })),
      },
      req.requestId,
    );
  }

  // ---- local stand-in for the S3 presigned POST: exact declared size, before the ticket expires ----
  async function localUpload(req: AppRequest, uploadId: string, name: string): Promise<HttpResponse> {
    const u = await deps.uploads.get(uploadId, now());
    if (!u || u.ticketExpiresAt < sec(now())) throw new HttpError(404, 'NOT_FOUND', 'Not found');
    const page = /^p(\d{1,2})\.png$/.exec(name);
    const decl = name === 'original' ? u.original : page ? u.renders.find((r) => r.page === Number(page[1])) : undefined;
    if (!decl) throw new HttpError(404, 'NOT_FOUND', 'Not found');
    const bytes = req.body ?? new Uint8Array();
    if (bytes.byteLength > decl.sizeBytes) throw new HttpError(413, 'FILE_TOO_LARGE', 'The file is larger than declared');
    await deps.blobs.put(`uploads/${uploadId}/${name}`, bytes);
    return { status: 204, headers: { 'x-request-id': req.requestId }, body: null };
  }

  // ---- 5: create a verification ----
  async function createVerification(req: AppRequest): Promise<HttpResponse> {
    const body = parseJson(req, CreateVerificationRequest);
    await rateLimit(req);
    const u = await deps.uploads.get(body.uploadId, now());
    if (!u) throw new HttpError(404, 'NOT_FOUND', 'The upload was not found or has expired');
    const original = await deps.blobs.get(`uploads/${u.uploadId}/original`);
    if (!original) throw new HttpError(404, 'NOT_FOUND', 'The file has not been uploaded');
    // Preconditions (API 4.1): exact size, same hash, and bytes that really are the declared type.
    if (original.byteLength !== u.original.sizeBytes || sha256(original) !== u.original.sha256 || sniff(original) !== u.original.contentType) {
      throw new HttpError(415, 'UNSUPPORTED_FILE', 'The uploaded file does not match what was declared');
    }
    const renderKeys: StoredDocument['renderKeys'] = [];
    for (const r of u.renders) {
      const key = `uploads/${u.uploadId}/p${r.page}.png`;
      const b = await deps.blobs.get(key);
      if (!b) throw new HttpError(400, 'VALIDATION_ERROR', `Page image ${r.page} has not been uploaded`, [{ path: `renders.${r.page}`, issue: 'missing' }]);
      if (b.byteLength !== r.sizeBytes || sha256(b) !== r.sha256 || sniff(b) !== 'image/png') throw new HttpError(415, 'UNSUPPORTED_FILE', `Page image ${r.page} does not match what was declared`);
      renderKeys.push({ page: r.page, key });
    }
    const d = now();
    const document: StoredDocument = {
      sha256: u.original.sha256,
      mimeType: u.original.contentType,
      sizeBytes: u.original.sizeBytes,
      pages: u.original.contentType === 'application/pdf' ? (u.original.pageCount ?? null) : 1,
      s3Key: `uploads/${u.uploadId}/original`,
      renderKeys,
      ocrKey: null,
      ocrProvider: null,
      ocrMeanConfidence: null,
      ocrCacheHit: false,
    };
    const record: VerificationRecord = {
      verificationId: newId('ver'),
      uploadId: u.uploadId,
      status: 'QUEUED',
      attempts: 0,
      failure: null,
      query: body.query,
      uiLanguage: body.uiLanguage,
      document: document as unknown as Record<string, unknown>,
      extraction: null,
      result: null,
      processing: null,
      engineVersion: ENGINE_VERSION,
      schemaVersion: '1',
      createdAt: d.toISOString(),
      updatedAt: d.toISOString(),
      startedAt: null,
      completedAt: null,
      expiresAt: sec(d) + VERIFICATION_SECONDS,
    };
    const created = await deps.verifications.create(record, body.clientRequestId);
    if (created.created) {
      await capacity().catch(async (e) => {
        await deps.verifications.delete(created.verificationId);
        throw e;
      });
      deps.queue.enqueue(created.verificationId);
    }
    const v = await verification(created.verificationId);
    return json(created.created ? 202 : 200, { verificationId: v.verificationId, status: v.status, statusUrl: `/v1/verifications/${v.verificationId}/status` }, req.requestId);
  }

  // ---- 7: the verification resource (API view of the record) ----
  function view(v: VerificationRecord) {
    const doc = v.document as unknown as StoredDocument;
    return {
      verificationId: v.verificationId,
      status: v.status,
      failure: v.failure,
      query: v.query,
      document: { mimeType: doc.mimeType, sizeBytes: doc.sizeBytes, pages: doc.pages, sha256: doc.sha256, ocrProvider: doc.ocrProvider, ocrMeanConfidence: doc.ocrMeanConfidence },
      extraction: v.extraction ? { method: v.extraction.method, fields: v.extraction.fields, dropped: v.extraction.dropped } : null,
      result: v.result,
      review: v.review ?? null,
      engineVersion: v.result?.engineVersion ?? v.engineVersion,
      processing: v.processing ? { region: v.processing.region, runtime: v.processing.runtime, ocrProvider: v.processing.ocrProvider, lambdaRequestId: v.processing.lambdaRequestId, ocrCacheHit: doc.ocrCacheHit, durationMs: v.processing.durationMs } : null,
      createdAt: v.createdAt,
      completedAt: v.completedAt,
      expiresAt: new Date(v.expiresAt * 1000).toISOString(),
    };
  }

  // ---- assisted review ----
  async function addReviewCorrection(req: AppRequest, id: string): Promise<HttpResponse> {
    const body = parseJson(req, CorrectionRequest);
    await rateLimit(req);
    const v = await verification(id);
    if (v.status !== 'COMPLETE' || !v.extraction || !v.result) throw new HttpError(409, 'NOT_READY', 'Corrections are possible once the document has been read and checked');
    const d = now();
    const review = addCorrection(v, body, d);
    review.assistedResult = await assistedResult(v, review, deps.pipeline, d);
    try {
      await deps.verifications.putReview(id, review);
    } catch (e) {
      if (e instanceof ConditionFailed) throw new HttpError(404, 'NOT_FOUND', 'Not found');
      throw e;
    }
    return json(201, await reviewView({ ...v, review }), req.requestId);
  }

  async function reviewView(v: VerificationRecord) {
    return {
      verificationId: v.verificationId,
      fields: await provenanceView(v, deps),
      corrections: v.review?.corrections ?? [],
      result: v.result,
      assistedResult: v.review?.assistedResult ?? null,
    };
  }

  // ---- orders (11-15) ----
  async function indexStatus(district: string) {
    const { orders, meta } = await loadIndex(deps, district);
    const age = now().getTime() - Date.parse(meta.indexedAt);
    return {
      districtCode: district,
      indexedAt: orders.length ? meta.indexedAt : null,
      orderCount: meta.orderCount,
      verdictEligibleCount: meta.verdictEligibleCount,
      isStale: meta.orderCount === 0 || !(age <= DEFAULT_ENGINE_CONFIG.staleAfterHours * 3_600_000),
      notice: NOTICE,
    };
  }

  const publicOrder = (o: OfficialOrder, s: { verdictEligible: boolean; revision: number; updatedAt: string }) => {
    const { curation: _c, sources, ...rest } = o;
    return {
      ...rest,
      verdictEligible: s.verdictEligible,
      revision: s.revision,
      updatedAt: s.updatedAt,
      reviewed: true,
      sources: sources.map(({ fileKey, retrievedBy: _r, observationNotes: _n, ...src }) => ({ ...src, hasSavedCopy: fileKey !== null })),
    };
  };

  async function listOrders(req: AppRequest, district: string): Promise<HttpResponse> {
    const date = req.query.get('date');
    const cls = req.query.get('classLevel');
    const cat = req.query.get('schoolCategory');
    const given = [date, cls, cat].filter((x) => x !== null).length;
    let query: Query | null = null;
    if (given) {
      const q = { districtCode: district, targetDate: date, classLevel: cls === null ? null : Number(cls), schoolCategory: cat };
      const ok = given === 3 && DateOnly.safeParse(date).success && Number.isInteger(q.classLevel) && q.classLevel! >= 0 && q.classLevel! <= 12 && UserSchoolCategory.safeParse(cat).success;
      if (!ok) throw new HttpError(400, 'VALIDATION_ERROR', 'date, classLevel and schoolCategory must be given together and be valid');
      query = q as Query;
    }
    const stored = await deps.orders.listByDistrict(district);
    const eligible = stored.filter((s) => s.verdictEligible);
    const body: Record<string, unknown> = {
      districtCode: district,
      indexStatus: await indexStatus(district),
      query,
      orders: eligible.map((s) => publicOrder(s.order, s)),
      knownLeads: stored.filter((s) => !s.verdictEligible).map((s) => publicOrder(s.order, s)),
    };
    if (query) {
      const g = findGoverningClauses({ orders: stored.map((s) => s.order) }, query, { stage: deps.config.STAGE });
      body.governing = g.governing;
      body.governingWarnings = g.warnings;
    }
    return json(200, body, req.requestId);
  }

  async function order(id: string) {
    const s = await deps.orders.get(id);
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Not found');
    return s;
  }

  // ---- router ----
  type Handler = (req: AppRequest, p: string[]) => Promise<HttpResponse>;
  const routes: [string, RegExp, Handler][] = [
    ['GET', /^\/v1\/health$/, async (req) => health(deps.config, deps.runtime, req.requestId)],
    [
      'GET',
      /^\/v1\/ready$/,
      async (req) => {
        const probe = async (f: () => Promise<unknown>) => f().then(() => true, () => false);
        const checks = {
          orders: await probe(() => deps.orders.listByDistrict('UP-LKO')),
          verifications: await probe(() => deps.verifications.get('ver_readinessprobe0000000', now())),
          dataBucket: await probe(() => deps.blobs.get('ready/probe')),
          index: (await deps.orders.listByDistrict('UP-LKO').catch(() => [])).length > 0,
        };
        const ready = Object.values(checks).every(Boolean);
        const deployment = (health(deps.config, deps.runtime, req.requestId).body as { deployment: unknown }).deployment;
        return json(ready ? 200 : 503, { status: ready ? 'ready' : 'degraded', checks, deployment }, req.requestId);
      },
    ],
    ['GET', /^\/v1\/districts\/([^/]+)\/index-status$/, async (req, [d]) => json(200, await indexStatus(d!), req.requestId)],
    ['POST', /^\/v1\/uploads$/, requestUpload],
    ['PUT', /^\/local-uploads\/(upl_[A-Za-z0-9_-]{22})\/([a-z0-9.]+)$/, (req, [u, n]) => (deps.localUploadBase ? localUpload(req, u!, n!) : Promise.reject(new HttpError(404, 'NOT_FOUND', 'Not found')))],
    ['POST', /^\/v1\/verifications$/, createVerification],
    [
      'GET',
      /^\/v1\/verifications\/([^/]+)\/status$/,
      async (req, [id]) => {
        const v = await verification(id!);
        return json(200, { verificationId: v.verificationId, status: v.status, ...(v.status in STAGE_INDEX ? { stageIndex: STAGE_INDEX[v.status] } : {}), failure: v.failure, updatedAt: v.updatedAt }, req.requestId);
      },
    ],
    ['GET', /^\/v1\/verifications\/([^/]+)$/, async (req, [id]) => json(200, view(await verification(id!)), req.requestId)],
    [
      'DELETE',
      /^\/v1\/verifications\/([^/]+)$/,
      async (req, [id]) => {
        // Idempotent: the unguessable id is the capability; the file, its page images and its OCR go with it.
        const v = /^ver_[A-Za-z0-9_-]{22}$/.test(id!) ? await deps.verifications.get(id!, now()) : null;
        if (v) {
          await deps.blobs.deletePrefix(`uploads/${v.uploadId}/`);
          const doc = v.document as unknown as StoredDocument;
          if (doc.ocrKey) await deps.blobs.deletePrefix(doc.ocrKey);
          await deps.uploads.delete(v.uploadId);
          await deps.verifications.delete(v.verificationId);
        }
        return { status: 204, headers: { 'x-request-id': req.requestId }, body: null };
      },
    ],
    [
      'GET',
      /^\/v1\/verifications\/([^/]+)\/ocr$/,
      async (req, [id]) => {
        const doc = (await verification(id!)).document as unknown as StoredDocument;
        const bytes = doc.ocrKey ? await deps.blobs.get(doc.ocrKey) : null;
        if (!bytes) throw new HttpError(409, 'NOT_READY', 'The document has not been read yet');
        return json(200, JSON.parse(new TextDecoder().decode(bytes)), req.requestId);
      },
    ],
    [
      'GET',
      /^\/v1\/verifications\/([^/]+)\/evidence$/,
      async (req, [id]) => {
        const v = await verification(id!);
        if (!v.result) throw new HttpError(409, 'NOT_READY', 'The result is not ready yet');
        const officialSources = v.result.evidence
          .filter((e) => e.kind === 'OFFICIAL_SOURCE')
          .map((e) => ({ orderId: e.ref.orderId, sourceId: e.ref.sourceId, pageUrl: e.ref.pageUrl, fileUrl: e.ref.url === e.ref.pageUrl ? null : e.ref.url, retrievedAt: e.ref.retrievedAt, sha256: e.ref.sha256 }));
        return json(200, { verificationId: v.verificationId, evidence: v.result.evidence, trace: v.result.trace, officialSources }, req.requestId);
      },
    ],
    ['POST', /^\/v1\/verifications\/([^/]+)\/corrections$/, (req, [id]) => addReviewCorrection(req, id!)],
    [
      'GET',
      /^\/v1\/verifications\/([^/]+)\/review$/,
      async (req, [id]) => {
        const v = await verification(id!);
        if (v.status !== 'COMPLETE') throw new HttpError(409, 'NOT_READY', 'The result is not ready yet');
        return json(200, await reviewView(v), req.requestId);
      },
    ],
    ['GET', /^\/v1\/districts\/([^/]+)\/orders$/, (req, [d]) => listOrders(req, d!)],
    [
      'GET',
      /^\/v1\/orders\/([^/]+)$/,
      async (req, [id]) => {
        const s = await order(id!);
        return json(200, publicOrder(s.order, s), req.requestId);
      },
    ],
    [
      'GET',
      /^\/v1\/orders\/([^/]+)\/history$/,
      async (req, [id]) => {
        const revs = await deps.orders.history((await order(id!)).order.orderId);
        return json(200, { orderId: id, revisions: revs.reverse().map((r) => ({ revision: r.revision, updatedAt: r.updatedAt, contentHash: r.contentHash })) }, req.requestId);
      },
    ],
    [
      'GET',
      /^\/v1\/orders\/([^/]+)\/superseding$/,
      async (req, [id]) => {
        const target = await order(id!);
        const all = await deps.orders.listByDistrict(target.order.districtCode);
        const successors = all.flatMap((s) =>
          s.order.relations
            .filter((r) => r.targetOrderId === id && s.verdictEligible)
            .map((r) => ({ orderId: s.order.orderId, relationType: r.type, basis: r.basis, scope: r.scope ?? null, issueDate: s.order.issueDate })),
        );
        return json(200, { orderId: id, successors }, req.requestId);
      },
    ],
    [
      'GET',
      /^\/v1\/orders\/([^/]+)\/sources\/(s\d{1,2})\/file$/,
      async (_req, [id, sid]) => {
        const src = (await order(id!)).order.sources.find((s) => s.sourceId === sid);
        // No saved copy is held for any order yet (sha256/fileKey null); presigned S3 links come with deployment.
        if (!src || !src.fileKey) throw new HttpError(404, 'NOT_FOUND', 'No saved copy of this file');
        throw new HttpError(404, 'NOT_FOUND', 'Saved copies are served only when deployed');
      },
    ],
  ];

  async function handle(req: AppRequest): Promise<HttpResponse> {
    try {
      const district = /^\/v1\/districts\/([^/]+)\//.exec(req.path)?.[1];
      if (district !== undefined && !(DISTRICT_CODES as readonly string[]).includes(district)) throw new HttpError(404, 'NOT_FOUND', 'Not found');
      for (const [method, re, h] of routes) {
        const m = re.exec(req.path);
        if (m && method === req.method) return await h(req, m.slice(1).map(decodeURIComponent));
      }
      throw new HttpError(404, 'NOT_FOUND', 'Not found');
    } catch (e) {
      if (e instanceof HttpError) {
        const r = errorResponse(e.status, e.code, e.message, req.requestId);
        if (e.details) (r.body as { error: Record<string, unknown> }).error.details = e.details;
        Object.assign(r.headers, e.headers);
        return r;
      }
      return errorResponse(500, 'INTERNAL', 'Something went wrong', req.requestId);
    }
  }

  return { handle };
}

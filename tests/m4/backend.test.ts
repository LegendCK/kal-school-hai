// M4 local backend: upload -> job -> M3 reading -> rules extraction -> grounding -> M1 engine -> persisted result,
// through the transport-neutral API (services/api/src/app.ts) on in-memory adapters. The page reader is scripted here
// so every path is fast and deterministic; the real Tesseract run is in tesseract-e2e.test.ts.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { OfficialOrder } from '@ksh/shared';
import { createLocalApp, loadConfig, type PageImageReader } from '@ksh/api';
import { A, A_ID, B, B_ID, corpusOrders } from '../helpers.js';
import { makePdf } from '../m3/helpers.js';
import { NOW, ORDER_LINES, PERMIT, PNG, ordersRepo, scriptedReader, setup, sha } from './helpers.js';

describe('complete upload-to-result processing', () => {
  it('an image notice that states the saved order: QUEUED -> COMPLETE with MATCH, evidence, trace and OCR kept', async () => {
    const t = await setup();
    const c = await t.submit();
    expect(c.status).toBe(202);
    expect(c.body).toMatchObject({ status: 'QUEUED', statusUrl: `/v1/verifications/${c.body.verificationId}/status` });
    const id = c.body.verificationId as string;
    expect((await t.call('GET', `/v1/verifications/${id}/status`)).body).toMatchObject({ status: 'QUEUED', stageIndex: 0 });
    expect((await t.call('GET', `/v1/verifications/${id}/ocr`)).status).toBe(409);
    expect((await t.call('GET', `/v1/verifications/${id}/evidence`)).status).toBe(409);

    await t.queue.idle();
    const status = (await t.call('GET', `/v1/verifications/${id}/status`)).body;
    expect(status).toMatchObject({ status: 'COMPLETE', stageIndex: 4, failure: null });

    const v = (await t.call('GET', `/v1/verifications/${id}`)).body;
    expect(v.result.verdict).toBe('MATCH');
    expect(v.result.matchedOrderId).toBe(A_ID);
    expect(v.extraction.method).toBe('RULES_ONLY');
    expect(v.extraction.fields.issueDate).toMatchObject({ status: 'FOUND', value: '2026-12-17', parsedBy: 'RULES' });
    expect(v.document).toMatchObject({ mimeType: 'image/png', pages: 1, ocrProvider: 'tesseract', ocrMeanConfidence: 90 });
    expect(v.processing).toMatchObject({ region: 'local', ocrProvider: 'tesseract', ocrCacheHit: false });
    expect(v.review).toBeNull();

    const ocr = (await t.call('GET', `/v1/verifications/${id}/ocr`)).body;
    expect(ocr.pages[0].lines[0].text).toBe('कार्यालय जिलाधिकारी, लखनऊ');
    expect(ocr.providerVersion).toBe('scripted test reader');
    const ev = (await t.call('GET', `/v1/verifications/${id}/evidence`)).body;
    expect(ev.evidence.some((e: { kind: string }) => e.kind === 'UPLOAD_FIELD')).toBe(true);
    expect(ev.officialSources.length).toBeGreaterThan(0);
    expect(ev.trace.length).toBeGreaterThan(0);
  });

  it('a text-layer PDF is read without OCR and gives the same verdict path', async () => {
    const t = await setup();
    const pdf = makePdf([['Office of the District Magistrate, Lucknow', 'Letter No. 406/OSD/2026', 'Dated: 17.12.2026', 'ORDER', 'In district Lucknow all schools of all boards from pre-primary to Class 12 shall begin classes only after 9:30 AM.', 'District Magistrate, Lucknow']]);
    const v = await t.verifyNow({ file: pdf, contentType: 'application/pdf' });
    expect(v.status).toBe('COMPLETE');
    expect(t.scripted.state.calls).toBe(0);
    expect(v.document.ocrProvider).toBe('pdf-text');
    expect([v.result.verdict, v.result.reasonCodes]).toEqual(['MATCH', ['MATCH_EXACT']]);
  });

  it('the same clientRequestId returns the existing verification (200) and starts no second job', async () => {
    const t = await setup();
    const clientRequestId = randomUUID();
    const first = await t.submit({ clientRequestId });
    const second = await t.submit({ clientRequestId });
    expect([first.status, second.status]).toEqual([202, 200]);
    expect(second.body.verificationId).toBe(first.body.verificationId);
    await t.queue.idle();
    expect(t.scripted.state.calls).toBe(1);
  });

  it('a redelivered job for a verification already processed is ignored', async () => {
    const t = await setup();
    const v = await t.verifyNow();
    t.queue.enqueue(v.verificationId);
    await t.queue.idle();
    expect(t.scripted.state.calls).toBe(1);
    expect((await t.call('GET', `/v1/verifications/${v.verificationId}`)).body.result.verdict).toBe('MATCH');
  });

  it('DELETE removes the record, the file and its OCR, and is idempotent', async () => {
    const t = await setup();
    const v = await t.verifyNow();
    const uploadId = (await t.verifications.get(v.verificationId, NOW))!.uploadId;
    expect(await t.blobs.get(`uploads/${uploadId}/original`)).not.toBeNull();
    expect(await t.blobs.get(`ocr/${sha(PNG)}.json`)).not.toBeNull();
    expect((await t.call('DELETE', `/v1/verifications/${v.verificationId}`)).status).toBe(204);
    expect(await t.blobs.get(`uploads/${uploadId}/original`)).toBeNull();
    expect(await t.blobs.get(`ocr/${sha(PNG)}.json`)).toBeNull();
    expect(await t.uploads.get(uploadId, NOW)).toBeNull();
    expect((await t.call('GET', `/v1/verifications/${v.verificationId}`)).status).toBe(404);
    expect((await t.call('DELETE', `/v1/verifications/${v.verificationId}`)).status).toBe(204);
  });
});

describe('upload validation', () => {
  it('rejects a file whose bytes are not the declared type, size or hash (415)', async () => {
    const t = await setup();
    const tk = await t.call('POST', '/v1/uploads', { original: { contentType: 'application/pdf', sizeBytes: PNG.byteLength, sha256: sha(PNG) } });
    await t.call('PUT', new URL(tk.body.url).pathname, PNG);
    const c = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query: { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' } });
    expect(c.status).toBe(415);
    expect(c.body.error.code).toBe('UNSUPPORTED_FILE');

    const tk2 = await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: '0'.repeat(64) } });
    await t.call('PUT', new URL(tk2.body.url).pathname, PNG);
    expect((await t.call('POST', '/v1/verifications', { uploadId: tk2.body.uploadId, clientRequestId: randomUUID(), query: { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' } })).status).toBe(415);
  });

  it('too large: declared (413 at the ticket) and sent (413 at the upload)', async () => {
    const t = await setup();
    expect((await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: 9 * 1024 * 1024, sha256: sha(PNG) } })).status).toBe(413);
    const tk = await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: 10, sha256: sha(PNG) } });
    expect((await t.call('PUT', new URL(tk.body.url).pathname, PNG)).status).toBe(413);
  });

  it('missing upload or file, unknown verification, bad JSON and unknown district', async () => {
    const t = await setup();
    const query = { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' };
    expect((await t.call('POST', '/v1/verifications', { uploadId: `upl_${'a'.repeat(22)}`, clientRequestId: randomUUID(), query })).status).toBe(404);
    const tk = await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) } });
    const notSent = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query });
    expect([notSent.status, notSent.body.error.message]).toEqual([404, 'The file has not been uploaded']);
    expect((await t.call('GET', `/v1/verifications/ver_${'a'.repeat(22)}`)).status).toBe(404);
    expect((await t.call('GET', '/v1/verifications/../../etc')).status).toBe(404);
    const bad = await t.call('POST', '/v1/uploads', '{not json');
    expect([bad.status, bad.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    const invalid = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: 'x', query });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.details.some((d: { path: string }) => d.path === 'clientRequestId')).toBe(true);
    expect((await t.call('GET', '/v1/districts/UP-XXX/index-status')).status).toBe(404);
  });

  it('page renders: only for a PDF, each page once, each one uploaded and really a PNG', async () => {
    const t = await setup();
    const decl = (page: number) => ({ page, sizeBytes: PNG.byteLength, sha256: sha(PNG) });
    expect((await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) }, renders: [decl(1)] })).status).toBe(400);
    const pdf = makePdf([[]]);
    expect((await t.call('POST', '/v1/uploads', { original: { contentType: 'application/pdf', sizeBytes: pdf.byteLength, sha256: sha(pdf) }, renders: [decl(1), decl(1)] })).status).toBe(400);
    const tk = await t.call('POST', '/v1/uploads', { original: { contentType: 'application/pdf', sizeBytes: pdf.byteLength, sha256: sha(pdf), pageCount: 1 }, renders: [decl(1)] });
    expect(tk.status).toBe(201);
    expect(tk.body.renders).toHaveLength(1);
    await t.call('PUT', new URL(tk.body.url).pathname, pdf);
    const query = { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' };
    const missing = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query });
    expect(missing.status).toBe(400);
    await t.call('PUT', new URL(tk.body.renders[0].url).pathname, PNG);
    const ok = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query });
    expect(ok.status).toBe(202);
    await t.queue.idle();
    // The scanned page went through the reader via its render.
    expect(t.scripted.state.calls).toBe(1);
    expect((await t.call('GET', `/v1/verifications/${ok.body.verificationId}`)).body.result.verdict).toBe('MATCH');
  });

  it('an upload starts one verification; a repeat with the same clientRequestId still gets the first (200)', async () => {
    const t = await setup();
    const tk = await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) } });
    await t.call('PUT', new URL(tk.body.url).pathname, PNG);
    const query = { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' };
    const clientRequestId = randomUUID();
    const first = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId, query });
    expect(first.status).toBe(202);
    const replay = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId, query });
    expect([replay.status, replay.body.verificationId]).toEqual([200, first.body.verificationId]);
    const reuse = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query });
    expect([reuse.status, reuse.body.error.code]).toEqual([404, 'NOT_FOUND']);
    await t.queue.idle();
    expect(t.scripted.state.calls).toBe(1);
  });
});

describe('failure, retry and unreadable documents', () => {
  it('a page that cannot be read: COMPLETE with REVIEW_UNREADABLE_DOCUMENT, never a partial verification', async () => {
    const r = scriptedReader();
    r.state.fail = true;
    const t = await setup({ reader: r.reader });
    const v = await t.verifyNow();
    expect(v.status).toBe('COMPLETE');
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    expect(v.result.reasonCodes).toEqual(['REVIEW_UNREADABLE_DOCUMENT']);
    expect(v.result.matchedOrderId).toBeNull();
    expect(v.result.trace.at(-1)).toMatchObject({ ruleId: 'COVERAGE', outcome: 'FAIL' });
    expect(v.extraction).toBeNull();
    expect((await t.call('GET', `/v1/verifications/${v.verificationId}/ocr`)).status).toBe(409);
  });

  it('text OCR reads as noise: the engine says the document is unreadable', async () => {
    const t = await setup({ reader: scriptedReader(['~~ ## ..', '|| //'], 30).reader });
    const v = await t.verifyNow();
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    expect(v.result.reasonCodes).toEqual(['REVIEW_UNREADABLE_DOCUMENT']);
  });

  it('bytes that are not a real image: FAILED UNSUPPORTED_FILE, not retried', async () => {
    const t = await setup();
    // A PNG signature followed by garbage passes the upload check (magic bytes) but not the header reader.
    const broken = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const v = await t.verifyNow({ file: broken });
    expect(v.status).toBe('FAILED');
    expect(v.failure).toMatchObject({ code: 'UNSUPPORTED_FILE', retryable: false });
    expect(v.result).toBeNull();
    expect((await t.call('GET', `/v1/verifications/${v.verificationId}/status`)).body.stageIndex).toBeUndefined();
  });

  it('a storage outage is retried and then succeeds', async () => {
    const t = await setup({ maxAttempts: 2 });
    const c = await t.submit();
    t.blobs.failNext = 1;
    await t.queue.idle();
    const v = (await t.call('GET', `/v1/verifications/${c.body.verificationId}`)).body;
    expect(v.status).toBe('COMPLETE');
    expect(v.result.verdict).toBe('MATCH');
    expect((await t.verifications.get(c.body.verificationId, NOW))!.attempts).toBe(2);
  });

  it('a lasting storage outage ends FAILED STORAGE_ERROR (retryable) after the attempts, with a safe message', async () => {
    const t = await setup({ maxAttempts: 2 });
    const c = await t.submit();
    t.blobs.failNext = 5;
    await t.queue.idle();
    const v = (await t.call('GET', `/v1/verifications/${c.body.verificationId}`)).body;
    expect(v.status).toBe('FAILED');
    expect(v.failure).toEqual({ code: 'STORAGE_ERROR', message: 'The uploaded file could not be read from storage', retryable: true });
  });

  it('an unexpected error ends FAILED INTERNAL with no internal detail', async () => {
    const reader: PageImageReader = {
      async readPage() {
        return { page: 1, widthPx: 1, heightPx: 1, lines: 'not lines' as never };
      },
    };
    const t = await setup({ reader, maxAttempts: 3 });
    const v = await t.verifyNow();
    expect(v.status).toBe('FAILED');
    expect(v.failure).toEqual({ code: 'INTERNAL', message: 'Processing failed', retryable: false });
    // Not transient, so not retried (BACKEND 9: only a storage outage is).
    expect((await t.verifications.get(v.verificationId, NOW))!.attempts).toBe(1);
  });

  it('a job unfinished 5 minutes after creation is FAILED (TIMEOUT), and a late worker cannot overwrite it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const inner = scriptedReader();
    const reader: PageImageReader = { readPage: async (p, img) => (await gate, inner.reader.readPage(p, img)) };
    let clock = NOW.getTime();
    const t = await setup({ reader, now: () => new Date(clock) });
    const c = await t.submit();
    const id = c.body.verificationId as string;
    await new Promise((r) => setTimeout(r, 20));
    expect((await t.call('GET', `/v1/verifications/${id}/status`)).body.status).toBe('OCR_RUNNING');
    clock += 4 * 60_000;
    expect((await t.call('GET', `/v1/verifications/${id}/status`)).body.status).toBe('OCR_RUNNING');
    clock += 2 * 60_000;
    const s = (await t.call('GET', `/v1/verifications/${id}/status`)).body;
    expect(s).toMatchObject({ status: 'FAILED', failure: { code: 'TIMEOUT', retryable: true } });
    release();
    await t.queue.idle();
    const v = (await t.call('GET', `/v1/verifications/${id}`)).body;
    expect([v.status, v.failure.code, v.result]).toEqual(['FAILED', 'TIMEOUT', null]);
  });
});

describe('exceptions', () => {
  it('an unresolved exception read from the upload: REVIEW_REQUIRED, and the exception is kept in the stored extraction', async () => {
    const t = await setup({ reader: scriptedReader([...ORDER_LINES(), PERMIT('19.12.2026 को कक्षा 1 से 8 तक')]).reader });
    const v = await t.verifyNow();
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    expect(v.result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
    expect(v.extraction.fields.exceptions).toHaveLength(1);
    expect(v.extraction.fields.exceptions[0].text).toContain('Green Valley Public School');
  });

  it('an exception that the order\'s own words place on another date leaves MATCH unchanged', async () => {
    const t = await setup({ reader: scriptedReader([...ORDER_LINES(), PERMIT('20.12.2026 को कक्षा 1 से 8 तक')]).reader });
    const v = await t.verifyNow();
    expect(v.result.verdict).toBe('MATCH');
    expect(v.extraction.fields.exceptions).toHaveLength(1);
  });

  const withCurated = (mapped: string[]): OfficialOrder => ({
    ...A(),
    clauses: A().clauses.map((c) => ({ ...c, exceptions: [{ exceptionId: 'e9', subject: 'TIMING', effect: 'NOT_COVERED_BY_THIS_CLAUSE', schoolLabel: null, mappedCategories: mapped as never, text: 'Curated exception text.' }] })),
  });

  it('an exception recorded on the official order that may cover the parent\'s school: REVIEW_REQUIRED (E-2)', async () => {
    const t = await setup({ orders: [withCurated(['GOVERNMENT']), B()] });
    const v = await t.verifyNow();
    expect(v.result.verdict).toBe('REVIEW_REQUIRED');
    expect(v.result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
    expect(v.result.matchedOrderId).toBe(A_ID);
  });

  it('a curated exception mapped to another school type: MATCH', async () => {
    const t = await setup({ orders: [withCurated(['PRIVATE_RECOGNISED']), B()] });
    expect((await t.verifyNow()).result.verdict).toBe('MATCH');
  });
});

describe('orders and index endpoints', () => {
  it('index status, health and readiness', async () => {
    const t = await setup();
    const s = (await t.call('GET', '/v1/districts/UP-LKO/index-status')).body;
    expect(s).toMatchObject({ districtCode: 'UP-LKO', orderCount: corpusOrders().length, isStale: false });
    expect(s.notice).toContain('saved copies');
    expect((await t.call('GET', '/v1/health')).status).toBe(200);
    expect((await t.call('GET', '/v1/ready')).body).toMatchObject({ status: 'ready', checks: { orders: true, verifications: true, dataBucket: true, index: true } });
  });

  it('lists orders, with governing clauses only when date, class and school type are all given', async () => {
    const t = await setup();
    const all = (await t.call('GET', '/v1/districts/UP-LKO/orders')).body;
    expect(all.orders.map((o: { orderId: string }) => o.orderId).sort()).toEqual(corpusOrders().map((o) => o.orderId).sort());
    expect(all.governing).toBeUndefined();
    // Internal curation and retrieval details are not public.
    expect(JSON.stringify(all)).not.toMatch(/"curation"|"retrievedBy"|"observationNotes"|"fileKey"/);
    const q = (await t.call('GET', '/v1/districts/UP-LKO/orders?date=2026-12-19&classLevel=5&schoolCategory=GOVERNMENT')).body;
    expect(q.governing.some((g: { orderId: string }) => g.orderId === A_ID)).toBe(true);
    expect((await t.call('GET', '/v1/districts/UP-LKO/orders?date=2026-12-19')).status).toBe(400);
    expect((await t.call('GET', '/v1/districts/UP-LKO/orders?date=2026-12-19&classLevel=13&schoolCategory=GOVERNMENT')).status).toBe(400);
  });

  it('one order, its history, its successors, and no saved source file locally', async () => {
    const t = await setup();
    const o = (await t.call('GET', `/v1/orders/${A_ID}`)).body;
    expect(o).toMatchObject({ orderId: A_ID, verdictEligible: true, revision: 1, reviewed: true });
    expect(o.sources[0].hasSavedCopy).toBe(false);
    expect((await t.call('GET', `/v1/orders/${A_ID}/history`)).body.revisions).toHaveLength(1);
    expect((await t.call('GET', `/v1/orders/${A_ID}/superseding`)).body).toEqual({ orderId: A_ID, successors: [] });
    expect((await t.call('GET', `/v1/orders/${A_ID}/sources/s1/file`)).status).toBe(404);
    expect((await t.call('GET', '/v1/orders/nope')).status).toBe(404);
  });

  it('FX-H02: GET /v1/orders/{B} on 2026-12-19 gives inForceToday=false, A gives true; the stored record is unchanged', async () => {
    let clock = NOW.getTime(); // 2026-12-19 11:30 IST
    const t = await setup({ now: () => new Date(clock) });
    const before = JSON.stringify((await t.call('GET', `/v1/orders/${B_ID}/history`)).body);
    const b = (await t.call('GET', `/v1/orders/${B_ID}`)).body;
    expect(b).toMatchObject({ orderId: B_ID, inForceToday: false, revision: 1 });
    expect((await t.call('GET', `/v1/orders/${A_ID}`)).body.inForceToday).toBe(true);
    expect(JSON.stringify((await t.call('GET', `/v1/orders/${B_ID}/history`)).body)).toBe(before);
    // Derived per request from the IST date: on 2023-01-05 B (2-10 Jan 2023) is in force and A (issued 2026) is not.
    clock = new Date('2023-01-05T06:00:00.000Z').getTime();
    expect((await t.call('GET', `/v1/orders/${B_ID}`)).body.inForceToday).toBe(true);
    expect((await t.call('GET', `/v1/orders/${A_ID}`)).body.inForceToday).toBe(false);
    // The list carries the same flag.
    clock = NOW.getTime();
    const list = (await t.call('GET', '/v1/districts/UP-LKO/orders')).body;
    expect(Object.fromEntries(list.orders.map((o: { orderId: string; inForceToday: boolean }) => [o.orderId, o.inForceToday]))).toMatchObject({ [A_ID]: true, [B_ID]: false });
  });
});

describe('local only: no AWS', () => {
  it('createLocalApp refuses anything but in-memory adapters', async () => {
    const config = { ...loadConfig({ STAGE: 'dev' }), ADAPTERS: 'aws' as const };
    await expect(createLocalApp({ config, orders: await ordersRepo(), reader: scriptedReader().reader, localUploadBase: 'http://127.0.0.1:1' })).rejects.toThrow(/in-memory adapters only/);
  });

  it('configuration refuses AWS adapters outside Lambda, and paid OCR providers unless enabled', () => {
    expect(() => loadConfig({ ADAPTERS: 'aws' })).toThrow(/refused/);
    expect(() => loadConfig({ OCR_PROVIDER: 'textract' })).toThrow(/ENABLE_TEXTRACT/);
    expect(loadConfig({}).OCR_PROVIDER).toBe('tesseract');
  });

  it('a full processing run constructs no AWS client and sends nothing over the network', async () => {
    const t = await setup();
    const v = await t.verifyNow();
    expect(v.status).toBe('COMPLETE');
    // The test process preloads the tripwire (tests/setup/preload.mjs): any AWS endpoint request would have thrown.
    expect(v.processing.region).toBe('local');
  });
});

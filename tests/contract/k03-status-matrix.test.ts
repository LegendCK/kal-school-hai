// K-03 (TESTING_STRATEGY 6): every documented HTTP status of every implemented P0 operation is produced by a test, and
// the response body validates against the schema OpenAPI documents for it. The operation list and the statuses come
// from docs/openapi/openapi.yaml itself, so a status added to the spec without a case here fails the matrix.
// Admin operations 16-20 are P1 and deferred (API_SPECIFICATION 2): listed as todo, never counted as covered.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { istDate, type OfficialOrder } from '@ksh/shared';
import { A, A_ID, B } from '../helpers.js';
import { NOW, ORDER_LINES, PNG, scriptedReader, setup, sha } from '../m4/helpers.js';
import { ERROR_RESPONSE_CODES, check, operations, responseOf } from './openapi.js';

type Res = { status: number; headers: Record<string, string>; body: any };
type T = Awaited<ReturnType<typeof setup>>;

const QUERY = { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' };
const UPLOAD = { original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) } };
const UNKNOWN_VER = `ver_${'a'.repeat(22)}`;

/** A ticket with the file uploaded (not yet used). */
async function uploaded(t: T, ip = '127.0.0.1') {
  const tk = await t.call('POST', '/v1/uploads', UPLOAD, ip);
  await t.call('PUT', new URL(tk.body.url).pathname, PNG, ip);
  return tk.body.uploadId as string;
}
/** A completed verification; with the date line unreadable when `noDate`. */
async function completed(opts: { noDate?: boolean; rate?: number } = {}) {
  const t = await setup({ reader: scriptedReader(ORDER_LINES(opts.noDate ? { date: null } : {})).reader, ...(opts.rate ? { rate: opts.rate } : {}) });
  const v = await t.verifyNow();
  return { t, id: v.verificationId as string };
}
/** A verification still queued (the worker has not run). */
async function queued() {
  const t = await setup();
  const c = await t.submit();
  return { t, id: c.body.verificationId as string };
}
const withSavedCopy = (): OfficialOrder => ({
  ...A(),
  sources: A().sources.map((s, i) => (i === 0 ? { ...s, fileKey: `orders/${A_ID}/${s.sourceId}.pdf`, sha256: 'ab'.repeat(32), retrievedAt: s.retrievedAt ?? '2026-12-18T00:00:00Z' } : s)),
});

const cases: Record<string, Record<string, () => Promise<Res>>> = {
  getHealth: { '200': async () => (await setup()).call('GET', '/v1/health') },
  getReady: {
    '200': async () => (await setup()).call('GET', '/v1/ready'),
    '503': async () => {
      const t = await setup();
      t.blobs.failNext = 1; // storage unreachable
      return t.call('GET', '/v1/ready');
    },
  },
  getIndexStatus: {
    '200': async () => (await setup()).call('GET', '/v1/districts/UP-LKO/index-status'),
    '404': async () => (await setup()).call('GET', '/v1/districts/UP-XXX/index-status'),
  },
  requestUpload: {
    '201': async () => (await setup()).call('POST', '/v1/uploads', UPLOAD),
    '400': async () => (await setup()).call('POST', '/v1/uploads', { original: { ...UPLOAD.original, contentType: 'application/zip' } }),
    '413': async () => (await setup()).call('POST', '/v1/uploads', { original: { ...UPLOAD.original, sizeBytes: 8 * 1024 * 1024 + 1 } }),
    '429': async () => {
      const t = await setup({ rate: 1 });
      await t.call('POST', '/v1/uploads', UPLOAD);
      return t.call('POST', '/v1/uploads', UPLOAD);
    },
    '503': async () => {
      const t = await setup({ env: { DAILY_VERIFICATION_CAP: '1' } });
      await t.ops.incrementDaily(istDate(NOW)); // one verification already created today
      return t.call('POST', '/v1/uploads', UPLOAD);
    },
  },
  createVerification: {
    '202': async () => {
      const t = await setup();
      return t.call('POST', '/v1/verifications', { uploadId: await uploaded(t), clientRequestId: randomUUID(), query: QUERY });
    },
    '200': async () => {
      const t = await setup();
      const body = { uploadId: await uploaded(t), clientRequestId: randomUUID(), query: QUERY };
      await t.call('POST', '/v1/verifications', body);
      return t.call('POST', '/v1/verifications', body);
    },
    '400': async () => (await setup()).call('POST', '/v1/verifications', { uploadId: 'nope', clientRequestId: randomUUID(), query: QUERY }),
    '404': async () => (await setup()).call('POST', '/v1/verifications', { uploadId: `upl_${'a'.repeat(22)}`, clientRequestId: randomUUID(), query: QUERY }),
    '415': async () => {
      const t = await setup();
      const tk = await t.call('POST', '/v1/uploads', { original: { ...UPLOAD.original, contentType: 'image/jpeg' } });
      await t.call('PUT', new URL(tk.body.url).pathname, PNG);
      return t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query: QUERY });
    },
    '429': async () => {
      const t = await setup({ rate: 1 });
      const a = await uploaded(t, '10.0.0.1');
      const b = await uploaded(t, '10.0.0.2');
      await t.call('POST', '/v1/verifications', { uploadId: a, clientRequestId: randomUUID(), query: QUERY }, '10.0.0.9');
      return t.call('POST', '/v1/verifications', { uploadId: b, clientRequestId: randomUUID(), query: QUERY }, '10.0.0.9');
    },
    '503': async () => {
      const t = await setup({ env: { DAILY_VERIFICATION_CAP: '1' } });
      const a = await uploaded(t);
      const b = await uploaded(t);
      await t.call('POST', '/v1/verifications', { uploadId: a, clientRequestId: randomUUID(), query: QUERY });
      return t.call('POST', '/v1/verifications', { uploadId: b, clientRequestId: randomUUID(), query: QUERY });
    },
  },
  getVerificationStatus: {
    '200': async () => {
      const { t, id } = await queued();
      return t.call('GET', `/v1/verifications/${id}/status`);
    },
    '404': async () => (await setup()).call('GET', `/v1/verifications/${UNKNOWN_VER}/status`),
  },
  getVerification: {
    '200': async () => {
      const { t, id } = await completed();
      return t.call('GET', `/v1/verifications/${id}`);
    },
    '404': async () => (await setup()).call('GET', `/v1/verifications/${UNKNOWN_VER}`),
  },
  deleteVerification: {
    '204': async () => {
      const { t, id } = await completed();
      return t.call('DELETE', `/v1/verifications/${id}`);
    },
  },
  getVerificationOcr: {
    '200': async () => {
      const { t, id } = await completed();
      return t.call('GET', `/v1/verifications/${id}/ocr`);
    },
    '404': async () => (await setup()).call('GET', `/v1/verifications/${UNKNOWN_VER}/ocr`),
    '409': async () => {
      const { t, id } = await queued();
      return t.call('GET', `/v1/verifications/${id}/ocr`);
    },
  },
  getVerificationEvidence: {
    '200': async () => {
      const { t, id } = await completed();
      return t.call('GET', `/v1/verifications/${id}/evidence`);
    },
    '404': async () => (await setup()).call('GET', `/v1/verifications/${UNKNOWN_VER}/evidence`),
    '409': async () => {
      const { t, id } = await queued();
      return t.call('GET', `/v1/verifications/${id}/evidence`);
    },
  },
  addCorrection: {
    '201': async () => {
      const { t, id } = await completed({ noDate: true });
      return t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '2026-12-17', enteredBy: 'Parent', note: null });
    },
    '400': async () => {
      const { t, id } = await completed({ noDate: true });
      return t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '17.12.2026' });
    },
    '404': async () => (await setup()).call('POST', `/v1/verifications/${UNKNOWN_VER}/corrections`, { field: 'issueDate', value: '2026-12-17' }),
    '409': async () => {
      const { t, id } = await queued();
      return t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '2026-12-17' });
    },
    '429': async () => {
      const { t, id } = await completed({ noDate: true, rate: 1 });
      await t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '2026-12-17' });
      return t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '2026-12-17' });
    },
    '503': async () => {
      const { t, id } = await completed({ noDate: true });
      t.flags.set({ pause: true });
      return t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '2026-12-17' });
    },
  },
  getReview: {
    '200': async () => {
      const { t, id } = await completed({ noDate: true });
      await t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '2026-12-17' });
      return t.call('GET', `/v1/verifications/${id}/review`);
    },
    '404': async () => (await setup()).call('GET', `/v1/verifications/${UNKNOWN_VER}/review`),
    '409': async () => {
      const { t, id } = await queued();
      return t.call('GET', `/v1/verifications/${id}/review`);
    },
  },
  listOrders: {
    '200': async () => (await setup()).call('GET', '/v1/districts/UP-LKO/orders?date=2026-12-19&classLevel=5&schoolCategory=GOVERNMENT'),
    '400': async () => (await setup()).call('GET', '/v1/districts/UP-LKO/orders?date=2026-12-19'),
    '404': async () => (await setup()).call('GET', '/v1/districts/UP-XXX/orders'),
  },
  getOrder: {
    '200': async () => (await setup()).call('GET', `/v1/orders/${A_ID}`),
    '404': async () => (await setup()).call('GET', '/v1/orders/lko-dm-20000101-timing-09'),
  },
  getOrderHistory: {
    '200': async () => (await setup()).call('GET', `/v1/orders/${A_ID}/history`),
    '404': async () => (await setup()).call('GET', '/v1/orders/lko-dm-20000101-timing-09/history'),
  },
  getSupersedingOrders: {
    '200': async () => (await setup()).call('GET', `/v1/orders/${A_ID}/superseding`),
    '404': async () => (await setup()).call('GET', '/v1/orders/lko-dm-20000101-timing-09/superseding'),
  },
  getOrderSourceFile: {
    // 200 needs a saved copy and a link maker (S3 when deployed): both injected here; locally neither exists.
    '200': async () => {
      const t = await setup({ orders: [withSavedCopy(), B()], sourceLinker: { link: async (key) => `https://saved-copies.example/${encodeURIComponent(key)}?expires=300` } });
      return t.call('GET', `/v1/orders/${A_ID}/sources/s1/file`);
    },
    '404': async () => (await setup()).call('GET', `/v1/orders/${A_ID}/sources/s1/file`),
  },
};

const p0 = operations.filter((o) => !o.admin);

/** Documented statuses without a case, and cases for statuses the spec does not document. */
function gaps(ops: { operationId: string; statuses: string[] }[], have: Record<string, Record<string, unknown>>) {
  const missing = ops.flatMap((o) => o.statuses.filter((st) => !have[o.operationId]?.[st]).map((st) => `${o.operationId} ${st}`));
  const extra = Object.entries(have).flatMap(([id, byStatus]) => Object.keys(byStatus).filter((st) => !ops.find((o) => o.operationId === id)?.statuses.includes(st)).map((st) => `${id} ${st}`));
  return { missing, extra };
}
const DEFERRED_P1 = ['adminCreateOrder', 'adminUpdateOrder', 'adminAddSource', 'adminAddRelation', 'adminReprocessVerification'];

describe('K-03 status matrix (P0 operations, from OpenAPI)', () => {
  it('the P0 set is endpoints 1-15 plus the two review endpoints; admin 16-20 are the only deferred operations', () => {
    expect(p0).toHaveLength(17);
    expect(operations.filter((o) => o.admin).map((o) => o.operationId).sort()).toEqual([...DEFERRED_P1].sort());
  });

  it('every documented status of every P0 operation has a case, and no case is undocumented', () => {
    expect(gaps(p0, cases)).toEqual({ missing: [], extra: [] });
  });

  it('self-check: a status added to the spec without a case is reported', () => {
    const withNew = p0.map((o) => (o.operationId === 'getHealth' ? { ...o, statuses: [...o.statuses, '418'] } : o));
    expect(gaps(withNew, cases).missing).toEqual(['getHealth 418']);
    const { getHealth: _dropped, ...without } = cases;
    expect(gaps(p0, without).missing).toEqual(['getHealth 200']);
  });

  for (const o of p0) {
    for (const status of o.statuses) {
      it(`${o.operationId} (${o.method} ${o.path}) -> ${status}`, async () => {
        const run = cases[o.operationId]?.[status];
        if (!run) throw new Error('no case (see the coverage test)');
        const r = await run();
        expect(r.status, JSON.stringify(r.body)).toBe(Number(status));
        expect(r.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
        const { component, schemaRef } = responseOf(o.operationId, status);
        if (schemaRef) {
          // The body exactly as a client would receive it (JSON round trip).
          const body = JSON.parse(JSON.stringify(r.body));
          expect(check(schemaRef, body), `${o.operationId} ${status} does not match its documented schema`).toBe('');
        } else {
          expect(r.body, `${o.operationId} ${status} documents no body`).toBeNull();
        }
        if (component && ERROR_RESPONSE_CODES[component]) {
          expect(ERROR_RESPONSE_CODES[component]).toContain(r.body.error.code);
          expect(r.body.error.requestId).toBe(r.headers['x-request-id']);
        }
        if (component === 'RateLimited') expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
      });
    }
  }
});

describe('K-03 deferred P1 operations (admin 16-20): not built, not counted as covered', () => {
  for (const o of operations.filter((x) => x.admin)) for (const status of o.statuses) it.todo(`${o.operationId} (${o.method} ${o.path}) -> ${status}`);
});

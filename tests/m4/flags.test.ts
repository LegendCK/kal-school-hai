// CS-08 (TESTING_STRATEGY 8): the runtime flag `pause=true` blocks new work with 503 SERVICE_PAUSED and keeps every
// read working; jobs already queued finish. Default is not paused. The flags source is injected (StaticFlags).
import { describe, expect, it } from 'vitest';
import { StaticFlags } from '@ksh/api';
import { A_ID } from '../helpers.js';
import { ORDER_LINES, PNG, scriptedReader, setup, sha } from './helpers.js';

const UPLOAD = { original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) } };
const QUERY = { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' };

describe('CS-08 pause flag', () => {
  it('defaults to not paused', async () => {
    expect(await new StaticFlags().get()).toEqual({ pause: false });
    const t = await setup();
    expect((await t.call('POST', '/v1/uploads', UPLOAD)).status).toBe(201);
  });

  it('paused: new uploads, verifications and corrections get 503 SERVICE_PAUSED with the standard error body', async () => {
    const t = await setup({ reader: scriptedReader(ORDER_LINES({ date: null })).reader });
    const done = await t.verifyNow();
    // A ticket issued and filled before the pause.
    const tk = await t.call('POST', '/v1/uploads', UPLOAD);
    await t.call('PUT', new URL(tk.body.url).pathname, PNG);

    t.flags.set({ pause: true });
    const refused = [
      await t.call('POST', '/v1/uploads', UPLOAD),
      await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: crypto.randomUUID(), query: QUERY }),
      await t.call('POST', `/v1/verifications/${done.verificationId}/corrections`, { field: 'issueDate', value: '2026-12-17' }),
    ];
    for (const r of refused) {
      expect(r.status).toBe(503);
      expect(r.body).toEqual({ error: { code: 'SERVICE_PAUSED', message: 'New checks are paused for now; please try again later', requestId: r.headers['x-request-id'] } });
    }
    // Nothing new was created or counted.
    expect(t.verifications.items.size).toBe(1);
    expect((await t.verifications.get(done.verificationId, new Date('2026-12-19T06:00:00Z')))!.review).toBeUndefined();
  });

  it('paused: every read keeps working', async () => {
    const t = await setup();
    const v = await t.verifyNow();
    t.flags.set({ pause: true });
    const id = v.verificationId;
    const reads = [
      '/v1/health',
      '/v1/ready',
      '/v1/districts/UP-LKO/index-status',
      `/v1/verifications/${id}/status`,
      `/v1/verifications/${id}`,
      `/v1/verifications/${id}/ocr`,
      `/v1/verifications/${id}/evidence`,
      `/v1/verifications/${id}/review`,
      '/v1/districts/UP-LKO/orders?date=2026-12-19&classLevel=5&schoolCategory=GOVERNMENT',
      `/v1/orders/${A_ID}`,
      `/v1/orders/${A_ID}/history`,
      `/v1/orders/${A_ID}/superseding`,
    ];
    for (const path of reads) expect((await t.call('GET', path)).status, path).toBe(200);
    // Deleting one's own data is not new work: still allowed.
    expect((await t.call('DELETE', `/v1/verifications/${id}`)).status).toBe(204);
  });

  it('a job queued before the pause still completes; unpausing restores new work', async () => {
    const t = await setup();
    const c = await t.submit();
    t.flags.set({ pause: true });
    await t.queue.idle();
    expect((await t.call('GET', `/v1/verifications/${c.body.verificationId}/status`)).body.status).toBe('COMPLETE');
    t.flags.set({ pause: false });
    expect((await t.call('POST', '/v1/uploads', UPLOAD)).status).toBe(201);
  });
});

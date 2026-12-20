// M5 slice 1: the web API client against the real local backend (createLocalApp, in-memory adapters, scripted OCR).
// Every response the client reads is validated with zod; failures surface as one typed ApiError with a locale key.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient as createCore, type FetchLike } from '../../apps/web/src/api/client.js';
import { verificationApi } from '../../apps/web/src/api/verifications.js';

/** Core client plus the verification endpoints, as the check and result pages use them. */
const createApiClient = (o: Parameters<typeof createCore>[0]) => {
  const core = createCore(o);
  return { ...core, ...verificationApi(core) };
};
import { PNG, setup, sha } from '../m4/helpers.js';

type Local = Awaited<ReturnType<typeof setup>>;

/** A fetch that hands each request to the transport-neutral app, as the dev server does over HTTP. */
function fetchFor(local: Local, ip = '127.0.0.1'): FetchLike {
  return async (input, init = {}) => {
    const url = new URL(input, 'http://127.0.0.1');
    const body = init.body == null ? null : typeof init.body === 'string' ? new TextEncoder().encode(init.body) : (init.body as Uint8Array);
    const r = await local.app.handle({ method: init.method ?? 'GET', path: url.pathname, query: url.searchParams, body, ip, requestId: randomUUID() });
    const text = r.body === undefined || r.body === null ? null : JSON.stringify(r.body);
    return new Response(r.status === 204 ? null : text, { status: r.status, headers: r.headers });
  };
}

async function uploadAndCreate(local: Local, api: ReturnType<typeof createApiClient>) {
  const ticket = await api.requestUpload({ original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) } });
  const put = await local.call('PUT', new URL(ticket.url).pathname, PNG);
  expect(put.status).toBe(204);
  return api.createVerification({
    uploadId: ticket.uploadId,
    clientRequestId: randomUUID(),
    uiLanguage: 'en',
    query: { districtCode: 'UP-LKO', classLevel: 5, schoolCategory: 'GOVERNMENT', targetDate: '2026-12-19' },
  });
}

describe('web API client against the local backend', () => {
  it('reads index status with the documented shape', async () => {
    const local = await setup();
    const api = createApiClient({ fetch: fetchFor(local) });
    const s = await api.indexStatus();
    expect(s.districtCode).toBe('UP-LKO');
    expect(s.orderCount).toBeGreaterThan(0);
    expect(typeof s.isStale).toBe('boolean');
  });

  it('runs upload -> create -> status -> result, validating each response', async () => {
    const local = await setup();
    const api = createApiClient({ fetch: fetchFor(local) });
    const accepted = await uploadAndCreate(local, api);
    expect(accepted.statusUrl).toBe(`/v1/verifications/${accepted.verificationId}/status`);
    await local.queue.idle();
    const status = await api.verificationStatus(accepted.verificationId);
    expect(status).toMatchObject({ status: 'COMPLETE', stageIndex: 4 });
    const v = await api.verification(accepted.verificationId);
    expect(v.result?.verdict).toBe('MATCH');
    expect(v.result?.reasonCodes).toEqual(['MATCH_EXACT']);
  });

  it('delete returns nothing, then the result is NOT_FOUND with a locale key', async () => {
    const local = await setup();
    const api = createApiClient({ fetch: fetchFor(local) });
    const { verificationId } = await uploadAndCreate(local, api);
    await local.queue.idle();
    await expect(api.deleteVerification(verificationId)).resolves.toBeUndefined();
    const err = await api.verification(verificationId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ kind: 'http', status: 404, code: 'NOT_FOUND', messageKey: 'error.NOT_FOUND' });
  });

  it('maps the pause flag to SERVICE_PAUSED', async () => {
    const local = await setup();
    local.flags.set({ pause: true });
    const api = createApiClient({ fetch: fetchFor(local) });
    const err = await api.requestUpload({ original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) } }).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'http', status: 503, code: 'SERVICE_PAUSED', messageKey: 'error.SERVICE_PAUSED' });
  });

  it('carries Retry-After on a rate-limited request', async () => {
    const local = await setup({ rate: 'documented' });
    const api = createApiClient({ fetch: fetchFor(local) });
    const body = { original: { contentType: 'image/png' as const, sizeBytes: PNG.byteLength, sha256: sha(PNG) } };
    for (let i = 0; i < 10; i++) await api.requestUpload(body);
    const err = (await api.requestUpload(body).catch((e: unknown) => e)) as ApiError;
    expect(err).toMatchObject({ kind: 'http', status: 429, code: 'RATE_LIMITED', messageKey: 'error.RATE_LIMITED' });
    expect(err.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('a validation error keeps its code and request id', async () => {
    const local = await setup();
    const api = createApiClient({ fetch: fetchFor(local) });
    const err = await api.requestUpload({ original: { contentType: 'text/plain', sizeBytes: 1, sha256: 'x' } } as never).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'http', status: 400, code: 'VALIDATION_ERROR' });
    expect((err as ApiError).requestId).toBeTruthy();
  });
});

describe('web API client failure handling (no backend)', () => {
  const respond = (status: number, body: string, headers: Record<string, string> = {}): FetchLike => async () => new Response(body, { status, headers });

  it('a network failure becomes error.NETWORK', async () => {
    const api = createApiClient({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(api.indexStatus()).rejects.toMatchObject({ kind: 'network', messageKey: 'error.NETWORK', status: null });
  });

  it('a success body that fails the schema becomes error.BAD_RESPONSE (never passed through)', async () => {
    const api = createApiClient({ fetch: respond(200, JSON.stringify({ districtCode: 'UP-LKO' })) });
    await expect(api.indexStatus()).rejects.toMatchObject({ kind: 'bad-response', messageKey: 'error.BAD_RESPONSE', status: 200 });
  });

  it('a non-JSON body (for example an HTML error page) becomes error.BAD_RESPONSE', async () => {
    const api = createApiClient({ fetch: respond(502, '<html>Bad gateway</html>') });
    await expect(api.indexStatus()).rejects.toMatchObject({ kind: 'bad-response', status: 502 });
  });

  it('an error body with an unknown code becomes error.BAD_RESPONSE, not a made-up key', async () => {
    const api = createApiClient({ fetch: respond(418, JSON.stringify({ error: { code: 'TEAPOT', message: 'x', requestId: 'r' } })) });
    await expect(api.indexStatus()).rejects.toMatchObject({ kind: 'bad-response', status: 418 });
  });

  it('requests go to the same-origin /v1 base by default', async () => {
    const seen: string[] = [];
    const api = createApiClient({ fetch: async (i) => (seen.push(i), new Response('{}', { status: 500 })) });
    await api.verificationStatus('ver_abc').catch(() => undefined);
    expect(seen).toEqual(['/v1/verifications/ver_abc/status']);
  });
});

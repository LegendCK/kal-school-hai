// Dev server (M4): real HTTP on a random local port, memory adapters, local Tesseract.js (a stub reader here; the real
// OCR run is in tests/m4/tesseract-e2e.test.ts).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '@ksh/engine';
import type { PageImageReader } from '@ksh/api';
import { loadCorpus, startDevServer, type DevApp } from '../../scripts/dev-server.js';

const ROOT = join(import.meta.dirname, '..', '..');
let app: DevApp;
let base: string;

beforeAll(async () => {
  app = await startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' }, reader: stub, log: () => {} });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterAll(() => app.close());

const stub: PageImageReader = {
  async readPage(page) {
    return { page, widthPx: 1, heightPx: 1, lines: [{ lineId: `p${page}-l01`, text: 'Scanned page', confidence: 90, bbox: null }] };
  },
};

describe('dev server', () => {
  it('GET /v1/health -> 200 with engine version, memory adapters, no region literal, and X-Request-Id', async () => {
    const res = await fetch(`${base}/v1/health`);
    expect(res.status).toBe(200);
    const id = res.headers.get('x-request-id');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const body = (await res.json()) as { status: string; engineVersion: string; deployment: Record<string, unknown> };
    expect(body).toMatchObject({ status: 'ok', engineVersion: ENGINE_VERSION });
    expect(body.deployment).toMatchObject({ adapters: 'memory', stage: 'dev', region: null, requestId: id });
  });
  it('unknown routes and wrong methods -> 404 error envelope repeating the request id, no internals', async () => {
    for (const [method, path] of [['GET', '/v1/nope'], ['POST', '/v1/health']] as const) {
      const res = await fetch(`${base}${path}`, { method });
      expect(res.status).toBe(404);
      const body = (await res.json()) as { error: { code: string; message: string; requestId: string } };
      expect(body.error).toEqual({ code: 'NOT_FOUND', message: 'Not found', requestId: res.headers.get('x-request-id') });
    }
  });
  it('always runs on memory adapters with the free local OCR provider, whatever the environment says', async () => {
    expect(app.config.ADAPTERS).toBe('memory');
    expect(app.config.OCR_PROVIDER).toBe('tesseract');
    const forced = await startDevServer({ root: ROOT, port: 0, env: { ADAPTERS: 'aws', OCR_PROVIDER: 'textract', ENABLE_TEXTRACT: 'true' }, reader: stub, log: () => {} });
    expect([forced.config.ADAPTERS, forced.config.OCR_PROVIDER]).toEqual(['memory', 'tesseract']);
    await forced.close();
    await expect(startDevServer({ root: ROOT, port: 0, env: { ADAPTERS: 'aws', AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x' } })).rejects.toThrow(/refused inside AWS Lambda/);
  });
  it('the corpus is loaded into the in-memory order repository with eligibility computed', async () => {
    const orders = await app.orders.listByDistrict('UP-LKO');
    expect(orders.map((o) => o.order.orderId)).toEqual(['lko-bsa-20230101-timing-01', 'lko-dm-20261217-timing-01']);
    expect(orders.every((o) => o.verdictEligible && o.revision === 1)).toBe(true);
    await expect((await loadCorpus(ROOT, 'prod', '2026-12-19T00:00:00Z')).get('lko-dm-20261217-timing-01')).resolves.not.toBeNull();
  });
  it('serves the upload flow over HTTP: ticket, local upload, verification, result', async () => {
    const png = new Uint8Array(readFileSync(join(ROOT, 'tests/m3/assets/fixture-b.en.png')));
    const sha256 = createHash('sha256').update(png).digest('hex');
    const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const ticket = (await (await post('/v1/uploads', { original: { contentType: 'image/png', sizeBytes: png.byteLength, sha256 } })).json()) as { uploadId: string; url: string; method: string };
    expect(ticket.url.startsWith(`${base}/local-uploads/`)).toBe(true);
    expect((await fetch(ticket.url, { method: ticket.method, body: png })).status).toBe(204);
    const created = await post('/v1/verifications', { uploadId: ticket.uploadId, clientRequestId: randomUUID(), query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 6, schoolCategory: 'GOVERNMENT' } });
    expect(created.status).toBe(202);
    const { verificationId } = (await created.json()) as { verificationId: string };
    await app.local.queue.idle();
    const v = (await (await fetch(`${base}/v1/verifications/${verificationId}`)).json()) as { status: string; result: { verdict: string } };
    expect(v.status).toBe('COMPLETE');
    expect(v.result.verdict).toBe('REVIEW_REQUIRED'); // the stub reads no instruction
    expect((await fetch(`${base}/v1/verifications/${verificationId}`, { method: 'DELETE' })).status).toBe(204);
  });
});

// Handler smoke for the dev-server skeleton (MASTER 6 step 5): real HTTP on a random local port, memory adapters.
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '@ksh/engine';
import { loadCorpus, startDevServer, type DevApp } from '../../scripts/dev-server.js';

const ROOT = join(import.meta.dirname, '..', '..');
let app: DevApp;
let base: string;

beforeAll(async () => {
  app = await startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' } });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => app.server.close(() => r())));

describe('dev server skeleton', () => {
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
  it('always runs on memory adapters with the free fixture OCR provider, whatever the environment says', async () => {
    expect(app.config.ADAPTERS).toBe('memory');
    expect(app.config.OCR_PROVIDER).toBe('fixture');
    await expect(startDevServer({ root: ROOT, port: 0, env: { ADAPTERS: 'aws', AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x' } })).rejects.toThrow(/refused inside AWS Lambda/);
  });
  it('the corpus is loaded into the in-memory order repository with eligibility computed', async () => {
    const orders = await app.orders.listByDistrict('UP-LKO');
    expect(orders.map((o) => o.order.orderId)).toEqual(['lko-bsa-20230101-timing-01', 'lko-dm-20261217-timing-01']);
    expect(orders.every((o) => o.verdictEligible && o.revision === 1)).toBe(true);
    await expect((await loadCorpus(ROOT, 'prod', '2026-12-19T00:00:00Z')).get('lko-dm-20261217-timing-01')).resolves.not.toBeNull();
  });
});

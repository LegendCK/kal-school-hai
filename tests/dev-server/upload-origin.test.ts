// M5 slice 4: `--upload-origin` lets the web dev server (Vite, 127.0.0.1:5173) take uploads same-origin and forward
// `/local-uploads` here. Default behaviour is unchanged; only local http origins are accepted.
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PageImageReader } from '@ksh/api';
import { localOrigin, startDevServer, uploadCors } from '../../scripts/dev-server.js';

const ROOT = join(import.meta.dirname, '..', '..');
const stub: PageImageReader = { async readPage(page) { return { page, widthPx: 1, heightPx: 1, lines: [] }; } };
const body = (b: Uint8Array) => JSON.stringify({ original: { contentType: 'image/png', sizeBytes: b.byteLength, sha256: createHash('sha256').update(b).digest('hex') } });

describe('dev server upload origin', () => {
  it('default: upload URLs point back at the dev server itself', async () => {
    const app = await startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' }, reader: stub, log: () => {} });
    try {
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const t = (await (await fetch(`${base}/v1/uploads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(new Uint8Array([1])) })).json()) as { url: string };
      expect(t.url.startsWith(`${base}/local-uploads/upl_`)).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('with an upload origin: URLs use it, and a PUT to the path the proxy forwards is stored', async () => {
    const app = await startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' }, reader: stub, log: () => {}, uploadOrigin: 'http://127.0.0.1:5173' });
    try {
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const t = (await (await fetch(`${base}/v1/uploads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(bytes) })).json()) as { url: string; method: string };
      expect(t.method).toBe('PUT');
      const url = new URL(t.url);
      expect(url.origin).toBe('http://127.0.0.1:5173');
      // What Vite would forward: the same path, to the dev server.
      expect((await fetch(`${base}${url.pathname}`, { method: 'PUT', body: bytes })).status).toBe(204);
    } finally {
      await app.close();
    }
  });

  it('default: a local page on another port can PUT cross-origin (preflight and upload carry CORS headers)', async () => {
    const app = await startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' }, reader: stub, log: () => {} });
    try {
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const t = (await (await fetch(`${base}/v1/uploads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(bytes) })).json()) as { url: string };
      const page = 'http://127.0.0.1:5173';
      const pre = await fetch(t.url, { method: 'OPTIONS', headers: { origin: page, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type' } });
      expect(pre.status).toBe(204);
      expect(pre.headers.get('access-control-allow-origin')).toBe(page);
      expect(pre.headers.get('access-control-allow-methods')).toBe('PUT');
      expect(pre.headers.get('access-control-allow-headers')).toBe('content-type');
      const put = await fetch(t.url, { method: 'PUT', headers: { origin: page, 'content-type': 'image/png' }, body: bytes });
      expect(put.status).toBe(204);
      expect(put.headers.get('access-control-allow-origin')).toBe(page);
      // The API itself gets no CORS headers: the web app reaches /v1 same-origin through the Vite proxy.
      const health = await fetch(`${base}/v1/health`, { headers: { origin: page } });
      expect(health.headers.get('access-control-allow-origin')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('upload CORS: only /local-uploads, only local http origins', () => {
    expect(uploadCors('/local-uploads/upl_x/original', 'http://localhost:5173')?.['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(uploadCors('/v1/uploads', 'http://127.0.0.1:5173')).toBeNull();
    expect(uploadCors('/local-uploads/upl_x/original', undefined)).toBeNull();
    for (const o of ['http://example.com', 'https://127.0.0.1:5173', 'http://192.168.1.5:5173', 'null']) expect(uploadCors('/local-uploads/upl_x/original', o)).toBeNull();
  });

  it.each(['https://127.0.0.1:5173', 'http://192.168.1.5:5173', 'http://example.com', 'http://127.0.0.1:5173/app', 'not a url'])('refuses %s before starting', async (origin) => {
    expect(() => localOrigin(origin)).toThrow();
    await expect(startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' }, reader: stub, log: () => {}, uploadOrigin: origin })).rejects.toThrow();
  });

  it('accepts local http origins and drops a trailing slash', () => {
    expect(localOrigin('http://127.0.0.1:5173/')).toBe('http://127.0.0.1:5173');
    expect(localOrigin('http://localhost:5173')).toBe('http://localhost:5173');
  });
});

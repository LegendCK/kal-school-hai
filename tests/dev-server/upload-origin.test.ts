// M5 slice 4: `--upload-origin` lets the web dev server (Vite, 127.0.0.1:5173) take uploads same-origin and forward
// `/local-uploads` here. Default behaviour is unchanged; only local http origins are accepted.
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PageImageReader } from '@ksh/api';
import { localOrigin, startDevServer } from '../../scripts/dev-server.js';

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

  it.each(['https://127.0.0.1:5173', 'http://192.168.1.5:5173', 'http://example.com', 'http://127.0.0.1:5173/app', 'not a url'])('refuses %s before starting', async (origin) => {
    expect(() => localOrigin(origin)).toThrow();
    await expect(startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' }, reader: stub, log: () => {}, uploadOrigin: origin })).rejects.toThrow();
  });

  it('accepts local http origins and drops a trailing slash', () => {
    expect(localOrigin('http://127.0.0.1:5173/')).toBe('http://127.0.0.1:5173');
    expect(localOrigin('http://localhost:5173')).toBe('http://localhost:5173');
  });
});

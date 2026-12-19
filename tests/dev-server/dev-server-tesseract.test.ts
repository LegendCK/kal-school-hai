// Roadmap M4 exit: "local worker run: sample image reaches COMPLETE on the dev server". The real dev server
// (scripts/dev-server.ts) on a random local port, real HTTP, and the real Tesseract.js reader (eng+hin, local language
// data, no network). The image is the committed SYNTHETIC Fixture A rendering (tests/m3/assets/README.md), not a scan.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDevServer, type DevApp } from '../../scripts/dev-server.js';

const ROOT = join(import.meta.dirname, '..', '..');
const IMAGE = new Uint8Array(readFileSync(join(ROOT, 'tests/m3/assets/fixture-a.hi.png')));
let app: DevApp;
let base: string;

beforeAll(async () => {
  // No reader injected: the dev server builds its own TesseractReader, exactly as `npm run dev:server` does.
  app = await startDevServer({ root: ROOT, port: 0, env: { STAGE: 'dev' }, log: () => {} });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterAll(() => app.close());

describe('dev server with real Tesseract.js', () => {
  it('a synthetic notice image goes through HTTP upload, OCR, extraction and verification to COMPLETE', { timeout: 180_000 }, async () => {
    expect(app.config.OCR_PROVIDER).toBe('tesseract');
    const post = (path: string, body: unknown) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    const ticketRes = await post('/v1/uploads', { original: { contentType: 'image/png', sizeBytes: IMAGE.byteLength, sha256: createHash('sha256').update(IMAGE).digest('hex') } });
    expect(ticketRes.status).toBe(201);
    const ticket = (await ticketRes.json()) as { uploadId: string; url: string; method: string };
    expect((await fetch(ticket.url, { method: ticket.method, body: IMAGE })).status).toBe(204);

    const created = await post('/v1/verifications', { uploadId: ticket.uploadId, clientRequestId: randomUUID(), query: { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' } });
    expect(created.status).toBe(202);
    const { verificationId, statusUrl } = (await created.json()) as { verificationId: string; statusUrl: string };

    // Poll the status endpoint as a browser would.
    let status = '';
    const seen = new Set<string>();
    for (let i = 0; i < 600 && status !== 'COMPLETE' && status !== 'FAILED'; i++) {
      status = ((await (await fetch(`${base}${statusUrl}`)).json()) as { status: string }).status;
      seen.add(status);
      if (status !== 'COMPLETE') await new Promise((r) => setTimeout(r, 100));
    }
    expect(status).toBe('COMPLETE');

    const v = (await (await fetch(`${base}/v1/verifications/${verificationId}`)).json()) as any;
    expect(v.document).toMatchObject({ mimeType: 'image/png', pages: 1, ocrProvider: 'tesseract' });
    expect(v.document.ocrMeanConfidence).toBeGreaterThan(85);
    expect(v.processing).toMatchObject({ region: 'local', ocrProvider: 'tesseract' });
    // Extraction: what was read, with its evidence.
    expect(v.extraction.method).toBe('RULES_ONLY');
    expect(v.extraction.fields.issueDate).toMatchObject({ status: 'FOUND', value: '2026-12-17', parsedBy: 'RULES' });
    expect(v.extraction.fields.issueDate.quote).toContain('17.12.2026');
    expect(v.extraction.fields.issuerAuthority).toMatchObject({ status: 'FOUND' });
    expect(v.extraction.fields.districtMentioned).toMatchObject({ status: 'FOUND', value: 'UP-LKO' });
    expect(v.extraction.fields.instructions.length).toBeGreaterThan(0);
    // Result: compared with the saved Fixture A order.
    expect(v.result).toMatchObject({ verdict: 'MATCH', reasonCodes: ['MATCH_EXACT'], matchedOrderId: 'lko-dm-20261217-timing-01' });
    expect(v.result.evidence.length).toBeGreaterThan(0);

    const ocr = (await (await fetch(`${base}/v1/verifications/${verificationId}/ocr`)).json()) as { providerVersion: string; pages: { lines: unknown[] }[] };
    expect(ocr.providerVersion).toMatch(/^tesseract\.js .*\(eng\+hin\)$/);
    expect(ocr.pages[0]!.lines.length).toBeGreaterThan(5);
  });
});

// CS-10 (TESTING_STRATEGY 8, BACKEND 10): log capture contains no OCR text, document content, file names, free-text
// values, request bodies, headers, credentials or client addresses. Sentinel values are planted in each of those
// places; the captured log lines are searched for them, and every logged field must be on the allow-list.
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { LogEntry, PageImageReader } from '@ksh/api';
import { startDevServer } from '../../scripts/dev-server.js';
import { ROOT } from '../helpers.js';
import { ORDER_LINES, PNG, scriptedReader, setup, sha } from './helpers.js';

const ALLOWED_FIELDS = new Set([
  'level', 'msg', 'time', 'requestId', 'method', 'route', 'status', 'durationMs', 'errorCode', 'errorName',
  'verificationId', 'lambdaRequestId', 'stage', 'ocrProvider', 'cacheHit', 'verdict', 'reasonCodes', 'pagesNotRead',
  'attempts', 'failureCode', 'retry',
]);
const SENTINELS = ['SNTOCRTEXT', 'SNTBYTES', 'SNTFILENAME', 'SNTNOTE', 'SNTWHO', 'SNTQUERY', 'SNTPATH', 'SNTBODY', 'SNTAUTH', 'SNTCOOKIE', 'SNTERROR', '203.0.113.99'];
const QUERY = { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' };

/** A PNG with the sentinel appended after its last chunk: still a valid PNG to the header reader. */
const PNG_WITH_TEXT = new Uint8Array([...PNG, ...new TextEncoder().encode('SNTBYTES inside the document')]);

function assertClean(logs: LogEntry[]) {
  expect(logs.length).toBeGreaterThan(0);
  const text = JSON.stringify(logs);
  for (const s of SENTINELS) expect(text, `log contains ${s}`).not.toContain(s);
  for (const e of logs) for (const k of Object.keys(e)) expect(ALLOWED_FIELDS.has(k), `field ${k} is not on the allow-list`).toBe(true);
}

describe('CS-10 logs carry operational metadata only', () => {
  it('a full run with sentinels in OCR text, bytes, free text, queries, paths, bodies and the client address', async () => {
    const lines = [...ORDER_LINES({ date: null }), 'SNTOCRTEXT on its own line of the notice'];
    const t = await setup({ reader: scriptedReader(lines).reader });
    const ip = '203.0.113.99';
    const tk = await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: PNG_WITH_TEXT.byteLength, sha256: sha(PNG_WITH_TEXT) } }, ip);
    await t.call('PUT', new URL(tk.body.url).pathname, PNG_WITH_TEXT, ip);
    const c = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query: QUERY }, ip);
    await t.queue.idle();
    const id = c.body.verificationId as string;
    // The stored OCR does contain the sentinel: proves the sentinel really went through the pipeline.
    expect(JSON.stringify((await t.call('GET', `/v1/verifications/${id}/ocr`)).body)).toContain('SNTOCRTEXT');

    await t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'issueDate', value: '2026-12-17', enteredBy: 'SNTWHO', note: 'SNTNOTE' }, ip);
    await t.call('POST', `/v1/verifications/${id}/corrections`, { field: 'orderNumber', value: 'SNTNOTE/2026' }, ip);
    await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: 10, sha256: sha(PNG) }, fileName: 'SNTFILENAME.png' }, ip);
    await t.call('POST', '/v1/uploads', '{"SNTBODY": broken json', ip);
    await t.call('GET', '/v1/districts/UP-LKO/orders?date=SNTQUERY&classLevel=5&schoolCategory=GOVERNMENT', undefined, ip);
    await t.call('GET', '/v1/orders/SNTPATH', undefined, ip);
    await t.call('GET', `/v1/verifications/${id}/SNTPATH`, undefined, ip);

    assertClean(t.logs);
    // The useful fields are there.
    const req = t.logs.filter((l) => l.msg === 'request');
    expect(req.map((l) => l.route)).toContain('/v1/verifications/{verificationId}/corrections');
    expect(req.find((l) => l.status === 400)).toMatchObject({ level: 'WARN', errorCode: 'VALIDATION_ERROR', method: 'POST', route: '/v1/uploads' });
    expect(req.find((l) => l.route === 'unmatched')).toMatchObject({ status: 404 });
    const done = t.logs.find((l) => l.msg === 'verification' && l.status === 'COMPLETE');
    expect(done).toMatchObject({ verificationId: id, ocrProvider: 'tesseract', verdict: 'REVIEW_REQUIRED' });
    expect(typeof done!.durationMs).toBe('number');
  });

  it('worker failures log the error class, never its message', async () => {
    const reader: PageImageReader = {
      async readPage() {
        throw new Error('SNTERROR quoting SNTOCRTEXT from the page');
      },
    };
    const t = await setup({ reader });
    await t.verifyNow();
    const bad: PageImageReader = { readPage: async () => ({ page: 1, widthPx: 1, heightPx: 1, lines: 'SNTERROR' as never }) };
    const u = await setup({ reader: bad, maxAttempts: 1 });
    await u.verifyNow();
    assertClean([...t.logs, ...u.logs]);
    expect(u.logs.find((l) => l.failureCode === 'INTERNAL')).toMatchObject({ level: 'ERROR', errorName: 'TypeError' });
  });

  it('over real HTTP on the dev server: headers, credentials and cookies are never logged', async () => {
    const logs: LogEntry[] = [];
    const app = await startDevServer({ root: ROOT, port: 0, reader: scriptedReader().reader, log: (e) => logs.push(e) });
    try {
      const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const headers = { authorization: 'Bearer SNTAUTH', cookie: 'session=SNTCOOKIE', 'x-forwarded-for': '203.0.113.99', 'content-type': 'application/json' };
      await fetch(`${base}/v1/health`, { headers });
      await fetch(`${base}/v1/uploads`, { method: 'POST', headers, body: JSON.stringify({ original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: sha(PNG) }, note: 'SNTBODY' }) });
      await fetch(`${base}/v1/orders/SNTPATH?x=SNTQUERY`, { headers });
      assertClean(logs);
      expect(logs.map((l) => l.status)).toEqual([200, 400, 404]);
    } finally {
      await app.close();
    }
  });
});


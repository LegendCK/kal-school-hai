// CS-06 (exact documented limits), SEC-03, SEC-04, SEC-07 and SEC-08 (TESTING_STRATEGY 8 and 10), on the local app.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, istDate } from '@ksh/shared';
import { MemoryOrderRepository, RATE_LIMIT_PER_HOUR, createLocalApp, errorResponse, loadConfig } from '@ksh/api';
import { makePdf } from '../m3/helpers.js';
import { NOW, PNG, scriptedReader, setup, sha } from './helpers.js';

const QUERY = { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT' };
const decl = (b: Uint8Array, contentType = 'image/png') => ({ original: { contentType, sizeBytes: b.byteLength, sha256: sha(b) } });

describe('CS-06 rate limit and daily cap at the documented values', () => {
  it('documented defaults: 10 per hour per client and route, 300 verifications per day', () => {
    expect(RATE_LIMIT_PER_HOUR).toBe(10);
    expect(loadConfig({}).DAILY_VERIFICATION_CAP).toBe(300);
  });

  it('the 11th upload within an hour from one client gets 429 with retry-after; other clients and the next hour are unaffected', async () => {
    let clock = NOW.getTime();
    const t = await setup({ rate: 'documented', now: () => new Date(clock) });
    for (let i = 1; i <= 10; i++) expect((await t.call('POST', '/v1/uploads', decl(PNG), '198.51.100.7')).status, `upload ${i}`).toBe(201);
    const eleventh = await t.call('POST', '/v1/uploads', decl(PNG), '198.51.100.7');
    expect([eleventh.status, eleventh.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect(Number(eleventh.headers['retry-after'])).toBe(3600 - ((NOW.getTime() / 1000) % 3600));
    expect((await t.call('POST', '/v1/uploads', decl(PNG), '198.51.100.8')).status).toBe(201);
    clock += 3600_000;
    expect((await t.call('POST', '/v1/uploads', decl(PNG), '198.51.100.7')).status).toBe(201);
  });

  it('the 11th verification within an hour from one client gets 429 (its own counter, separate from uploads)', async () => {
    const t = await setup({ rate: 'documented' });
    const tickets: string[] = [];
    for (let i = 0; i < 11; i++) {
      const ip = `192.0.2.${i + 1}`; // uploads from many clients...
      const tk = await t.call('POST', '/v1/uploads', decl(PNG), ip);
      await t.call('PUT', new URL(tk.body.url).pathname, PNG, ip);
      tickets.push(tk.body.uploadId);
    }
    const create = (uploadId: string) => t.call('POST', '/v1/verifications', { uploadId, clientRequestId: randomUUID(), query: QUERY }, '198.51.100.7'); // ...verified by one
    for (let i = 0; i < 10; i++) expect((await create(tickets[i]!)).status, `verification ${i + 1}`).toBe(202);
    expect((await create(tickets[10]!)).status).toBe(429);
    await t.queue.idle();
  });

  it('the 301st verification of the day is refused with 503 DAILY_CAPACITY_REACHED, and so is any new upload', { timeout: 60_000 }, async () => {
    const t = await setup({ rate: 'documented' });
    const ip = (i: number) => `10.1.${i >> 8}.${i & 255}`;
    const ready = async (i: number) => {
      const tk = await t.call('POST', '/v1/uploads', decl(PNG), ip(i));
      expect(tk.status, `upload ${i}`).toBe(201);
      await t.call('PUT', new URL(tk.body.url).pathname, PNG, ip(i));
      return tk.body.uploadId as string;
    };
    const create = (uploadId: string, i: number) => t.call('POST', '/v1/verifications', { uploadId, clientRequestId: randomUUID(), query: QUERY }, ip(i));
    for (let i = 1; i <= 299; i++) expect((await create(await ready(i), i)).status, `verification ${i}`).toBe(202);
    const last = await ready(300);
    const extra = await ready(301); // ticket taken while capacity remains
    expect((await create(last, 300)).status).toBe(202); // the 300th
    expect(await t.ops.getDaily(istDate(NOW))).toBe(300);
    const refused = await create(extra, 301);
    expect([refused.status, refused.body.error.code]).toEqual([503, 'DAILY_CAPACITY_REACHED']);
    const upload = await t.call('POST', '/v1/uploads', decl(PNG), ip(302));
    expect([upload.status, upload.body.error.code]).toEqual([503, 'DAILY_CAPACITY_REACHED']);
    expect(t.verifications.items.size).toBe(300); // the refused one was not kept
    expect(await t.ops.getDaily(istDate(NOW))).toBe(300);
    await t.queue.idle();
  });
});

describe('SEC-03 a file declared as PNG whose bytes are something else', () => {
  // The API never accepts a file name; a ".png" name reaches it only as the declared type image/png.
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, ...new TextEncoder().encode('notice.txt and more bytes')]);
  for (const [what, bytes] of [
    ['PDF bytes', makePdf([['Office of the District Magistrate, Lucknow']])],
    ['ZIP bytes', zip],
  ] as const) {
    it(`${what}: 415 UNSUPPORTED_FILE, nothing queued`, async () => {
      const t = await setup();
      const tk = await t.call('POST', '/v1/uploads', decl(bytes, 'image/png'));
      expect(tk.status).toBe(201);
      await t.call('PUT', new URL(tk.body.url).pathname, bytes);
      const r = await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query: QUERY });
      expect([r.status, r.body.error.code]).toEqual([415, 'UNSUPPORTED_FILE']);
      expect(t.verifications.items.size).toBe(0);
    });
  }
  it('a type outside the allow-list (ZIP declared as such) is refused at the ticket (400)', async () => {
    const t = await setup();
    expect((await t.call('POST', '/v1/uploads', decl(zip, 'application/zip'))).status).toBe(400);
  });
});

describe('SEC-04 uploads over 8 MiB', () => {
  it('exactly 8 MiB is accepted at the ticket; one byte more is 413; more bytes than declared is 413', async () => {
    const t = await setup();
    const at = (n: number) => t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: n, sha256: sha(PNG) } });
    expect((await at(8 * 1024 * 1024)).status).toBe(201);
    const over = await at(8 * 1024 * 1024 + 1);
    expect([over.status, over.body.error.code]).toEqual([413, 'FILE_TOO_LARGE']);
    const tk = await at(PNG.byteLength - 1);
    expect((await t.call('PUT', new URL(tk.body.url).pathname, PNG)).status).toBe(413);
  });
});

describe('SEC-07 guessing another verification id', () => {
  it('ids carry 128 random bits; a well-formed guess is 404 on every read and write', async () => {
    const t = await setup();
    const ids = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const c = await t.submit({ ip: `10.2.0.${i}` });
      ids.add(c.body.verificationId);
      // 16 random bytes in base64url: 22 characters.
      expect(c.body.verificationId).toMatch(/^ver_[A-Za-z0-9_-]{22}$/);
    }
    expect(ids.size).toBe(20);
    await t.queue.idle();
    const guess = `ver_${'A'.repeat(22)}`;
    for (const [m, p, b] of [
      ['GET', `/v1/verifications/${guess}`],
      ['GET', `/v1/verifications/${guess}/status`],
      ['GET', `/v1/verifications/${guess}/ocr`],
      ['GET', `/v1/verifications/${guess}/evidence`],
      ['GET', `/v1/verifications/${guess}/review`],
      ['POST', `/v1/verifications/${guess}/corrections`, { field: 'issueDate', value: '2026-12-17' }],
    ] as const) {
      const r = await t.call(m, p, b);
      expect([r.status, r.body.error.code], p).toEqual([404, 'NOT_FOUND']);
    }
  });
});

describe('SEC-08 error responses reveal nothing internal', () => {
  const LEAK = [/\n\s+at\s/, /\bat\s+\S+\s+\(/, /\.(ts|js|mjs)\b/, /node_modules/, /[A-Za-z]:\\/, /\/(home|Users|tmp|var)\//, /arn:aws/i, /dynamo/i, /\btable\b/i, /\bstack\b/i, /TypeError|ReferenceError|SyntaxError/, /SECRET-SENTINEL/, /ConditionFailed|StorageError/];

  function assertSafe(r: { status: number; headers: Record<string, string>; body: any }, label: string) {
    const text = JSON.stringify(r.body);
    for (const re of LEAK) expect(text, `${label}: ${re}`).not.toMatch(re);
    expect(Object.keys(r.body.error).sort(), label).toEqual(r.body.error.details ? ['code', 'details', 'message', 'requestId'] : ['code', 'message', 'requestId']);
    for (const d of r.body.error.details ?? []) expect(Object.keys(d).sort(), label).toEqual(['issue', 'path']);
    expect(r.body.error.requestId).toBe(r.headers['x-request-id']);
  }

  /** An order repository whose reads fail with an internal-looking error (as a database outage would). */
  class LeakyOrders extends MemoryOrderRepository {
    override async get(): Promise<never> {
      const e = new Error('ResourceNotFoundException: arn:aws:dynamodb:ap-south-1:123456789012:table/ksh-orders at C:\\srv\\app.ts SECRET-SENTINEL');
      throw e;
    }
  }

  // Admin-only codes (P1, deferred): no P0 route can produce them; their envelope is still checked.
  const ADMIN_ONLY = ['FORBIDDEN', 'ALREADY_EXISTS', 'REVISION_MISMATCH'];

  it('every P0 error code, produced by a real request, carries only code, message, requestId (and field paths)', async () => {
    const produced = new Map<string, { status: number; headers: Record<string, string>; body: any }>();
    const keep = (r: { status: number; headers: Record<string, string>; body: any }) => produced.set(r.body.error.code, r);

    const t = await setup({ rate: 1, env: { DAILY_VERIFICATION_CAP: '1' } });
    keep(await t.call('POST', '/v1/uploads', '{"original": SECRET-SENTINEL'));
    keep(await t.call('GET', `/v1/verifications/ver_${'b'.repeat(22)}`));
    keep(await t.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: 9e6, sha256: sha(PNG) } }, '10.3.0.1'));
    const tk = await t.call('POST', '/v1/uploads', decl(PNG, 'image/jpeg'), '10.3.0.2');
    await t.call('PUT', new URL(tk.body.url).pathname, PNG, '10.3.0.2');
    keep(await t.call('POST', '/v1/verifications', { uploadId: tk.body.uploadId, clientRequestId: randomUUID(), query: QUERY }, '10.3.0.2'));
    keep(await t.call('POST', '/v1/uploads', decl(PNG), '10.3.0.2')); // second upload from this client: 429
    const ok = await t.submit({ ip: '10.3.0.3' });
    keep(await t.call('GET', `/v1/verifications/${ok.body.verificationId}/ocr`)); // NOT_READY
    await t.queue.idle();
    keep(await t.call('POST', '/v1/uploads', decl(PNG), '10.3.0.4')); // cap of 1 used: 503
    t.flags.set({ pause: true });
    keep(await t.call('POST', '/v1/uploads', decl(PNG), '10.3.0.5'));

    const leaky = await createLocalApp({ config: loadConfig({ STAGE: 'dev' }), orders: new LeakyOrders(), reader: scriptedReader().reader, localUploadBase: 'http://127.0.0.1:1/local-uploads' });
    const internal = await leaky.app.handle({ method: 'GET', path: '/v1/orders/lko-dm-20261217-timing-01', query: new URLSearchParams(), body: null, ip: '127.0.0.1', requestId: randomUUID() });
    keep(internal as never);
    expect(internal.body).toEqual({ error: { code: 'INTERNAL', message: 'Something went wrong', requestId: internal.headers['x-request-id'] } });

    const expected = ERROR_CODES.filter((c) => !ADMIN_ONLY.includes(c)).sort();
    expect([...produced.keys()].sort()).toEqual(expected);
    for (const [code, r] of produced) assertSafe(r, code);
  });

  it('admin-only codes (deferred P1) use the same sanitised envelope', () => {
    for (const code of ADMIN_ONLY) assertSafe(errorResponse(403, code as never, 'Not allowed', '00000000-0000-4000-8000-000000000000') as never, code);
  });

  it('a failing worker stores a fixed failure message, not the error text', async () => {
    const t = await setup({ reader: { readPage: async () => ({ page: 1, widthPx: 1, heightPx: 1, lines: 'SECRET-SENTINEL' as never }) }, maxAttempts: 1 });
    const v = await t.verifyNow();
    expect(v.failure).toEqual({ code: 'INTERNAL', message: 'Processing failed', retryable: false });
    expect(JSON.stringify(v)).not.toMatch(/SECRET-SENTINEL/);
  });
});

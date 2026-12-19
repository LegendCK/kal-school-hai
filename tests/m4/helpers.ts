// M4 test helpers: the local app on in-memory adapters, a scripted page reader, and small HTTP-shaped calls.
// SYNTHETIC TEXT laid out like a real DM order and stating Fixture A's facts (as in tests/m3/exceptions-engine.test.ts).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OfficialOrder } from '@ksh/shared';
import { MemoryOrderRepository, StaticFlags, createLocalApp, loadConfig, readImageHeader, type LogEntry, type PageImageReader, type SourceLinker } from '@ksh/api';
import { ROOT, corpusOrders } from '../helpers.js';

export const NOW = new Date('2026-12-19T06:00:00.000Z');
export const PNG = new Uint8Array(readFileSync(join(ROOT, 'tests/m3/assets/fixture-b.en.png')));
export const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export const ORDER_LINES = (o: { date?: string | null; number?: string | null; time?: string } = {}) =>
  [
    'कार्यालय जिलाधिकारी, लखनऊ',
    o.number === null ? 'पत्रांक :' : `पत्रांक : ${o.number ?? '406/ओ0एस0डी0/2026'}`,
    o.date === null ? 'दिनांक :' : `दिनांक : ${o.date ?? '17.12.2026'}`,
    'आदेश',
    'जनपद लखनऊ में शीतलहर/घना कोहरा होने के कारण सभी विद्यालयों (समस्त बोर्ड से संचालित विद्यालय) के',
    `प्री-प्राइमरी से 12 तक की कक्षाओं का संचालन ${o.time ?? 'प्रातः 09:30 बजे के पश्चात ही'} प्रारम्भ`,
    'किया जाना सुनिश्चित करें।',
    'जिलाधिकारी, लखनऊ।',
  ];
export const PERMIT = (when: string) => `2. प्रधानाचार्य, Green Valley Public School, लखनऊ को ${when} प्रातः 08:00 बजे से विद्यालय संचालित करने की अनुमति दी जाती है।`;

/** A reader whose page text the test sets; `fail` makes the next reads throw (an unreadable page). */
export function scriptedReader(lines: string[] = ORDER_LINES(), confidence = 90) {
  const state = { lines, confidence, fail: false, calls: 0 };
  const reader: PageImageReader = {
    label: 'scripted test reader',
    async readPage(page, image) {
      state.calls++;
      if (state.fail) throw new Error('page could not be read');
      const h = readImageHeader(image)!;
      return {
        page,
        widthPx: h.widthPx,
        heightPx: h.heightPx,
        lines: state.lines.map((text, i) => ({ lineId: `p${page}-l${String(i + 1).padStart(2, '0')}`, text, confidence: state.confidence, bbox: null })),
      };
    },
  };
  return { reader, state };
}

export async function ordersRepo(orders: OfficialOrder[] = corpusOrders()) {
  const repo = new MemoryOrderRepository();
  for (const o of orders) await repo.put(o, 0, { stage: 'dev', now: '2026-12-18T00:00:00Z' });
  return repo;
}

export interface Setup {
  reader?: PageImageReader;
  orders?: OfficialOrder[];
  ratePerHour?: number;
  maxAttempts?: number;
  env?: Record<string, string>;
  now?: () => Date;
  /** 'documented' uses the API's own default (10 per hour); tests that do not probe the limit pass a high value. */
  rate?: number | 'documented';
  sourceLinker?: SourceLinker | null;
}

export async function setup(s: Setup = {}) {
  const scripted = scriptedReader();
  const config = loadConfig({ STAGE: 'dev', ...s.env });
  const flags = new StaticFlags();
  const logs: LogEntry[] = [];
  const local = await createLocalApp({
    flags,
    log: (e) => logs.push(e),
    ...(s.sourceLinker === undefined ? {} : { sourceLinker: s.sourceLinker }),
    config,
    orders: await ordersRepo(s.orders),
    reader: s.reader ?? scripted.reader,
    localUploadBase: 'http://127.0.0.1:1/local-uploads',
    clock: { now: s.now ?? (() => NOW) },
    ...(s.rate === 'documented' ? {} : { ratePerHour: s.rate ?? s.ratePerHour ?? 1000 }),
    ...(s.maxAttempts === undefined ? {} : { maxAttempts: s.maxAttempts }),
  });
  const call = async (method: string, path: string, body?: unknown, ip = '127.0.0.1') => {
    // Every response body must survive JSON (the transport always serialises it).
    const [p, qs] = path.split('?');
    const bytes = body === undefined ? null : body instanceof Uint8Array ? body : new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body));
    const r = await local.app.handle({ method, path: p!, query: new URLSearchParams(qs ?? ''), body: bytes, ip, requestId: randomUUID() });
    return r as { status: number; headers: Record<string, string>; body: any };
  };
  /** Ticket, upload, and the verification request; returns the create response. */
  const submit = async (opts: { file?: Uint8Array; contentType?: string; query?: Record<string, unknown>; clientRequestId?: string; ip?: string } = {}) => {
    const file = opts.file ?? PNG;
    const ip = opts.ip ?? '127.0.0.1';
    const t = await call('POST', '/v1/uploads', { original: { contentType: opts.contentType ?? 'image/png', sizeBytes: file.byteLength, sha256: sha(file) } }, ip);
    if (t.status !== 201) return t;
    const put = await call('PUT', new URL(t.body.url).pathname, file, ip);
    if (put.status !== 204) return put;
    return call('POST', '/v1/verifications', {
      uploadId: t.body.uploadId,
      clientRequestId: opts.clientRequestId ?? randomUUID(),
      query: { districtCode: 'UP-LKO', targetDate: '2026-12-19', classLevel: 5, schoolCategory: 'GOVERNMENT', ...opts.query },
    }, ip);
  };
  /** Submit and process to the end; returns the verification resource. */
  const verifyNow = async (opts: Parameters<typeof submit>[0] = {}) => {
    const c = await submit(opts);
    if (c.status !== 202) throw new Error(`create failed: ${c.status} ${JSON.stringify(c.body)}`);
    await local.queue.idle();
    return (await call('GET', `/v1/verifications/${c.body.verificationId}`)).body;
  };
  return { ...local, config, scripted, call, submit, verifyNow, flags, logs };
}

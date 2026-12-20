// Local dev server (M4): the full public API on in-memory adapters, loaded from corpus/orders, with Tesseract.js
// (eng+hin, local and free) reading uploaded pages. No AWS client is ever constructed and no paid OCR provider can be
// selected. Uploads go to a local endpoint that stands in for the S3 presigned POST. Binds to 127.0.0.1 only.
// Usage: npm run dev:server [-- --port 8787] [-- --upload-origin http://127.0.0.1:5173] [-- --no-demo-orders]
//        [-- --rate-per-hour 100]  (default 10, the API's documented limit; raise it locally for long demos)
// The synthetic demo orders in corpus/demo are loaded unless --no-demo-orders is given (they are labelled as such).
// With the web app: `npm run dev:server:web` (uploads go through the Vite dev server, same origin).
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_DOCUMENT_LIMITS, OfficialOrder } from '@ksh/shared';
import { MemoryOrderRepository, StaticFlags, TesseractReader, createLocalApp, errorResponse, loadConfig, type Config, type HttpResponse, type Logger, type PageImageReader } from '@ksh/api';

export interface DevApp {
  server: Server;
  orders: MemoryOrderRepository;
  config: Config;
  local: Awaited<ReturnType<typeof createLocalApp>>;
  /** Runtime flags; `flags.set({ pause: true })` stops new work while reads keep working. */
  flags: StaticFlags;
  /** Stops the server and the OCR worker. */
  close(): Promise<void>;
}

/**
 * Loads every corpus order into a fresh in-memory repository (schema-checked; a bad record stops start-up). With
 * `demo`, also the SYNTHETIC demo orders in corpus/demo (M6: they let the samples show SUPERSEDED locally). Each must
 * be marked `synthetic` with a `syn-` id, so it is labelled "Synthetic test order" and is never eligible on prod.
 */
export async function loadCorpus(root: string, stage: 'dev' | 'prod', now: string, opts: { demo?: boolean } = {}): Promise<MemoryOrderRepository> {
  const repo = new MemoryOrderRepository();
  const dirs = [join(root, 'corpus/orders'), ...(opts.demo ? [join(root, 'corpus/demo')] : [])];
  for (const dir of dirs) {
    const demo = dir.endsWith('demo');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const order = OfficialOrder.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (demo && !order.synthetic) throw new Error(`corpus/demo/${f} must be a synthetic order`);
      await repo.put(order, 0, { stage, now });
    }
  }
  return repo;
}

/** Request bodies are capped a little above the largest upload; anything bigger is cut off with 413. */
const MAX_BODY = DEFAULT_DOCUMENT_LIMITS.maxUploadBytes + 64 * 1024;

function readBody(req: IncomingMessage): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(n ? new Uint8Array(Buffer.concat(chunks)) : null));
    req.on('error', reject);
  });
}

/** One JSON line per entry on stdout (the entries carry operational metadata only; see Logger). */
const stdoutLog: Logger = (entry) => process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);

export async function startDevServer(opts: {
  root: string;
  port: number;
  env?: Record<string, string | undefined>;
  reader?: PageImageReader & { close?(): Promise<void> };
  log?: Logger;
  flags?: StaticFlags;
  /** Also load the SYNTHETIC demo orders in corpus/demo (default false; the command line turns it on). */
  demoOrders?: boolean;
  /** Checks per hour per address (default: the API's documented 10). Local use only: long demos and the e2e suite. */
  ratePerHour?: number;
  /**
   * Origin the upload URLs point at (default: this server). The web app's dev server passes its own origin so the
   * browser uploads same-origin and Vite forwards `/local-uploads` here. Local addresses only.
   */
  uploadOrigin?: string;
}): Promise<DevApp> {
  // Checked before anything starts, so a bad value never leaves a server running.
  const uploadOrigin = opts.uploadOrigin === undefined ? undefined : localOrigin(opts.uploadOrigin);
  // Memory adapters and the free local OCR provider, whatever the environment says.
  const config = loadConfig({ ...(opts.env ?? process.env), ADAPTERS: 'memory', OCR_PROVIDER: 'tesseract', OCR_PROVIDER_FALLBACK: 'none' });
  const orders = await loadCorpus(opts.root, config.STAGE, new Date().toISOString(), { demo: opts.demoOrders === true });
  const reader = opts.reader ?? new TesseractReader();
  // The app is built once the port is known (its upload URLs point back here); until then requests get 503.
  let local: DevApp['local'] | null = null;
  const server = createServer(async (req, res) => {
    const requestId = randomUUID();
    let r: HttpResponse;
    // Like the S3 bucket's CORS rule: the upload stand-in accepts cross-origin PUTs from local pages, so the web app
    // works with plain `npm run dev:server` as well as with `dev:server:web`. Only `/local-uploads`, never `/v1`.
    const cors = uploadCors(req.url, req.headers.origin);
    if (cors && req.method === 'OPTIONS') {
      res.writeHead(204, cors).end();
      return;
    }
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const body = await readBody(req).catch(() => 'too large' as const);
      if (body === 'too large') r = errorResponse(413, 'FILE_TOO_LARGE', 'The request is too large', requestId);
      else if (!local) r = errorResponse(503, 'INTERNAL', 'Starting', requestId);
      else r = await local.app.handle({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body, ip: req.socket.remoteAddress ?? 'unknown', requestId });
    } catch {
      r = errorResponse(500, 'INTERNAL', 'Something went wrong', requestId);
    }
    res.writeHead(r.status, cors ? { ...r.headers, ...cors } : r.headers).end(r.body === null ? undefined : JSON.stringify(r.body));
  });
  await new Promise<void>((resolve) => server.listen(opts.port, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const flags = opts.flags ?? new StaticFlags({ pause: (opts.env ?? process.env).KSH_PAUSE === '1' });
  const origin = uploadOrigin ?? `http://127.0.0.1:${port}`;
  const app = await createLocalApp({ config, orders, reader, localUploadBase: `${origin}/local-uploads`, flags, log: opts.log ?? stdoutLog, ...(opts.ratePerHour === undefined ? {} : { ratePerHour: opts.ratePerHour }) });
  local = app;
  return {
    server,
    orders,
    config,
    local: app,
    flags,
    async close() {
      await new Promise<void>((r) => server.close(() => r()));
      await app.queue.idle();
      await reader.close?.();
    },
  };
}

/** CORS headers for a `/local-uploads` request from a local http page; null for any other path or origin. */
export function uploadCors(path: string | undefined, origin: string | undefined): Record<string, string> | null {
  if (!path?.startsWith('/local-uploads/') || !origin) return null;
  try {
    if (localOrigin(origin) !== origin) return null;
  } catch {
    return null;
  }
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'PUT',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

/** `--rate-per-hour` value: a whole number from 1 to 10000; anything else is refused. */
export function parseRate(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!/^\d+$/.test(v) || n < 1 || n > 10_000) throw new Error(`--rate-per-hour must be a whole number from 1 to 10000, got ${v}`);
  return n;
}

/** An http origin on this machine (127.0.0.1 or localhost), without a trailing slash; anything else is refused. */
export function localOrigin(value: string): string {
  const u = new URL(value);
  if (u.protocol !== 'http:' || (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') || u.pathname !== '/' || u.search || u.hash) {
    throw new Error(`upload origin must be a local http origin, got ${value}`);
  }
  return u.origin;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const port = Number(arg('--port') ?? 8787);
  const uploadOrigin = arg('--upload-origin');
  const demoOrders = !process.argv.includes('--no-demo-orders');
  const ratePerHour = parseRate(arg('--rate-per-hour'));
  const app = await startDevServer({ root: join(import.meta.dirname, '..'), port, demoOrders, ...(ratePerHour ? { ratePerHour } : {}), ...(uploadOrigin ? { uploadOrigin } : {}) });
  const all = await app.orders.listByDistrict('UP-LKO');
  const syn = all.filter((s) => s.order.synthetic).length;
  console.log(`dev server on http://127.0.0.1:${port} (memory adapters, Tesseract.js OCR, ${all.length - syn} corpus orders${syn ? ` + ${syn} SYNTHETIC demo orders` : ''} loaded, ${ratePerHour ?? 10} checks per hour per address)`);
  const stop = () => void app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

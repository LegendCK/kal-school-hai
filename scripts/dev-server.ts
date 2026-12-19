// Local dev server (M4): the full public API on in-memory adapters, loaded from corpus/orders, with Tesseract.js
// (eng+hin, local and free) reading uploaded pages. No AWS client is ever constructed and no paid OCR provider can be
// selected. Uploads go to a local endpoint that stands in for the S3 presigned POST. Binds to 127.0.0.1 only.
// Usage: npm run dev:server [-- --port 8787]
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

/** Loads every corpus order into a fresh in-memory repository (schema-checked; a bad record stops start-up). */
export async function loadCorpus(root: string, stage: 'dev' | 'prod', now: string): Promise<MemoryOrderRepository> {
  const repo = new MemoryOrderRepository();
  const dir = join(root, 'corpus/orders');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const order = OfficialOrder.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
    await repo.put(order, 0, { stage, now });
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
}): Promise<DevApp> {
  // Memory adapters and the free local OCR provider, whatever the environment says.
  const config = loadConfig({ ...(opts.env ?? process.env), ADAPTERS: 'memory', OCR_PROVIDER: 'tesseract', OCR_PROVIDER_FALLBACK: 'none' });
  const orders = await loadCorpus(opts.root, config.STAGE, new Date().toISOString());
  const reader = opts.reader ?? new TesseractReader();
  // The app is built once the port is known (its upload URLs point back here); until then requests get 503.
  let local: DevApp['local'] | null = null;
  const server = createServer(async (req, res) => {
    const requestId = randomUUID();
    let r: HttpResponse;
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const body = await readBody(req).catch(() => 'too large' as const);
      if (body === 'too large') r = errorResponse(413, 'FILE_TOO_LARGE', 'The request is too large', requestId);
      else if (!local) r = errorResponse(503, 'INTERNAL', 'Starting', requestId);
      else r = await local.app.handle({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body, ip: req.socket.remoteAddress ?? 'unknown', requestId });
    } catch {
      r = errorResponse(500, 'INTERNAL', 'Something went wrong', requestId);
    }
    res.writeHead(r.status, r.headers).end(r.body === null ? undefined : JSON.stringify(r.body));
  });
  await new Promise<void>((resolve) => server.listen(opts.port, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const flags = opts.flags ?? new StaticFlags({ pause: (opts.env ?? process.env).KSH_PAUSE === '1' });
  const app = await createLocalApp({ config, orders, reader, localUploadBase: `http://127.0.0.1:${port}/local-uploads`, flags, log: opts.log ?? stdoutLog });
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const portArg = process.argv.indexOf('--port');
  const port = portArg > 0 ? Number(process.argv[portArg + 1]) : 8787;
  const app = await startDevServer({ root: join(import.meta.dirname, '..'), port });
  const n = (await app.orders.listByDistrict('UP-LKO')).length;
  console.log(`dev server on http://127.0.0.1:${port} (memory adapters, Tesseract.js OCR, ${n} corpus orders loaded)`);
  const stop = () => void app.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

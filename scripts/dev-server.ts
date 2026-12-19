// Local dev server skeleton (MASTER 6 step 5, ROADMAP M1): in-memory adapters loaded from corpus/orders, no AWS.
// Usage: npm run dev:server [-- --port 8787]. Serves /v1/health now; the remaining /v1/* routes arrive with the
// API handlers in M3/M4. Binds to 127.0.0.1 only.
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OfficialOrder } from '@ksh/shared';
import { MemoryOrderRepository, errorResponse, health, loadConfig, type Config, type HttpResponse } from '@ksh/api';

export interface DevApp {
  server: Server;
  orders: MemoryOrderRepository;
  config: Config;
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

export function route(method: string, path: string, config: Config, requestId: string): HttpResponse {
  if (path === '/v1/health') {
    return method === 'GET' ? health(config, `node-${process.version}`, requestId) : errorResponse(404, 'NOT_FOUND', 'Not found', requestId);
  }
  return errorResponse(404, 'NOT_FOUND', 'Not found', requestId);
}

export async function startDevServer(opts: { root: string; port: number; env?: Record<string, string | undefined> }): Promise<DevApp> {
  // Memory adapters and the free fixture provider: no AWS and no paid provider can be reached from here.
  const config = loadConfig({ ...(opts.env ?? process.env), ADAPTERS: 'memory', OCR_PROVIDER: 'fixture' });
  const orders = await loadCorpus(opts.root, config.STAGE, new Date().toISOString());
  const server = createServer((req, res) => {
    const requestId = randomUUID();
    let r: HttpResponse;
    try {
      r = route(req.method ?? 'GET', new URL(req.url ?? '/', 'http://localhost').pathname, config, requestId);
    } catch {
      r = errorResponse(500, 'INTERNAL', 'Something went wrong', requestId);
    }
    res.writeHead(r.status, r.headers).end(JSON.stringify(r.body));
  });
  await new Promise<void>((resolve) => server.listen(opts.port, '127.0.0.1', resolve));
  return { server, orders, config };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const portArg = process.argv.indexOf('--port');
  const port = portArg > 0 ? Number(process.argv[portArg + 1]) : 8787;
  const app = await startDevServer({ root: join(import.meta.dirname, '..'), port });
  const n = (await app.orders.listByDistrict('UP-LKO')).length;
  console.log(`dev server on http://127.0.0.1:${port} (memory adapters, ${n} corpus orders loaded)`);
}

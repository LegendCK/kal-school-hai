// Refuse to run the journeys unless the running API is Mode B and ready. Note where the process-function log ends,
// so teardown deletes only the checks this run created.
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { API, LAMBDA_LOG, MARK } from './shared.js';

export default async function setup() {
  let health: { deployment?: { adapters?: string } } | null = null;
  let ready: { status?: string } | null = null;
  try {
    health = (await (await fetch(`${API}/v1/health`)).json()) as { deployment?: { adapters?: string } };
    ready = (await (await fetch(`${API}/v1/ready`)).json()) as { status?: string };
  } catch {
    throw new Error('Mode B is not running: start it with npm run aws:start');
  }
  if (health?.deployment?.adapters !== 'sam-aws-data') throw new Error(`The API on ${API} is not Mode B (adapters ${health?.deployment?.adapters ?? 'unknown'})`);
  if (ready?.status !== 'ready') throw new Error('Mode B is not ready (GET /v1/ready)');
  if (!existsSync(LAMBDA_LOG)) throw new Error('The local Lambda log is missing: start Mode B with npm run aws:start');
  writeFileSync(MARK, JSON.stringify({ offset: statSync(LAMBDA_LOG).size }));
}

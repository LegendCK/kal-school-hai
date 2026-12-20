// Delete every check the Mode B run created (record, uploaded file and page images), through the app's own
// DELETE /v1/verifications/{id}. The IDs come from the process function's log lines written during this run.
import { closeSync, existsSync, openSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import { API, LAMBDA_LOG, MARK } from './shared.js';

export function verificationIds(log: string): string[] {
  return [...new Set([...log.matchAll(/"verificationId":"(ver_[A-Za-z0-9_-]{22})"/g)].map((m) => m[1]!))];
}

export default async function teardown() {
  if (!existsSync(MARK) || !existsSync(LAMBDA_LOG)) return;
  const { offset } = JSON.parse(readFileSync(MARK, 'utf8')) as { offset: number };
  const size = statSync(LAMBDA_LOG).size;
  const buf = Buffer.alloc(Math.max(0, size - offset));
  const fd = openSync(LAMBDA_LOG, 'r');
  try {
    readSync(fd, buf, 0, buf.length, offset);
  } finally {
    closeSync(fd);
  }
  const ids = verificationIds(buf.toString('utf8'));
  let deleted = 0;
  let gone = 0;
  for (const id of ids) {
    const r = await fetch(`${API}/v1/verifications/${id}`, { method: 'DELETE' });
    if (r.status === 204 || r.status === 200) deleted++;
    else if (r.status === 404) gone++; // already deleted by the journey itself (J-3)
    else console.log(`teardown: DELETE ${id} -> ${r.status}`);
  }
  console.log(`Mode B teardown: ${ids.length} checks found, ${deleted} deleted, ${gone} already gone`);
  rmSync(MARK, { force: true });
}

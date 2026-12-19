// Validates corpus/orders/*.json (BACKEND 7.1). Usage: npm run corpus:validate -- [--stage dev|prod]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ProvenanceSupplement, istDate, validateCorpus } from '@ksh/shared';

const root = join(import.meta.dirname, '..');
const stageArg = process.argv.indexOf('--stage');
const stage = (stageArg > 0 ? process.argv[stageArg + 1] : 'dev') as 'dev' | 'prod';
const dir = join(root, 'corpus/orders');
const records = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>);

const report = validateCorpus(records, { stage, today: istDate(new Date()) });

// Saved originals: when a fileKey is set the local copy must exist and match its SHA-256.
for (const r of records) {
  for (const s of (r.sources as { sourceId: string; fileKey: string | null; sha256: string | null }[]) ?? []) {
    if (!s.fileKey) continue;
    const p = join(root, 'corpus/sources', s.fileKey.replace(/^orders\//, ''));
    if (!existsSync(p)) report.issues.push({ orderId: String(r.orderId), level: 'error', message: `missing local file for ${s.fileKey}` });
    else if (createHash('sha256').update(readFileSync(p)).digest('hex') !== s.sha256) {
      report.issues.push({ orderId: String(r.orderId), level: 'error', message: `sha256 mismatch for ${s.fileKey}` });
    }
  }
}

// Provenance supplements (corpus/provenance/<orderId>.json): valid schema, a known order, verbatim citations.
const provDir = join(root, 'corpus/provenance');
const supplements = existsSync(provDir) ? readdirSync(provDir).filter((f) => f.endsWith('.json')) : [];
for (const f of supplements) {
  const parsed = ProvenanceSupplement.safeParse(JSON.parse(readFileSync(join(provDir, f), 'utf8')));
  if (!parsed.success) {
    report.issues.push({ orderId: f, level: 'error', message: `provenance supplement invalid: ${parsed.error.issues.map((i) => i.message).join('; ')}` });
    continue;
  }
  const sup = parsed.data;
  if (`${sup.orderId}.json` !== f || !records.some((r) => r.orderId === sup.orderId)) {
    report.issues.push({ orderId: sup.orderId, level: 'error', message: `provenance supplement ${f} names no order in the corpus` });
  }
  for (const e of sup.entries) {
    for (const c of e.citations) {
      const p = join(root, c.doc);
      if (!existsSync(p) || !readFileSync(p, 'utf8').includes(c.quote)) {
        report.issues.push({ orderId: sup.orderId, level: 'error', message: `provenance ${e.field}: quote not found in ${c.doc}` });
      }
    }
    if (e.status === 'UNKNOWN') report.issues.push({ orderId: sup.orderId, level: 'warning', message: `provenance ${e.field} is UNKNOWN: ${e.limitation}` });
  }
}

for (const i of report.issues) console.log(`${i.level.toUpperCase()} ${i.orderId}: ${i.message}`);
console.log(`\nEligibility report (stage ${stage}):`);
for (const e of report.eligibility) console.log(`  ${e.eligible ? 'ELIGIBLE  ' : 'NOT ELIGIBLE'} ${e.orderId}${e.problems.length ? ` (${e.problems.join('; ')})` : ''}`);
const errors = report.issues.filter((i) => i.level === 'error').length;
console.log(`\n${records.length} orders, ${supplements.length} provenance supplements, ${errors} errors, ${report.issues.length - errors} warnings`);
process.exit(errors ? 1 : 0);

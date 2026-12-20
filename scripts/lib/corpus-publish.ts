// corpus:publish core (BACKEND 7.2): plan, then (only when asked) apply. No AWS client is built here: the CLI
// (scripts/corpus-publish.ts) passes a target and a writer, and tests pass mocks.
//
// Idempotent by construction: an order is written only when its contentHash differs from the stored CURRENT item,
// a saved original only when the stored object's sha256 differs, and index metadata only when its content changes
// (counts, a written order or file in that district) or the operator asks with --refresh-index (indexedAt records a
// successful official-corpus review/revalidation, not a routine run). A second publish of
// unchanged inputs therefore plans zero writes. Nothing is ever deleted: an order is retired with status WITHDRAWN.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { OfficialOrder, isVerdictEligible, validateCorpus, type IndexMeta } from '@ksh/shared';
import { contentHash } from '@ksh/api';

export type Stage = 'dev' | 'prod';

export interface CorpusInput {
  orders: OfficialOrder[];
  /** Saved originals by corpus key (`orders/...`), with their verified SHA-256. */
  files: Map<string, { bytes: Uint8Array; sha256: string }>;
}

/** Read-only view of the deployed state. */
export interface PublishTarget {
  getOrder(orderId: string): Promise<{ revision: number; contentHash: string } | null>;
  getSourceSha256(key: string): Promise<string | null>;
  getIndexMeta(districtCode: string): Promise<IndexMeta | null>;
}

export interface PublishWriter {
  putSource(key: string, bytes: Uint8Array, sha256: string): Promise<void>;
  /** REV#n + CURRENT in one transaction, conditioned on expectedRevision (the existing repository's put). */
  putOrder(order: OfficialOrder, expectedRevision: number): Promise<{ revision: number; changed: boolean }>;
  audit(record: { actorArn: string; action: string; targetType: string; targetId: string; beforeHash: string | null; afterHash: string | null; requestId: string; at: string }): Promise<void>;
  putIndexMeta(districtCode: string, meta: IndexMeta & { publishedBy: string }): Promise<void>;
}

export type PlanStep =
  | { kind: 'source'; key: string; sha256: string; before: string | null }
  | { kind: 'order'; orderId: string; districtCode: string; fromRevision: number; toRevision: number; beforeHash: string | null; afterHash: string }
  | { kind: 'index'; districtCode: string; meta: IndexMeta; reason: string };

export interface PublishPlan {
  stage: Stage;
  steps: PlanStep[];
  unchanged: { orders: string[]; sources: string[]; districts: string[] };
  /** DynamoDB items and S3 objects the plan would write (order steps write REV#, CURRENT and one audit item). */
  writes: { dynamodbItems: number; s3Objects: number };
}

export class CorpusInvalid extends Error {}

/** Reads corpus/orders and the saved originals, and applies the shared write-time validation. */
export function readCorpus(root: string, stage: Stage, today: string, opts: { demo?: boolean } = {}): CorpusInput {
  if (opts.demo && stage !== 'dev') throw new CorpusInvalid('the SYNTHETIC demo orders are published to dev only');
  const read = (dir: string) =>
    readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown);
  // Demo orders (corpus/demo) are SYNTHETIC; validateCorpus requires their syn- ids and refuses them on prod.
  const raw = [...read(join(root, 'corpus', 'orders')), ...(opts.demo ? read(join(root, 'corpus', 'demo')) : [])];
  return checkCorpus(raw, stage, today, (key) => {
    const p = join(root, 'corpus', 'sources', key.replace(/^orders\//, ''));
    return existsSync(p) ? new Uint8Array(readFileSync(p)) : null;
  });
}

/** Schema, relations, eligibility and stage rules incl. no synthetic records on prod (validateCorpus), plus every saved original's presence and SHA-256. */
export function checkCorpus(raw: unknown[], stage: Stage, today: string, readFile: (key: string) => Uint8Array | null): CorpusInput {
  const report = validateCorpus(raw, { stage, today });
  const errors = report.issues.filter((i) => i.level === 'error').map((i) => `${i.orderId}: ${i.message}`);
  const orders = errors.length ? [] : raw.map((r) => OfficialOrder.parse(r));
  const files = new Map<string, { bytes: Uint8Array; sha256: string }>();
  for (const o of orders) {
    for (const s of o.sources) {
      if (!s.fileKey) continue;
      const bytes = readFile(s.fileKey);
      if (!bytes) errors.push(`${o.orderId}: missing local file for ${s.fileKey}`);
      else {
        const sha = createHash('sha256').update(bytes).digest('hex');
        if (sha !== s.sha256) errors.push(`${o.orderId}: sha256 mismatch for ${s.fileKey}`);
        else files.set(s.fileKey, { bytes, sha256: sha });
      }
    }
  }
  if (errors.length) throw new CorpusInvalid(`corpus is not publishable:\n  ${errors.join('\n  ')}`);
  return { orders, files };
}

export async function planPublish(input: CorpusInput, target: PublishTarget, opts: { stage: Stage; now: string; corpusRevision: string; refreshIndex?: boolean }): Promise<PublishPlan> {
  const steps: PlanStep[] = [];
  const unchanged: PublishPlan['unchanged'] = { orders: [], sources: [], districts: [] };
  const touched = new Set<string>();

  for (const [key, f] of [...input.files].sort(([a], [b]) => a.localeCompare(b))) {
    const before = await target.getSourceSha256(key);
    if (before === f.sha256) unchanged.sources.push(key);
    else {
      steps.push({ kind: 'source', key, sha256: f.sha256, before });
      for (const o of input.orders) if (o.sources.some((s) => s.fileKey === key)) touched.add(o.districtCode);
    }
  }

  for (const o of [...input.orders].sort((a, b) => a.orderId.localeCompare(b.orderId))) {
    const current = await target.getOrder(o.orderId);
    const afterHash = contentHash(o);
    if (current?.contentHash === afterHash) {
      unchanged.orders.push(o.orderId);
      continue;
    }
    const fromRevision = current?.revision ?? 0;
    steps.push({ kind: 'order', orderId: o.orderId, districtCode: o.districtCode, fromRevision, toRevision: fromRevision + 1, beforeHash: current?.contentHash ?? null, afterHash });
    touched.add(o.districtCode);
  }

  for (const d of [...new Set(input.orders.map((o) => o.districtCode))].sort()) {
    const inDistrict = input.orders.filter((o) => o.districtCode === d);
    const counts = { orderCount: inDistrict.length, verdictEligibleCount: inDistrict.filter((o) => isVerdictEligible(o, { stage: opts.stage })).length };
    const stored = await target.getIndexMeta(d);
    const reason = !stored
      ? 'no index metadata yet'
      : touched.has(d)
        ? 'orders or saved files changed'
        : stored.orderCount !== counts.orderCount || stored.verdictEligibleCount !== counts.verdictEligibleCount
          ? 'counts differ'
          : opts.refreshIndex
            ? '--refresh-index'
            : null;
    if (reason) steps.push({ kind: 'index', districtCode: d, meta: { indexedAt: opts.now, ...counts, corpusRevision: opts.corpusRevision }, reason });
    else unchanged.districts.push(d);
  }

  const orderSteps = steps.filter((s) => s.kind === 'order').length;
  return {
    stage: opts.stage,
    steps,
    unchanged,
    writes: { dynamodbItems: orderSteps * 3 + steps.filter((s) => s.kind === 'index').length, s3Objects: steps.filter((s) => s.kind === 'source').length },
  };
}

/** Applies a plan in a safe order: saved files, then orders (each with its audit item), then index metadata. */
export async function applyPlan(plan: PublishPlan, input: CorpusInput, writer: PublishWriter, opts: { actor: string; runId: string; now: string }): Promise<{ applied: number }> {
  let applied = 0;
  let n = 0;
  for (const s of plan.steps.filter((x) => x.kind === 'source')) {
    const f = input.files.get(s.key);
    if (!f || f.sha256 !== s.sha256) throw new CorpusInvalid(`saved file ${s.key} changed since the plan`);
    await writer.putSource(s.key, f.bytes, f.sha256);
    applied++;
  }
  for (const s of plan.steps.filter((x) => x.kind === 'order')) {
    const order = input.orders.find((o) => o.orderId === s.orderId);
    if (!order || contentHash(order) !== s.afterHash) throw new CorpusInvalid(`order ${s.orderId} changed since the plan`);
    const r = await writer.putOrder(order, s.fromRevision);
    if (!r.changed || r.revision !== s.toRevision) throw new CorpusInvalid(`order ${s.orderId}: stored state changed since the plan; re-run the plan`);
    await writer.audit({ actorArn: opts.actor, action: 'CORPUS_PUBLISH', targetType: 'ORDER', targetId: s.orderId, beforeHash: s.beforeHash, afterHash: s.afterHash, requestId: `${opts.runId}-${++n}`, at: opts.now });
    applied++;
  }
  for (const s of plan.steps.filter((x) => x.kind === 'index')) {
    await writer.putIndexMeta(s.districtCode, { ...s.meta, publishedBy: opts.actor });
    applied++;
  }
  return { applied };
}

/** A target with nothing deployed: --offline plans every record as new without contacting AWS. */
export const emptyTarget: PublishTarget = {
  getOrder: async () => null,
  getSourceSha256: async () => null,
  getIndexMeta: async () => null,
};

export function formatPlan(plan: PublishPlan): string {
  const lines = [`corpus:publish plan (stage ${plan.stage})`];
  for (const s of plan.steps) {
    if (s.kind === 'source') lines.push(`  PUT  s3 ${s.key} (sha256 ${s.sha256.slice(0, 12)}…${s.before ? ', replaces a different copy' : ', new'})`);
    if (s.kind === 'order') lines.push(`  PUT  order ${s.orderId} revision ${s.fromRevision} -> ${s.toRevision} (${s.beforeHash ? 'content changed' : 'new'})`);
    if (s.kind === 'index') lines.push(`  PUT  index ${s.districtCode}: ${s.meta.orderCount} orders, ${s.meta.verdictEligibleCount} verdict-eligible (${s.reason})`);
  }
  lines.push(`  unchanged: ${plan.unchanged.orders.length} orders, ${plan.unchanged.sources.length} saved files, ${plan.unchanged.districts.length} index entries`);
  lines.push(`  writes planned: ${plan.writes.dynamodbItems} DynamoDB items, ${plan.writes.s3Objects} S3 objects`);
  return lines.join('\n');
}

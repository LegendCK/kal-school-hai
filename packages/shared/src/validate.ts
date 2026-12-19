import { eligibilityProblems } from './eligibility.js';
import { addDays } from './dates.js';
import { OfficialOrder } from './schemas.js';

export interface ValidationIssue {
  orderId: string;
  level: 'error' | 'warning';
  message: string;
}

export interface CorpusReport {
  issues: ValidationIssue[];
  eligibility: { orderId: string; eligible: boolean; problems: string[] }[];
}

/**
 * Write-time validation (DATABASE 4.4), shared by scripts/corpus-validate.ts and the admin API.
 * File existence and SHA-256 checks need I/O and are done by the caller.
 */
export function validateCorpus(records: unknown[], opts: { stage: 'dev' | 'prod' | 'test'; today: string }): CorpusReport {
  const issues: ValidationIssue[] = [];
  const orders: OfficialOrder[] = [];
  for (const raw of records) {
    const id = (raw as { orderId?: string })?.orderId ?? '(no orderId)';
    const p = OfficialOrder.safeParse(raw);
    if (!p.success) {
      for (const i of p.error.issues) issues.push({ orderId: id, level: 'error', message: `${i.path.join('.')}: ${i.message}` });
      continue;
    }
    orders.push(p.data);
  }
  const byId = new Map<string, OfficialOrder>();
  for (const o of orders) {
    if (byId.has(o.orderId)) issues.push({ orderId: o.orderId, level: 'error', message: 'duplicate orderId' });
    byId.set(o.orderId, o);
  }
  for (const o of orders) {
    const err = (message: string) => issues.push({ orderId: o.orderId, level: 'error', message });
    const warn = (message: string) => issues.push({ orderId: o.orderId, level: 'warning', message });
    if (o.issueDate > addDays(opts.today, 1)) err('issueDate is after today + 1 day');
    if (o.synthetic && opts.stage === 'prod') err('synthetic records are refused on prod');
    if (o.evidenceTier === 'ORIGINAL_FILE') {
      const verified = o.sources.filter((s) => s.verification);
      if (!verified.length) err('ORIGINAL_FILE needs a source with verification');
      const preverified = verified.some((s) => s.verification?.method === 'OWNER_PREVERIFIED_FIXTURE');
      for (const c of o.clauses) if (!c.sourceQuote && !preverified) err(`clause ${c.clauseId}: sourceQuote is required unless OWNER_PREVERIFIED_FIXTURE`);
    }
    for (const s of o.sources) if (s.fileKey && !s.sha256) err(`source ${s.sourceId}: fileKey requires sha256`);
    for (const r of o.relations) {
      const t = byId.get(r.targetOrderId);
      if (!t) {
        err(`relation ${r.relationId}: target ${r.targetOrderId} does not exist`);
        continue;
      }
      if (t.districtCode !== o.districtCode) err(`relation ${r.relationId}: target is in another district`);
      if (t.issueDate > o.issueDate) err(`relation ${r.relationId}: target is newer than the acting order`);
      const start = (x: OfficialOrder) => x.clauses.map((c) => c.effectiveFrom ?? x.issueDate).sort()[0]!;
      const end = (x: OfficialOrder) => (x.clauses.some((c) => c.effectiveTo === null) ? '9999-12-31' : x.clauses.map((c) => c.effectiveTo!).sort().at(-1)!);
      if (end(t) < start(o) && r.type !== 'EXTENDS') warn(`relation ${r.relationId}: periods do not overlap, so it can never shadow anything (R-3)`);
    }
    const dup = orders.find((x) => x !== o && x.issuer.authorityId === o.issuer.authorityId && x.issueDate === o.issueDate && x.orderNumber && x.orderNumber === o.orderNumber);
    if (dup) warn(`same authority, issue date and number as ${dup.orderId}`);
  }
  // Cycles in the relation graph.
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string): boolean => {
    if (done.has(id)) return false;
    if (visiting.has(id)) return true;
    visiting.add(id);
    const cyc = (byId.get(id)?.relations ?? []).some((r) => visit(r.targetOrderId));
    visiting.delete(id);
    done.add(id);
    return cyc;
  };
  for (const o of orders) if (visit(o.orderId)) issues.push({ orderId: o.orderId, level: 'error', message: 'relation cycle' });

  return {
    issues,
    eligibility: orders.map((o) => {
      const problems = eligibilityProblems(o, { stage: opts.stage });
      return { orderId: o.orderId, eligible: problems.length === 0, problems };
    }),
  };
}

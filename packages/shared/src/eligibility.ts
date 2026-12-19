import type { OfficialOrder } from './schemas.js';

export interface EligibilityOptions {
  stage?: 'dev' | 'prod' | 'test';
}

/**
 * TD-15 / DATABASE 4.2: an order may drive MATCH, CONFLICT or SUPERSEDED only when
 * status=ACTIVE, evidenceTier=ORIGINAL_FILE, a named human opened the original
 * (a source carries `verification`), it was reviewed (two-person rule, or the owner
 * pre-verification used for Fixtures A and B), no clause date status is UNKNOWN,
 * and it is not a synthetic record on the prod stage.
 */
export function eligibilityProblems(order: OfficialOrder, opts: EligibilityOptions = {}): string[] {
  const problems: string[] = [];
  if (order.status !== 'ACTIVE') problems.push('status is not ACTIVE');
  if (order.evidenceTier !== 'ORIGINAL_FILE') problems.push(`evidenceTier ${order.evidenceTier} is not ORIGINAL_FILE`);
  const verified = order.sources.filter((s) => s.verification);
  if (verified.length === 0) problems.push('no source records that a named human opened the original');
  const ownerPreverified = verified.some((s) => s.verification?.method === 'OWNER_PREVERIFIED_FIXTURE');
  if (order.curation.reviewedBy === null) problems.push('not reviewed');
  else if (!ownerPreverified && order.curation.reviewedBy === order.curation.enteredBy) {
    problems.push('two-person rule: reviewedBy equals enteredBy');
  }
  if (order.clauses.some((c) => c.effectiveFromStatus === 'UNKNOWN' || c.effectiveToStatus === 'UNKNOWN')) {
    problems.push('a clause date status is UNKNOWN');
  }
  if (order.synthetic && opts.stage === 'prod') problems.push('synthetic record on prod');
  return problems;
}

export function isVerdictEligible(order: OfficialOrder, opts: EligibilityOptions = {}): boolean {
  return eligibilityProblems(order, opts).length === 0;
}

/** N-7 normalisation of a FULL order number; PARTIAL and absent numbers are never normalised (N-10). */
export function normalizeOrderNumber(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, '').replace(/[^\p{L}\p{N}/-]/gu, '');
}

export function orderNumberNormalized(order: OfficialOrder): string | null {
  return order.orderNumberStatus === 'FULL' && order.orderNumber ? normalizeOrderNumber(order.orderNumber) : null;
}

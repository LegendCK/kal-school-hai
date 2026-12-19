import { isVerdictEligible, type Clause, type OfficialOrder, type Query, type Relation, type WarningCode } from '@ksh/shared';

export type ClauseApplicability = 'APPLIES' | 'NOT_CLASS' | 'NOT_CATEGORY' | 'SCHOOL_TYPE_NEEDED';

/** R-1 for one clause. */
export function clauseApplicability(c: Clause, q: Pick<Query, 'classLevel' | 'schoolCategory'>): ClauseApplicability {
  if (q.classLevel < c.classRange.lo || q.classLevel > c.classRange.hi) return 'NOT_CLASS';
  if (c.schoolCategories.length === 1 && c.schoolCategories[0] === 'ALL') return 'APPLIES';
  if (q.schoolCategory === 'NOT_SURE') return 'SCHOOL_TYPE_NEEDED';
  return (c.schoolCategories as string[]).includes(q.schoolCategory) ? 'APPLIES' : 'NOT_CATEGORY';
}

/** R-2 / R-9: windows are inclusive on both ends; a missing start is the issue date; a missing end is open (R-8). */
export function clauseInForce(o: OfficialOrder, c: Clause, d: string): boolean {
  const start = c.effectiveFrom ?? o.issueDate;
  return start <= d && (c.effectiveTo === null || d <= c.effectiveTo);
}

export interface Shadow {
  by: OfficialOrder;
  relation: Relation;
  /** The acting clause (null for REVOKES, which needs no replacement clause). */
  clause: Clause | null;
}

export interface ClauseRef {
  order: OfficialOrder;
  clause: Clause;
}

function relationScopeContains(r: Relation, classLevel: number, d: string): boolean {
  const s = r.scope;
  if (!s) return true;
  if (s.classRange && (classLevel < s.classRange.lo || classLevel > s.classRange.hi)) return false;
  if (s.from && d < s.from) return false;
  if (s.to && d > s.to) return false;
  return true;
}

const byIssue = (a: OfficialOrder, b: OfficialOrder) => (a.issueDate === b.issueDate ? a.orderId.localeCompare(b.orderId) : a.issueDate.localeCompare(b.issueDate));

export function sortOrders(orders: OfficialOrder[]): OfficialOrder[] {
  return [...orders].sort(byIssue);
}

function actingClause(o2: OfficialOrder, q: Query, d: string): Clause | null {
  for (const c2 of o2.clauses) {
    const a = clauseApplicability(c2, q);
    if ((a === 'APPLIES' || a === 'SCHOOL_TYPE_NEEDED') && clauseInForce(o2, c2, d)) return c2;
  }
  return null;
}

/**
 * R-3: an in-force clause of `o` is shadowed when an eligible order records a SUPERSEDES / AMENDS / REVOKES
 * relation targeting `o` whose scope contains (class, d) and whose own applicable clause is in force on d
 * (REVOKES: its issue date is on or before d). A clause that is not in force cannot be shadowed, so a relation
 * between orders with disjoint periods never changes a verdict (R-10, FX-R02).
 */
export function findShadow(o: OfficialOrder, c: Clause, q: Query, d: string, eligible: OfficialOrder[]): Shadow | null {
  const inForce = clauseInForce(o, c, d);
  for (const o2 of sortOrders(eligible)) {
    if (o2.orderId === o.orderId) continue;
    for (const r of o2.relations) {
      if (r.targetOrderId !== o.orderId || !relationScopeContains(r, q.classLevel, d)) continue;
      if (r.type === 'EXTENDS') {
        // R-4: only past the target's own end date.
        if (!inForce && c.effectiveTo !== null && d > c.effectiveTo) {
          const c2 = actingClause(o2, q, d);
          if (c2) return { by: o2, relation: r, clause: c2 };
        }
        continue;
      }
      if (!inForce) continue;
      if (r.type === 'REVOKES') {
        if (o2.issueDate <= d) return { by: o2, relation: r, clause: null };
        continue;
      }
      const c2 = actingClause(o2, q, d);
      if (c2) return { by: o2, relation: r, clause: c2 };
    }
  }
  return null;
}

/** Follows shadowing chains to the governing order (R-3 "chains are followed"). Cycles stop the walk. */
export function followChain(start: Shadow, q: Query, d: string, eligible: OfficialOrder[]): Shadow {
  let cur = start;
  const seen = new Set<string>([cur.by.orderId]);
  while (cur.clause) {
    const next = findShadow(cur.by, cur.clause, q, d, eligible);
    if (!next || seen.has(next.by.orderId)) break;
    seen.add(next.by.orderId);
    cur = next;
  }
  return cur;
}

export type OrderOutcome =
  | { kind: 'GOVERNING'; clauses: Clause[] }
  | { kind: 'SUPERSEDED'; clauses: Clause[]; shadow: Shadow; governing: Shadow }
  | { kind: 'NOT_IN_FORCE'; clauses: Clause[] }
  | { kind: 'NOT_APPLICABLE_CLASS' }
  | { kind: 'NOT_APPLICABLE_SCHOOL_CATEGORY'; covering: Clause[] }
  | { kind: 'SCHOOL_TYPE_NEEDED'; covering: Clause[] };

/** R-1, R-2, R-3, R-4, R-5 for one order and one query. */
export function evaluateOrder(o: OfficialOrder, q: Query, eligible: OfficialOrder[]): OrderOutcome {
  const d = q.targetDate;
  const covering = o.clauses.filter((c) => clauseApplicability(c, q) !== 'NOT_CLASS');
  if (covering.length === 0) return { kind: 'NOT_APPLICABLE_CLASS' };
  if (covering.some((c) => clauseApplicability(c, q) === 'SCHOOL_TYPE_NEEDED')) return { kind: 'SCHOOL_TYPE_NEEDED', covering };
  const applicable = covering.filter((c) => clauseApplicability(c, q) === 'APPLIES');
  if (applicable.length === 0) return { kind: 'NOT_APPLICABLE_SCHOOL_CATEGORY', covering };
  const governing: Clause[] = [];
  let superseded: { clause: Clause; shadow: Shadow } | null = null;
  for (const c of applicable) {
    const shadow = findShadow(o, c, q, d, eligible);
    if (shadow) {
      superseded ??= { clause: c, shadow };
      continue;
    }
    if (clauseInForce(o, c, d)) governing.push(c);
  }
  if (governing.length) return { kind: 'GOVERNING', clauses: governing };
  if (superseded) {
    // R-3 needs an acting clause applicable to the query (6.7: scope ∩ actingClauseScope). A successor that covers
    // only some school types is not known to apply when the type is NOT_SURE, so the answer needs the type (G-10).
    const acting = superseded.shadow.clause;
    if (acting && clauseApplicability(acting, q) === 'SCHOOL_TYPE_NEEDED') return { kind: 'SCHOOL_TYPE_NEEDED', covering };
    return { kind: 'SUPERSEDED', clauses: [superseded.clause], shadow: superseded.shadow, governing: followChain(superseded.shadow, q, d, eligible) };
  }
  return { kind: 'NOT_IN_FORCE', clauses: applicable };
}

export interface GoverningResult {
  governing: { orderId: string; clauseId: string }[];
  /** In-force clauses that need the school type before they can be called governing (G-10). */
  schoolTypeNeeded: { orderId: string; clauseId: string }[];
  warnings: WarningCode[];
  outcomes: Record<string, OrderOutcome['kind']>;
}

export interface GoverningOptions {
  stage?: 'dev' | 'prod' | 'test';
}

export function eligibleOrders(orders: OfficialOrder[], opts: GoverningOptions = {}): OfficialOrder[] {
  return sortOrders(orders.filter((o) => isVerdictEligible(o, opts)));
}

/** R-6: G(Q) = all unshadowed, in-force, applicable clauses of eligible orders. Sorted by issue date; never ranked. */
export function findGoverningClauses(index: { orders: OfficialOrder[] }, q: Query, opts: GoverningOptions = {}): GoverningResult {
  const eligible = eligibleOrders(index.orders, opts);
  const governing: ClauseRef[] = [];
  const schoolTypeNeeded: { orderId: string; clauseId: string }[] = [];
  const outcomes: Record<string, OrderOutcome['kind']> = {};
  for (const o of eligible) {
    const out = evaluateOrder(o, q, eligible);
    outcomes[o.orderId] = out.kind;
    if (out.kind === 'GOVERNING') for (const c of out.clauses) governing.push({ order: o, clause: c });
    if (out.kind === 'SCHOOL_TYPE_NEEDED') {
      for (const c of out.covering) {
        if (clauseInForce(o, c, q.targetDate) && !findShadow(o, c, q, q.targetDate, eligible)) {
          schoolTypeNeeded.push({ orderId: o.orderId, clauseId: c.clauseId });
        }
      }
    }
  }
  return {
    governing: governing.map((g) => ({ orderId: g.order.orderId, clauseId: g.clause.clauseId })),
    schoolTypeNeeded,
    warnings: governingWarnings(governing),
    outcomes,
  };
}

export function governingClauseRefs(index: { orders: OfficialOrder[] }, q: Query, opts: GoverningOptions = {}): ClauseRef[] {
  const eligible = eligibleOrders(index.orders, opts);
  const out: ClauseRef[] = [];
  for (const o of eligible) {
    const r = evaluateOrder(o, q, eligible);
    if (r.kind === 'GOVERNING') for (const c of r.clauses) out.push({ order: o, clause: c });
  }
  return out;
}

const sameTime = (a: Clause['schoolStart'], b: Clause['schoolStart']) => (a?.op ?? null) === (b?.op ?? null) && (a?.time ?? null) === (b?.time ?? null);

export function governingWarnings(g: ClauseRef[]): WarningCode[] {
  const w = new Set<WarningCode>();
  const authorities = new Set(g.map((x) => x.order.issuer.authorityId));
  if (authorities.size > 1) w.add('W_CONTESTED_AUTHORITIES');
  for (let i = 0; i < g.length; i++) {
    for (let j = i + 1; j < g.length; j++) {
      const a = g[i]!.clause;
      const b = g[j]!.clause;
      if (a.instructionType !== b.instructionType || !sameTime(a.schoolStart, b.schoolStart) || !sameTime(a.schoolEnd, b.schoolEnd)) {
        w.add('W_CONTESTED_AUTHORITIES');
      }
    }
  }
  for (const { clause } of g) {
    if (clause.effectiveToStatus === 'NOT_STATED') w.add('W_OPEN_ENDED_NO_END_DATE');
    if (clause.effectiveFromStatus === 'NOT_STATED') w.add('W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE');
    if (clause.boards.coverage === 'SPECIFIED') w.add('W_BOARD_SCOPE_NOT_CHECKED');
  }
  return [...w];
}

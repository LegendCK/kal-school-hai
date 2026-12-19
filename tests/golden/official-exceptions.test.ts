// Exceptions recorded on official corpus orders (M4, owner decision 19 Dec 2026): rule E-2. A curated exception of a
// matched clause that may cover the parent's school type gives REVIEW_REQUIRED (REVIEW_EXCEPTION_UNRESOLVED) unless its
// mapped categories exclude the selected type. It never produces CONFLICT, SUPERSEDED or NOT_APPLICABLE, and it is
// consulted only when the outcome would be MATCH. Fixture B's existing results (FX-S01..S06) are unchanged.
import { describe, expect, it } from 'vitest';
import type { ClauseException, OfficialOrder } from '@ksh/shared';
import { A, A_ID, B, q, run, uploadFrom } from '../helpers.js';

const withException = (o: OfficialOrder, e: Partial<ClauseException>): OfficialOrder => ({
  ...o,
  clauses: o.clauses.map((c) => ({
    ...c,
    exceptions: [{ exceptionId: 'e9', subject: 'TIMING', effect: 'NOT_COVERED_BY_THIS_CLAUSE', schoolLabel: null, mappedCategories: [], text: 'Curated exception text.', ...e }],
  })),
});
const runA = (a: OfficialOrder, cat: 'GOVERNMENT' | 'AIDED' | 'PRIVATE_RECOGNISED' | 'NOT_SURE') => run(uploadFrom(A()), q(5, cat, '2026-12-19'), { orders: [a, B()] });

describe('E-2: exceptions recorded on the matched official order', () => {
  it('a curated exception mapped to the parent\'s school type: REVIEW_REQUIRED, matched order kept', () => {
    const r = runA(withException(A(), { mappedCategories: ['GOVERNMENT'], schoolLabel: 'PARISHADIYA' }), 'GOVERNMENT');
    expect(r.verdict).toBe('REVIEW_REQUIRED');
    expect(r.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
    expect(r.matchedOrderId).toBe(A_ID);
    expect(r.evidence.some((e) => e.kind === 'OFFICIAL_ORDER_FIELD' && e.ref.field === 'exceptions' && e.ref.exceptionId === 'e9')).toBe(true);
    expect(r.exceptionNotes.map((n) => n.exceptionId)).toEqual(['e9']);
  });

  it('mapped to another school type: resolved by the curated mapping, MATCH unchanged', () => {
    const r = runA(withException(A(), { mappedCategories: ['GOVERNMENT'] }), 'AIDED');
    expect(r.verdict).toBe('MATCH');
    expect(r.trace.find((t) => t.ruleId === 'E-2')).toMatchObject({ outcome: 'PASS' });
  });

  it('a named school with no mapped category cannot be resolved: REVIEW_REQUIRED', () => {
    expect(runA(withException(A(), { schoolLabel: 'One named school', mappedCategories: [] }), 'AIDED').reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });

  it('school type "not sure": a category exception cannot be resolved', () => {
    expect(runA(withException(A(), { mappedCategories: ['PRIVATE_RECOGNISED'] }), 'NOT_SURE').reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });

  it('a differing upload stays CONFLICT: E-2 is consulted only for a MATCH', () => {
    const a = withException(A(), { mappedCategories: ['GOVERNMENT'] });
    const up = uploadFrom(A());
    up.instructions[0]!.schoolStart = { ...up.instructions[0]!.schoolStart, value: { op: 'AFTER', time: '10:00' } };
    expect(run(up, q(5, 'GOVERNMENT', '2026-12-19'), { orders: [a, B()] }).verdict).toBe('CONFLICT');
  });

  it('guard: Fixture B as recorded (council schools excepted) keeps its M1 results', () => {
    expect(run(uploadFrom(B()), q(3, 'AIDED', '2023-01-05')).verdict).toBe('MATCH');
    expect(run(uploadFrom(B()), q(3, 'PRIVATE_RECOGNISED', '2023-01-05')).verdict).toBe('MATCH');
    expect(run(uploadFrom(B()), q(3, 'GOVERNMENT', '2023-01-05')).reasonCodes).toEqual(['NOT_APPLICABLE_SCHOOL_CATEGORY']);
    expect(run(uploadFrom(B()), q(3, 'NOT_SURE', '2023-01-05')).reasonCodes).toEqual(['REVIEW_SCHOOL_TYPE_NEEDED']);
  });

  it('guard: no exception on the matched clause: E-2 skipped, MATCH', () => {
    const r = runA(A(), 'GOVERNMENT');
    expect(r.verdict).toBe('MATCH');
    expect(r.trace.find((t) => t.ruleId === 'E-2')).toMatchObject({ outcome: 'SKIP' });
  });
});

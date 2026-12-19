// TESTING_STRATEGY 5.2: index-side tests over {A, B}. "[]" means no saved order found, never "open".
import { describe, expect, it } from 'vitest';
import { findGoverningClauses } from '@ksh/engine';
import { addDays, type OfficialOrder } from '@ksh/shared';
import { A, A_ID, B, B_ID, q, run, uploadFrom } from '../helpers.js';

const idx = (orders: OfficialOrder[] = [A(), B()]) => ({ orders });
const gov = (query: ReturnType<typeof q>, orders?: OfficialOrder[]) => findGoverningClauses(idx(orders), query, { stage: 'test' });
const ids = (r: ReturnType<typeof gov>) => [...new Set(r.governing.map((g) => g.orderId))];

describe('class-range matching', () => {
  it('FX-C01 class 5, GOVERNMENT, 2026-12-19 -> [A]', () => expect(ids(gov(q(5, 'GOVERNMENT', '2026-12-19')))).toEqual([A_ID]));
  it('FX-C02 class 0 (pre-primary) lower bound inclusive -> [A]', () => expect(ids(gov(q(0, 'GOVERNMENT', '2026-12-19')))).toEqual([A_ID]));
  it('FX-C03 class 12 upper bound inclusive -> [A]', () => expect(ids(gov(q(12, 'AIDED', '2026-12-19')))).toEqual([A_ID]));
  it('FX-C04 class 1 AIDED 2023-01-05 -> [B]', () => expect(ids(gov(q(1, 'AIDED', '2023-01-05')))).toEqual([B_ID]));
  it('FX-C05 class 8 AIDED 2023-01-05 -> [B]', () => expect(ids(gov(q(8, 'AIDED', '2023-01-05')))).toEqual([B_ID]));
  it('FX-C06 class 9 -> NOT_APPLICABLE_CLASS for B', () => {
    const r = gov(q(9, 'AIDED', '2023-01-05'));
    expect(r.outcomes[B_ID]).toBe('NOT_APPLICABLE_CLASS');
    expect(r.governing).toEqual([]);
    const v = run(uploadFrom(B()), q(9, 'AIDED', '2023-01-05'));
    expect(v.verdict).toBe('NOT_APPLICABLE');
    expect(v.reasonCodes).toEqual(['NOT_APPLICABLE_CLASS']);
  });
  it('FX-C07 class 0 -> NOT_APPLICABLE_CLASS for B', () => {
    expect(gov(q(0, 'AIDED', '2023-01-05')).outcomes[B_ID]).toBe('NOT_APPLICABLE_CLASS');
    expect(run(uploadFrom(B()), q(0, 'AIDED', '2023-01-05')).reasonCodes).toEqual(['NOT_APPLICABLE_CLASS']);
  });
});

describe('board coverage', () => {
  it('FX-B01 A and B report ALL_BOARDS and no board warning', () => {
    const ra = run(uploadFrom(A()), q(5, 'GOVERNMENT', '2026-12-19'));
    const rb = run(uploadFrom(B()), q(3, 'AIDED', '2023-01-05'));
    for (const r of [ra, rb]) {
      expect(r.boardCoverage).toBe('ALL_BOARDS');
      expect(r.warnings).not.toContain('W_BOARD_SCOPE_NOT_CHECKED');
    }
  });
  it('FX-B02 SPECIFIED boards add W_BOARD_SCOPE_NOT_CHECKED and do not change the verdict', () => {
    const a = A();
    const spec: OfficialOrder = { ...a, clauses: [{ ...a.clauses[0]!, boards: { coverage: 'SPECIFIED', list: ['CBSE'] } }] };
    const base = run(uploadFrom(a), q(5, 'GOVERNMENT', '2026-12-19'));
    const r = run(uploadFrom(spec), q(5, 'GOVERNMENT', '2026-12-19'), { orders: [spec, B()] });
    expect(r.warnings).toContain('W_BOARD_SCOPE_NOT_CHECKED');
    expect(r.verdict).toBe(base.verdict);
  });
  it('FX-B03 the query has no board, so no order is excluded on board grounds', () => {
    const a = A();
    const spec: OfficialOrder = { ...a, clauses: [{ ...a.clauses[0]!, boards: { coverage: 'SPECIFIED', list: ['ICSE'] } }] };
    expect(ids(gov(q(5, 'GOVERNMENT', '2026-12-19'), [spec]))).toEqual([A_ID]);
  });
});

describe('school category and exceptions', () => {
  it('FX-S01 GOVERNMENT on B -> NOT_APPLICABLE_SCHOOL_CATEGORY with exception note e1', () => {
    expect(gov(q(3, 'GOVERNMENT', '2023-01-05')).outcomes[B_ID]).toBe('NOT_APPLICABLE_SCHOOL_CATEGORY');
    const r = run(uploadFrom(B()), q(3, 'GOVERNMENT', '2023-01-05'));
    expect(r.verdict).toBe('NOT_APPLICABLE');
    expect(r.reasonCodes).toEqual(['NOT_APPLICABLE_SCHOOL_CATEGORY']);
    expect(r.exceptionNotes.map((n) => n.exceptionId)).toEqual(['e1']);
    expect(r.warnings).toContain('W_SCHOOL_CATEGORY_EXCEPTION_NOTED');
    expect(JSON.stringify(r).toLowerCase()).not.toMatch(/\bclosed\b|closure|school is open|schools are open/);
  });
  it('FX-S02 AIDED on B -> [B] with informational exception note', () => {
    expect(ids(gov(q(3, 'AIDED', '2023-01-05')))).toEqual([B_ID]);
    const r = run(uploadFrom(B()), q(3, 'AIDED', '2023-01-05'));
    expect(r.verdict).toBe('MATCH');
    expect(r.exceptionNotes.map((n) => n.exceptionId)).toEqual(['e1']);
  });
  it('FX-S03 PRIVATE_RECOGNISED on B -> [B]', () => expect(ids(gov(q(3, 'PRIVATE_RECOGNISED', '2023-01-05')))).toEqual([B_ID]));
  it('FX-S04 NOT_SURE on B -> REVIEW_SCHOOL_TYPE_NEEDED (G-10)', () => {
    const g = gov(q(3, 'NOT_SURE', '2023-01-05'));
    expect(g.outcomes[B_ID]).toBe('SCHOOL_TYPE_NEEDED');
    expect(g.schoolTypeNeeded).toEqual([{ orderId: B_ID, clauseId: 'c1' }]);
    const r = run(uploadFrom(B()), q(3, 'NOT_SURE', '2023-01-05'));
    expect(r.verdict).toBe('REVIEW_REQUIRED');
    expect(r.reasonCodes).toEqual(['REVIEW_SCHOOL_TYPE_NEEDED']);
  });
  it('FX-S05 NOT_SURE on A -> [A] (A covers ALL, no G-10)', () => {
    expect(ids(gov(q(3, 'NOT_SURE', '2026-12-19')))).toEqual([A_ID]);
    expect(run(uploadFrom(A()), q(3, 'NOT_SURE', '2026-12-19')).verdict).toBe('MATCH');
  });
  it('FX-S06 removing exceptions from B changes no verdict, only exceptionNotes', () => {
    const b = B();
    const bare: OfficialOrder = { ...b, clauses: [{ ...b.clauses[0]!, exceptions: [] }] };
    for (const cat of ['GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED', 'NOT_SURE'] as const) {
      for (const d of ['2023-01-01', '2023-01-05', '2023-01-11']) {
        const with_ = run(uploadFrom(b), q(3, cat, d));
        const without = run(uploadFrom(bare), q(3, cat, d), { orders: [A(), bare] });
        expect(without.verdict).toBe(with_.verdict);
        expect(without.reasonCodes).toEqual(with_.reasonCodes);
        expect(without.exceptionNotes).toEqual([]);
      }
    }
  });
});

describe('exact time constraints', () => {
  it('FX-T01 A keeps schoolStart {AFTER 09:30} and schoolEnd null', () => {
    const c = A().clauses[0]!;
    expect(c.schoolStart).toEqual({ op: 'AFTER', time: '09:30' });
    expect(c.schoolStart?.op).not.toBe('AT_OR_AFTER');
    expect(c.schoolEnd).toBeNull();
  });
  it('FX-T02 B keeps {AT 10:00} to {AT 14:00}', () => {
    const c = B().clauses[0]!;
    expect(c.schoolStart).toEqual({ op: 'AT', time: '10:00' });
    expect(c.schoolEnd).toEqual({ op: 'AT', time: '14:00' });
  });
  it('FX-T04 A result computes no closing time', () => {
    const r = run(uploadFrom(A()), q(5, 'GOVERNMENT', '2026-12-19'));
    expect(JSON.stringify(r)).not.toMatch(/ends at|closing at/i);
    expect(r.notStatedInUpload).toContain('schoolEnd');
  });
});

describe('explicit validity windows (inclusive)', () => {
  it('FX-W01 2023-01-01 is before effectiveFrom -> UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE, matched B', () => {
    expect(gov(q(3, 'AIDED', '2023-01-01')).outcomes[B_ID]).toBe('NOT_IN_FORCE');
    const r = run(uploadFrom(B()), q(3, 'AIDED', '2023-01-01'), { today: '2023-01-05' });
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.reasonCodes).toEqual(['UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE']);
    expect(r.matchedOrderId).toBe(B_ID);
  });
  it('FX-W02 first day 2023-01-02 -> [B]', () => expect(ids(gov(q(3, 'AIDED', '2023-01-02')))).toEqual([B_ID]));
  it('FX-W03 last day 2023-01-10 inclusive -> [B]', () => {
    expect(ids(gov(q(3, 'AIDED', '2023-01-10')))).toEqual([B_ID]);
    expect(run(uploadFrom(B()), q(3, 'AIDED', '2023-01-10')).verdict).toBe('MATCH');
  });
  it('FX-W04 2023-01-11 -> not in force; never SUPERSEDED', () => {
    const r = run(uploadFrom(B()), q(3, 'AIDED', '2023-01-11'));
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.reasonCodes).toEqual(['UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE']);
    expect(r.applicableOrderIds).toEqual([]);
  });
});

describe('missing expiry date (Fixture A)', () => {
  it('FX-M01 2026-12-19 -> [A] with open-ended and assumed-start warnings', () => {
    const g = gov(q(3, 'AIDED', '2026-12-19'));
    expect(ids(g)).toEqual([A_ID]);
    expect(g.warnings).toEqual(expect.arrayContaining(['W_OPEN_ENDED_NO_END_DATE', 'W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE']));
  });
  it('FX-M02 2027-06-01 -> still [A] with the open-ended warning; no invented expiry', () => {
    const g = gov(q(3, 'AIDED', '2027-06-01'));
    expect(ids(g)).toEqual([A_ID]);
    expect(g.warnings).toContain('W_OPEN_ENDED_NO_END_DATE');
    const r = run(uploadFrom(A()), q(3, 'AIDED', '2027-06-01'));
    expect(r.verdict).toBe('MATCH');
    expect(r.warnings).toContain('W_OPEN_ENDED_NO_END_DATE');
  });
  it('FX-M03 2026-12-16 is before the issue date -> UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE', () => {
    const r = run(uploadFrom(A()), q(3, 'AIDED', '2026-12-16'), { today: '2026-12-19' });
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.reasonCodes).toEqual(['UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE']);
  });
  it('FX-M04 A serialised keeps effectiveTo null / NOT_STATED', () => {
    const c = JSON.parse(JSON.stringify(A())).clauses[0];
    expect(c.effectiveTo).toBeNull();
    expect(c.effectiveToStatus).toBe('NOT_STATED');
  });
});

describe('historical expiry (Fixture B)', () => {
  it('FX-H01 2026-12-19 class 3 AIDED -> result is for A only; B not governing', () => {
    const g = gov(q(3, 'AIDED', '2026-12-19'));
    expect(ids(g)).toEqual([A_ID]);
    expect(g.outcomes[B_ID]).toBe('NOT_IN_FORCE');
  });
});

describe('no supersession or conflict between A and B', () => {
  const dates: string[] = [];
  for (let d = '2022-12-01'; d <= '2027-01-31'; d = addDays(d, 1)) dates.push(d);
  const cats = ['GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED', 'NOT_SURE'] as const;

  it('FX-R01 over the full date grid A and B are never both governing; relations empty', () => {
    expect(A().relations).toEqual([]);
    expect(B().relations).toEqual([]);
    const index = idx();
    for (const d of dates) {
      for (let cl = 0; cl <= 12; cl++) {
        for (const cat of cats) {
          const g = findGoverningClauses(index, q(cl, cat, d), { stage: 'test' });
          const set = new Set(g.governing.map((x) => x.orderId));
          expect(set.has(A_ID) && set.has(B_ID)).toBe(false);
          expect(g.warnings).not.toContain('W_CONTESTED_AUTHORITIES');
        }
      }
    }
  }, 120_000);

  it('FX-R01 exact uploads of A and B never yield CONFLICT or SUPERSEDED (weekly sample + window edges)', () => {
    const sample = dates.filter((_, i) => i % 7 === 0).concat(['2023-01-01', '2023-01-02', '2023-01-10', '2023-01-11', '2026-12-16', '2026-12-17']);
    for (const d of sample) {
      for (const cl of [0, 1, 5, 8, 9, 12]) {
        for (const cat of cats) {
          for (const up of [uploadFrom(A()), uploadFrom(B())]) {
            const r = run(up, q(cl, cat, d), { today: '2027-01-31' });
            expect(['CONFLICT', 'SUPERSEDED']).not.toContain(r.verdict);
          }
        }
      }
    }
  }, 120_000);

  it('FX-R02 a curator relation A SUPERSEDES B changes no verdict on any grid date', () => {
    const a = A();
    const aRel: OfficialOrder = {
      ...a,
      relations: [
        {
          relationId: 'r1',
          type: 'SUPERSEDES',
          targetOrderId: B_ID,
          scope: null,
          basis: 'CURATOR_INFERENCE',
          evidenceQuote: null,
          rationale: 'Test-only relation: the two periods do not overlap, so it can never shadow anything.',
        },
      ],
    };
    const sample = dates.filter((_, i) => i % 5 === 0).concat(['2023-01-02', '2023-01-10', '2023-01-11', '2026-12-17', '2026-12-19']);
    for (const d of sample) {
      for (const cl of [0, 3, 8, 12]) {
        for (const cat of cats) {
          for (const mk of [() => uploadFrom(A()), () => uploadFrom(B())]) {
            const plain = run(mk(), q(cl, cat, d), { today: '2027-01-31', orders: [A(), B()] });
            const rel = run(mk(), q(cl, cat, d), { today: '2027-01-31', orders: [aRel, B()] });
            expect(rel.verdict).toBe(plain.verdict);
            expect(rel.reasonCodes).toEqual(plain.reasonCodes);
          }
        }
      }
    }
  }, 120_000);
});

// TESTING_STRATEGY 5.3: upload-side tests. Structured uploads built from the fixtures; no OCR involved.
import { describe, expect, it } from 'vitest';
import type { ExtractedDocument, OfficialOrder } from '@ksh/shared';
import { A, A_ID, B, B_ID, absentF, ambiguousF, found, q, run, uploadFrom } from '../helpers.js';

const qa = q(5, 'GOVERNMENT', '2026-12-19');
const qb = q(3, 'AIDED', '2023-01-05');
const ins0 = (u: ExtractedDocument) => u.instructions[0]!;
const upA = (edit: (u: ExtractedDocument) => void = () => {}) => {
  const u = uploadFrom(A());
  edit(u);
  return u;
};
const upB = (edit: (u: ExtractedDocument) => void = () => {}) => {
  const u = uploadFrom(B());
  edit(u);
  return u;
};

describe('Fixture A uploads (class 5, GOVERNMENT, 2026-12-19)', () => {
  it('V-A01 exact statement of A -> MATCH via A-2 with open-ended + assumed-start warnings', () => {
    const r = run(upA(), qa);
    expect(r.verdict).toBe('MATCH');
    expect(r.reasonCodes).toEqual(['MATCH_EXACT']);
    expect(r.matchedOrderId).toBe(A_ID);
    expect(r.trace.find((t) => t.ruleId === 'A-2')?.outcome).toBe('PASS');
    expect(r.trace.find((t) => t.ruleId === 'A-1')?.outcome).toBe('SKIP');
    expect(r.warnings).toEqual(expect.arrayContaining(['W_OPEN_ENDED_NO_END_DATE', 'W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE', 'W_SCHOOL_NOTICE_NOT_COVERED']));
    expect(r.notStatedInUpload).toEqual(expect.arrayContaining(['effectiveFrom', 'effectiveTo']));
    expect(r.diffs).toEqual([]);
    expect(r.applicableOrderIds).toEqual([A_ID]);
  });

  it('V-A02 {AT_OR_AFTER 09:30} -> REVIEW_AMBIGUOUS_FIELD, never MATCH or CONFLICT (T-2)', () => {
    const r = run(upA((u) => (ins0(u).schoolStart = found({ op: 'AT_OR_AFTER', time: '09:30' }))), qa);
    expect(r.verdict).toBe('REVIEW_REQUIRED');
    expect(r.reasonCodes).toEqual(['REVIEW_AMBIGUOUS_FIELD']);
  });

  it('V-A03 {AFTER 10:00} -> CONFLICT on schoolStart with official {AFTER 09:30}', () => {
    const r = run(upA((u) => (ins0(u).schoolStart = found({ op: 'AFTER', time: '10:00' }))), qa);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs).toHaveLength(1);
    expect(r.diffs[0]).toMatchObject({ field: 'schoolStart', officialValue: { op: 'AFTER', time: '09:30' }, uploadedValue: { op: 'AFTER', time: '10:00' } });
    expect(r.diffs[0]!.uploadedEvidenceId).toBeTruthy();
    expect(r.diffs[0]!.officialEvidenceId).toBeTruthy();
  });

  it('V-A04 adds schoolEnd {AT 15:00} -> CONFLICT on schoolEnd, official null (T-3)', () => {
    const r = run(upA((u) => (ins0(u).schoolEnd = found({ op: 'AT', time: '15:00' }))), qa);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs).toEqual([expect.objectContaining({ field: 'schoolEnd', officialValue: null })]);
  });

  it('V-A05 classes 1-12 instead of 0-12 -> CONFLICT on classRange', () => {
    const r = run(upA((u) => (ins0(u).classRange = found({ lo: 1, hi: 12 }))), qa);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs.map((d) => d.field)).toEqual(['classRange']);
  });

  it('V-A06 number "406/2026" anchors by A-2, no orderNumber diff, no exact-number claim (C-6)', () => {
    const r = run(upA((u) => (u.orderNumber = found('406/2026'))), qa);
    expect(r.verdict).toBe('MATCH');
    expect(r.diffs).toEqual([]);
    expect(r.trace.find((t) => t.ruleId === 'A-1')?.outcome).toBe('SKIP');
    const c6 = r.trace.find((t) => t.ruleId === 'C-6');
    expect(c6?.outcome).toBe('INFO');
    expect(c6?.detail).toMatch(/not a full number match/);
  });

  it('V-A07 number "407/2026" -> CONFLICT on orderNumber (prefix mismatch)', () => {
    const r = run(upA((u) => (u.orderNumber = found('407/2026'))), qa);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs.map((d) => d.field)).toEqual(['orderNumber']);
  });

  it('V-A08 issue date 2026-12-18 -> UNVERIFIED look-alike of A, never CONFLICT', () => {
    const r = run(upA((u) => (u.issueDate = found('2026-12-18'))), qa);
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.reasonCodes).toEqual(['UNVERIFIED_LOOKALIKE_OF_INDEXED_ORDER']);
    expect(r.lookalikeOrderIds).toEqual([A_ID]);
    expect(r.matchedOrderId).toBeNull();
  });

  it('V-A09 upload states a closure -> CONFLICT on instructionType (A is REVISED_TIMING)', () => {
    const r = run(
      upA((u) => {
        ins0(u).instructionType = found('CLOSED');
        ins0(u).schoolStart = absentF();
      }),
      qa,
    );
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs).toEqual([expect.objectContaining({ field: 'instructionType', uploadedValue: 'CLOSED', officialValue: ['REVISED_TIMING'] })]);
  });

  it('V-A10 no authority recognised -> REVIEW_MISSING_AUTHORITY', () => {
    const r = run(upA((u) => (u.issuerAuthority = absentF())), qa);
    expect(r.verdict).toBe('REVIEW_REQUIRED');
    expect(r.reasonCodes).toEqual(['REVIEW_MISSING_AUTHORITY']);
  });
});

describe('Fixture B uploads (class 3, AIDED, 2023-01-05)', () => {
  it('V-B01 exact statement of B -> MATCH anchored by A-1 with exception note e1, no open-ended warning', () => {
    const r = run(upB(), qb);
    expect(r.verdict).toBe('MATCH');
    expect(r.matchedOrderId).toBe(B_ID);
    expect(r.trace.find((t) => t.ruleId === 'A-1')?.outcome).toBe('PASS');
    expect(r.exceptionNotes).toEqual([{ orderId: B_ID, exceptionId: 'e1', text: B().clauses[0]!.exceptions![0]!.text }]);
    expect(r.warnings).not.toContain('W_OPEN_ENDED_NO_END_DATE');
    expect(r.warnings).not.toContain('W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE');
  });
  it('V-B02 effectiveTo 2023-01-12 -> CONFLICT on effectiveTo', () => {
    const r = run(upB((u) => (ins0(u).effectiveTo = found('2023-01-12'))), qb);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs.map((d) => d.field)).toEqual(['effectiveTo']);
  });
  it('V-B03 schoolStart {AT 09:00} -> CONFLICT on schoolStart', () => {
    const r = run(upB((u) => (ins0(u).schoolStart = found({ op: 'AT', time: '09:00' }))), qb);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs.map((d) => d.field)).toEqual(['schoolStart']);
  });
  it('V-B04 query date 2023-01-11 -> UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE, matched B', () => {
    const r = run(upB(), q(3, 'AIDED', '2023-01-11'));
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.reasonCodes).toEqual(['UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE']);
    expect(r.matchedOrderId).toBe(B_ID);
  });
  it('V-B05 effectiveFrom absent -> MATCH, listed in notStatedInUpload', () => {
    const r = run(upB((u) => (ins0(u).effectiveFrom = absentF())), qb);
    expect(r.verdict).toBe('MATCH');
    expect(r.notStatedInUpload).toContain('effectiveFrom');
  });
  it('V-B06 number 7544/2022-24 -> CONFLICT on orderNumber', () => {
    const r = run(upB((u) => (u.orderNumber = found('7544/2022-24'))), qb);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs.map((d) => d.field)).toEqual(['orderNumber']);
  });
  it('V-B07 query category GOVERNMENT -> NOT_APPLICABLE_SCHOOL_CATEGORY with exception notes', () => {
    const r = run(upB(), q(3, 'GOVERNMENT', '2023-01-05'));
    expect(r.verdict).toBe('NOT_APPLICABLE');
    expect(r.reasonCodes).toEqual(['NOT_APPLICABLE_SCHOOL_CATEGORY']);
    expect(r.exceptionNotes).toHaveLength(1);
  });
  it('V-B08 classes stated as "up to Class 8" -> AMBIGUOUS -> REVIEW_REQUIRED', () => {
    const r = run(upB((u) => (ins0(u).classRange = ambiguousF([{ lo: 0, hi: 8 }, { lo: 1, hi: 8 }]))), qb);
    expect(r.verdict).toBe('REVIEW_REQUIRED');
    expect(r.reasonCodes).toEqual(['REVIEW_AMBIGUOUS_FIELD']);
  });
});

describe('cross-cutting', () => {
  it('V-X01 empty index -> UNVERIFIED_INDEX_EMPTY', () => {
    const r = run(upA(), qa, { orders: [] });
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.reasonCodes).toEqual(['UNVERIFIED_INDEX_EMPTY']);
    expect(JSON.stringify(r).toLowerCase()).not.toMatch(/fake|school is open/);
  });
  it('V-X02 upload equal to a NEWS_ONLY / OFFICIAL_LISTING order -> UNVERIFIED with leads', () => {
    for (const tier of ['NEWS_ONLY', 'OFFICIAL_LISTING'] as const) {
      const lead: OfficialOrder = { ...A(), evidenceTier: tier };
      const r = run(upA(), qa, { orders: [lead] });
      expect(r.verdict).toBe('UNVERIFIED');
      expect(r.leadOrderIds).toEqual([A_ID]);
      const withB = run(upA(), qa, { orders: [lead, B()] });
      expect(withB.verdict).toBe('UNVERIFIED');
      expect(withB.leadOrderIds).toEqual([A_ID]);
    }
  });
  it('V-X03 A and B checked in sequence give independent results', () => {
    const ra = run(upA(), qa);
    const rb = run(upB(), qb);
    expect(ra.matchedOrderId).toBe(A_ID);
    expect(rb.matchedOrderId).toBe(B_ID);
    expect(ra.successorOrderId).toBeNull();
    expect(rb.successorOrderId).toBeNull();
    expect(JSON.stringify(ra)).not.toContain(B_ID);
    expect(JSON.stringify(rb)).not.toContain(A_ID);
  });
});

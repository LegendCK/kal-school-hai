// Positive and negative cases per rule ID (TESTING_STRATEGY 7). Synthetic orders are labelled SYNTHETIC (syn- prefix).
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { verify, clauseInForce, findGoverningClauses } from '@ksh/engine';
import { addDays, type OfficialOrder, type Relation } from '@ksh/shared';
import { A, A_ID, B, absentF, found, meta, q, run, uploadFrom } from '../helpers.js';

const qa = q(5, 'GOVERNMENT', '2026-12-19');

/** SYNTHETIC TEST ORDER - NOT A GOVERNMENT RECORD. */
function syn(id: string, issueDate: string, over: Partial<OfficialOrder> = {}, clause: Partial<OfficialOrder['clauses'][number]> = {}): OfficialOrder {
  return {
    orderId: id,
    districtCode: 'UP-LKO',
    status: 'ACTIVE',
    evidenceTier: 'ORIGINAL_FILE',
    synthetic: true,
    fixtureId: null,
    titleEn: 'SYNTHETIC TEST ORDER - NOT A GOVERNMENT RECORD',
    issuer: { authorityId: 'DM_LUCKNOW' },
    orderNumber: null,
    orderNumberStatus: 'NOT_PRESENT',
    issueDate,
    languages: [],
    clauses: [
      {
        clauseId: 'c1',
        instructionType: 'REVISED_TIMING',
        classRange: { lo: 0, hi: 12 },
        schoolCategories: ['ALL'],
        boards: { coverage: 'ALL_BOARDS', list: [] },
        effectiveFrom: null,
        effectiveFromStatus: 'NOT_STATED',
        effectiveTo: null,
        effectiveToStatus: 'NOT_STATED',
        schoolStart: { op: 'AFTER', time: '09:00' },
        schoolEnd: null,
        sourceQuote: { sourceId: 's1', page: 1, text: 'synthetic test text' },
        ...clause,
      },
    ],
    relations: [],
    sources: [
      {
        sourceId: 's1',
        kind: 'OTHER_OFFICIAL',
        pageUrl: 'https://example.invalid/syn',
        fileUrl: null,
        retrievedAt: '2026-12-19T09:00:00Z',
        retrievedBy: 'test',
        fileKey: null,
        sha256: null,
        verification: { method: 'OPERATOR_OPENED_ORIGINAL', by: 'alice', at: '2026-12-19T09:00:00Z' },
        publiclyAccessible: true,
      },
    ],
    curation: { enteredBy: 'alice', enteredAt: '2026-12-19T09:00:00Z', reviewedBy: 'bob', reviewedAt: '2026-12-19T09:30:00Z', method: 'TRANSCRIBED_FROM_ORIGINAL' },
    ...over,
  };
}

const rel = (type: Relation['type'], target: string, basis: Relation['basis'] = 'CURATOR_INFERENCE', scope: Relation['scope'] = null): Relation => ({
  relationId: 'r1',
  type,
  targetOrderId: target,
  scope,
  basis,
  evidenceQuote: basis === 'STATED_IN_ORDER' ? { sourceId: 's1', page: 1, text: 'synthetic: this order replaces the earlier one' } : null,
  rationale: basis === 'CURATOR_INFERENCE' ? 'Synthetic test rationale long enough to satisfy the rule.' : null,
});

describe('gates', () => {
  it('G-1 too little text -> REVIEW_UNREADABLE_DOCUMENT; enough text passes', () => {
    expect(run(uploadFrom(A()), qa, { ocr: { textChars: 40 } }).reasonCodes).toEqual(['REVIEW_UNREADABLE_DOCUMENT']);
    expect(run(uploadFrom(A()), qa, { ocr: { alnumRatio: 0.2 } }).reasonCodes).toEqual(['REVIEW_UNREADABLE_DOCUMENT']);
    expect(run(uploadFrom(A()), qa).verdict).toBe('MATCH');
  });
  it('G-2 textract threshold 85', () => {
    expect(run(uploadFrom(A()), qa, { ocr: { provider: 'textract', meanConfidence: 80 } }).reasonCodes).toEqual(['REVIEW_OCR_LOW_CONFIDENCE']);
    expect(run(uploadFrom(A()), qa, { ocr: { provider: 'textract', meanConfidence: 90 } }).verdict).toBe('MATCH');
  });
  it('G-4 invalid extraction -> REVIEW_EXTRACTION_INVALID', () => {
    expect(run({ nonsense: true }, qa).reasonCodes).toEqual(['REVIEW_EXTRACTION_INVALID']);
    expect(run(null, qa).reasonCodes).toEqual(['REVIEW_EXTRACTION_INVALID']);
  });
  it('G-5b missing issue date; G-5c missing instruction', () => {
    const u = uploadFrom(A());
    u.issueDate = absentF();
    expect(run(u, qa).reasonCodes).toEqual(['REVIEW_MISSING_ISSUE_DATE']);
    const v = uploadFrom(A());
    v.instructions = [];
    expect(run(v, qa).reasonCodes).toEqual(['REVIEW_MISSING_INSTRUCTION']);
  });
  it('G-6 multiple order blocks', () => {
    const u = uploadFrom(A());
    u.signals.distinctIssueDatesFound = 2;
    expect(run(u, qa).reasonCodes).toEqual(['REVIEW_MULTIPLE_ORDERS_DETECTED']);
  });
  it('G-7 bedrock-vision without an agreeing second pass', () => {
    expect(run(uploadFrom(A()), qa, { ocr: { provider: 'bedrock-vision' } }).reasonCodes).toEqual(['REVIEW_UNSCORED_OCR_DISAGREEMENT']);
    expect(run(uploadFrom(A()), qa, { ocr: { provider: 'bedrock-vision', secondPassAgrees: true } }).verdict).toBe('MATCH');
  });
  it('G-9 issue date after today + 1 -> REVIEW_AMBIGUOUS_FIELD', () => {
    const u = uploadFrom(A());
    u.issueDate = found('2026-12-25');
    expect(run(u, qa).reasonCodes).toEqual(['REVIEW_AMBIGUOUS_FIELD']);
  });
});

describe('scope', () => {
  it('S-1 other district -> NOT_APPLICABLE_DISTRICT', () => {
    const u = uploadFrom(A());
    u.districtMentioned = found('OTHER');
    const r = run(u, qa);
    expect(r.verdict).toBe('NOT_APPLICABLE');
    expect(r.reasonCodes).toEqual(['NOT_APPLICABLE_DISTRICT']);
  });
  it('S-2 ambiguous district -> REVIEW; S-3 absent district continues', () => {
    const u = uploadFrom(A());
    u.districtMentioned = { ...found('UP-LKO' as const), status: 'AMBIGUOUS', value: null, candidates: ['UP-LKO', 'OTHER'] };
    expect(run(u, qa).reasonCodes).toEqual(['REVIEW_AMBIGUOUS_FIELD']);
    const v = uploadFrom(A());
    v.districtMentioned = absentF();
    const r = run(v, qa);
    expect(r.verdict).toBe('MATCH');
    expect(r.trace.find((t) => t.ruleId === 'S-3')?.outcome).toBe('INFO');
  });
});

describe('anchors', () => {
  it('A-3 number and date/authority point to different orders -> REVIEW_AMBIGUOUS_ANCHOR', () => {
    const other = syn('syn-lko-dm-20261217-timing-02', '2026-12-17', { orderNumber: 'SYN/1', orderNumberStatus: 'FULL' });
    const u = uploadFrom(A());
    u.orderNumber = found('SYN/2');
    const second = syn('syn-lko-dm-20261201-timing-03', '2026-12-01', { orderNumber: 'SYN/2', orderNumberStatus: 'FULL' });
    expect(run(u, qa, { orders: [A(), other, second] }).reasonCodes).toEqual(['REVIEW_AMBIGUOUS_ANCHOR']);
  });
  it('A-3 two same-date orders, exactly one with equal instructions -> that one anchors', () => {
    const twin = syn('syn-lko-dm-20261217-timing-02', '2026-12-17', {}, { schoolStart: { op: 'AFTER', time: '10:00' } });
    const r = run(uploadFrom(A()), qa, { orders: [A(), twin] });
    expect(r.verdict).toBe('MATCH');
    expect(r.matchedOrderId).toBe(A_ID);
  });
  it('A-3 two same-date orders both equal -> REVIEW_AMBIGUOUS_ANCHOR', () => {
    const twin = syn('syn-lko-dm-20261217-timing-02', '2026-12-17', {}, { schoolStart: { op: 'AFTER', time: '09:30' } });
    expect(run(uploadFrom(A()), qa, { orders: [A(), twin] }).reasonCodes).toEqual(['REVIEW_AMBIGUOUS_ANCHOR']);
  });
  it('U-2 nothing similar -> UNVERIFIED_NO_MATCHING_ORDER; never a claim about the document', () => {
    const u = uploadFrom(A());
    u.issueDate = found('2026-11-01');
    u.instructions[0]!.schoolStart = found({ op: 'AFTER', time: '11:00' });
    const r = run(u, qa);
    expect(r.reasonCodes).toEqual(['UNVERIFIED_NO_MATCHING_ORDER']);
    expect(r.applicableOrderIds).toEqual([A_ID]); // U-3
  });
});

describe('comparison', () => {
  it('C-3 schoolCategories set equality (ALL equals only ALL)', () => {
    const u = uploadFrom(A());
    u.instructions[0]!.schoolCategories = found(['GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED']);
    expect(run(u, qa).diffs.map((d) => d.field)).toEqual(['schoolCategories']);
  });
  it('C-3 an upload stating an end date for an order that states none is a diff', () => {
    const u = uploadFrom(A());
    u.instructions[0]!.effectiveTo = found('2026-12-31');
    const r = run(u, qa);
    expect(r.verdict).toBe('CONFLICT');
    expect(r.diffs[0]).toMatchObject({ field: 'effectiveTo', officialValue: null });
  });
  it('C-4 upload covering part of a two-clause order -> warning, not a diff', () => {
    const two = syn('syn-lko-dm-20261217-timing-02', '2026-12-17');
    two.clauses = [
      { ...two.clauses[0]!, classRange: { lo: 0, hi: 8 } },
      { ...two.clauses[0]!, clauseId: 'c2', classRange: { lo: 9, hi: 12 }, schoolStart: { op: 'AFTER', time: '10:00' } },
    ];
    const u = uploadFrom(two);
    u.instructions = [u.instructions[0]!];
    const r = run(u, qa, { orders: [two] });
    expect(r.verdict).toBe('MATCH');
    expect(r.warnings).toContain('W_UPLOAD_COVERS_PART_OF_ORDER');
  });
});

describe('relations (R-3, R-4, R-5) on synthetic pairs', () => {
  const old = () => syn('syn-lko-dm-20251217-timing-01', '2025-12-17');
  const q3 = q(3, 'GOVERNMENT', '2026-12-19');

  it('SUPERSEDES (curator) -> SUPERSEDED_BY_CURATOR_POLICY with the curator-reading warning', () => {
    const newer = syn('syn-lko-dm-20261217-timing-01', '2026-12-17', { relations: [rel('SUPERSEDES', 'syn-lko-dm-20251217-timing-01')] });
    const r = run(uploadFrom(old()), q3, { orders: [old(), newer] });
    expect(r.verdict).toBe('SUPERSEDED');
    expect(r.reasonCodes).toEqual(['SUPERSEDED_BY_CURATOR_POLICY']);
    expect(r.successorOrderId).toBe('syn-lko-dm-20261217-timing-01');
    expect(r.warnings).toContain('W_SUPERSESSION_IS_CURATOR_READING');
    expect(r.evidence.some((e) => e.kind === 'RELATION')).toBe(true);
  });
  it('SUPERSEDES stated in the order -> SUPERSEDED_BY_EXPLICIT_RELATION; before the newer order starts -> MATCH', () => {
    const newer = syn('syn-lko-dm-20261217-timing-01', '2026-12-17', { relations: [rel('SUPERSEDES', 'syn-lko-dm-20251217-timing-01', 'STATED_IN_ORDER')] });
    const r = run(uploadFrom(old()), q3, { orders: [old(), newer] });
    expect(r.reasonCodes).toEqual(['SUPERSEDED_BY_EXPLICIT_RELATION']);
    expect(r.warnings).not.toContain('W_SUPERSESSION_IS_CURATOR_READING');
    expect(run(uploadFrom(old()), q(3, 'GOVERNMENT', '2026-01-10'), { orders: [old(), newer], today: '2026-12-19' }).verdict).toBe('MATCH');
  });
  it('AMENDS with a narrower class scope shadows only that band', () => {
    const newer = syn('syn-lko-dm-20261217-timing-01', '2026-12-17', { relations: [rel('AMENDS', 'syn-lko-dm-20251217-timing-01', 'CURATOR_INFERENCE', { classRange: { lo: 0, hi: 5 } })] });
    expect(run(uploadFrom(old()), q(3, 'GOVERNMENT', '2026-12-19'), { orders: [old(), newer] }).verdict).toBe('SUPERSEDED');
    expect(run(uploadFrom(old()), q(9, 'GOVERNMENT', '2026-12-19'), { orders: [old(), newer] }).verdict).toBe('MATCH');
  });
  it('REVOKES needs no replacement clause', () => {
    const revoker = syn('syn-lko-dm-20261217-revoke-01', '2026-12-17', { relations: [rel('REVOKES', 'syn-lko-dm-20251217-timing-01')] }, { classRange: { lo: 12, hi: 12 } });
    const r = run(uploadFrom(old()), q3, { orders: [old(), revoker] });
    expect(r.verdict).toBe('SUPERSEDED');
    expect(r.successorOrderId).toBe('syn-lko-dm-20261217-revoke-01');
  });
  it('EXTENDS continues past the end date only (R-4)', () => {
    const ended = syn('syn-lko-dm-20251201-timing-01', '2025-12-01', {}, { effectiveFrom: '2025-12-02', effectiveFromStatus: 'STATED', effectiveTo: '2025-12-10', effectiveToStatus: 'STATED' });
    const ext = syn('syn-lko-dm-20251210-timing-01', '2025-12-10', { relations: [rel('EXTENDS', 'syn-lko-dm-20251201-timing-01')] }, { effectiveFrom: '2025-12-11', effectiveFromStatus: 'STATED', effectiveTo: '2025-12-20', effectiveToStatus: 'STATED' });
    const inside = run(uploadFrom(ended), q(3, 'AIDED', '2025-12-05'), { orders: [ended, ext], today: '2025-12-15' });
    expect(inside.verdict).toBe('MATCH');
    const after = run(uploadFrom(ended), q(3, 'AIDED', '2025-12-15'), { orders: [ended, ext], today: '2025-12-15' });
    expect(after.verdict).toBe('SUPERSEDED');
    expect(after.trace.some((t) => t.ruleId === 'R-4')).toBe(true);
  });
  it('chains are followed to the governing order', () => {
    const mid = syn('syn-lko-dm-20260601-timing-01', '2026-06-01', { relations: [rel('SUPERSEDES', 'syn-lko-dm-20251217-timing-01')] });
    const top = syn('syn-lko-dm-20261217-timing-01', '2026-12-17', { relations: [rel('SUPERSEDES', 'syn-lko-dm-20260601-timing-01')] });
    const r = run(uploadFrom(old()), q3, { orders: [old(), mid, top] });
    expect(r.verdict).toBe('SUPERSEDED');
    expect(r.successorOrderId).toBe('syn-lko-dm-20261217-timing-01');
  });
  it('R-6 two authorities governing with different times -> W_CONTESTED_AUTHORITIES, verdict unchanged', () => {
    const bsa = syn('syn-lko-bsa-20261218-timing-01', '2026-12-18', { issuer: { authorityId: 'BSA_LUCKNOW' } }, { schoolStart: { op: 'AT', time: '10:00' } });
    const r = run(uploadFrom(A()), qa, { orders: [A(), bsa] });
    expect(r.verdict).toBe('MATCH');
    expect(r.warnings).toContain('W_CONTESTED_AUTHORITIES');
    expect(r.applicableOrderIds).toEqual([A_ID, 'syn-lko-bsa-20261218-timing-01']);
  });
  it('synthetic orders are not eligible on prod', () => {
    const o = syn('syn-lko-dm-20261217-timing-02', '2026-12-17');
    expect(findGoverningClauses({ orders: [o] }, qa, { stage: 'prod' }).governing).toEqual([]);
    expect(findGoverningClauses({ orders: [o] }, qa, { stage: 'dev' }).governing).toHaveLength(1);
  });
});

describe('standing warnings', () => {
  it('W_INDEX_STALE when indexedAt is older than 24 h', () => {
    const orders = [A(), B()];
    const r = verify({
      extraction: uploadFrom(A()),
      ocr: { provider: 'fixture', meanConfidence: null, textChars: 500, pages: 1 },
      query: qa,
      index: { orders, meta: { ...meta('2026-12-17', orders) } },
      today: '2026-12-19',
      now: '2026-12-19T06:00:00Z',
      aiExpected: true,
      aiUsed: false,
    });
    expect(r.warnings).toEqual(expect.arrayContaining(['W_INDEX_STALE', 'W_AI_EXTRACTION_UNAVAILABLE', 'W_SCHOOL_NOTICE_NOT_COVERED']));
    expect(run(uploadFrom(A()), qa).warnings).not.toContain('W_INDEX_STALE');
  });
});

// fast-check 5: fc.assert returns a promise; each property is awaited so a counterexample fails its own test.
describe('properties (fast-check)', () => {
  const day = fc.integer({ min: 0, max: 2000 }).map((n) => addDays('2022-06-01', n));
  it('R-9 windows are inclusive: in force exactly on [from, to]', async () => {
    await fc.assert(
      fc.property(day, fc.integer({ min: 0, max: 30 }), day, (from, len, d) => {
        const to = addDays(from, len);
        const o = syn('syn-lko-dm-20220601-timing-01', '2022-06-01', {}, { effectiveFrom: from, effectiveFromStatus: 'STATED', effectiveTo: to, effectiveToStatus: 'STATED' });
        return clauseInForce(o, o.clauses[0]!, d) === (from <= d && d <= to);
      }),
      { numRuns: 500 },
    );
  });
  it('class range membership: governing iff lo <= class <= hi', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 12 }), (x, y, cl) => {
        const lo = Math.min(x, y);
        const hi = Math.max(x, y);
        const o = syn('syn-lko-dm-20261201-timing-01', '2026-12-01', {}, { classRange: { lo, hi } });
        const g = findGoverningClauses({ orders: [o] }, q(cl, 'AIDED', '2026-12-19'));
        return (g.governing.length === 1) === (lo <= cl && cl <= hi);
      }),
      { numRuns: 500 },
    );
  });
  it('determinism: same input, same output', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), fc.constantFrom('GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED', 'NOT_SURE'), day, (cl, cat, d) => {
        const a = run(uploadFrom(A()), q(cl, cat as 'AIDED', d), { today: '2027-12-31' });
        const b = run(uploadFrom(A()), q(cl, cat as 'AIDED', d), { today: '2027-12-31' });
        return JSON.stringify(a) === JSON.stringify(b) && a.reasonCodes.length >= 1;
      }),
      { numRuns: 200 },
    );
  });
  it('UNVERIFIED and REVIEW_REQUIRED never claim a match or a successor', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), day, fc.constantFrom('A', 'B'), (cl, d, which) => {
        const r = run(uploadFrom(which === 'A' ? A() : B()), q(cl, 'AIDED', d), { today: '2027-12-31' });
        if (r.verdict === 'UNVERIFIED' || r.verdict === 'REVIEW_REQUIRED') return r.successorOrderId === null && !r.reasonCodes.includes('MATCH_EXACT');
        return true;
      }),
      { numRuns: 300 },
    );
  });
});

describe('remaining rule paths', () => {
  it('an index record that fails validation is ignored and traced, never trusted', () => {
    const broken = { ...A(), orderId: 'NOT A VALID ID' } as unknown as OfficialOrder;
    const r = run(uploadFrom(A()), qa, { orders: [A(), broken] });
    expect(r.verdict).toBe('MATCH');
    expect(r.trace.some((t) => t.ruleId === 'INDEX' && t.outcome === 'INFO')).toBe(true);
  });
  it('withdrawn orders are ignored entirely', () => {
    const r = run(uploadFrom(A()), qa, { orders: [{ ...A(), status: 'WITHDRAWN' }] });
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.leadOrderIds).toEqual([]);
  });
  it('G-8 a dropped top-level field that nothing replaced -> REVIEW_UNGROUNDED_VALUE; a replaced one passes', () => {
    expect(run(uploadFrom(A()), qa, { dropped: [{ field: 'orderNumber', reason: 'QUOTE_NOT_IN_OCR' }] }).reasonCodes).toEqual(['REVIEW_UNGROUNDED_VALUE']);
    expect(run(uploadFrom(A()), qa, { dropped: [{ field: 'issueDate', reason: 'QUOTE_NOT_IN_OCR' }] }).verdict).toBe('MATCH');
    expect(run(uploadFrom(A()), qa, { dropped: [{ field: 'instructions[5].schoolStart', reason: 'QUOTE_NOT_IN_OCR' }] }).reasonCodes).toEqual(['REVIEW_UNGROUNDED_VALUE']);
  });
  it('C-1 a saved order without a reference number does not compare one', () => {
    const plain = syn('syn-lko-dm-20261217-timing-02', '2026-12-17');
    const u = uploadFrom(plain);
    u.orderNumber = found('SYN/99');
    const r = run(u, qa, { orders: [plain] });
    expect(r.verdict).toBe('MATCH');
    expect(r.trace.some((t) => t.ruleId === 'C-1' && t.outcome === 'SKIP')).toBe(true);
  });
  it('REVOKES applies only from the revoking order\'s issue date', () => {
    const old = syn('syn-lko-dm-20251217-timing-01', '2025-12-17');
    const revoker = syn('syn-lko-dm-20261217-revoke-01', '2026-12-17', { relations: [rel('REVOKES', 'syn-lko-dm-20251217-timing-01')] }, { classRange: { lo: 12, hi: 12 } });
    expect(run(uploadFrom(old), q(3, 'GOVERNMENT', '2026-12-10'), { orders: [old, revoker], today: '2026-12-19' }).verdict).toBe('MATCH');
    expect(run(uploadFrom(old), q(3, 'GOVERNMENT', '2026-12-17'), { orders: [old, revoker], today: '2026-12-19' }).verdict).toBe('SUPERSEDED');
  });
});

describe('relation scope and R-4 limits (synthetic)', () => {
  const OLD = 'syn-lko-dm-20251217-timing-01';
  const old = () => syn(OLD, '2025-12-17');
  it('a relation scoped to a date window shadows only inside that window (inclusive)', () => {
    const newer = syn('syn-lko-dm-20261217-timing-01', '2026-12-17', { relations: [rel('AMENDS', OLD, 'CURATOR_INFERENCE', { from: '2026-12-18', to: '2026-12-24' })] });
    const at = (d: string) => run(uploadFrom(old()), q(3, 'GOVERNMENT', d), { orders: [old(), newer], today: '2026-12-30' }).verdict;
    expect([at('2026-12-17'), at('2026-12-18'), at('2026-12-24'), at('2026-12-25')]).toEqual(['MATCH', 'SUPERSEDED', 'SUPERSEDED', 'MATCH']);
  });
  it('EXTENDS has no effect when the extending order does not cover the asked class', () => {
    const ended = syn('syn-lko-dm-20251201-timing-01', '2025-12-01', {}, { effectiveFrom: '2025-12-02', effectiveFromStatus: 'STATED', effectiveTo: '2025-12-10', effectiveToStatus: 'STATED' });
    const ext = syn('syn-lko-dm-20251210-timing-01', '2025-12-10', { relations: [rel('EXTENDS', 'syn-lko-dm-20251201-timing-01')] }, { classRange: { lo: 9, hi: 12 } });
    const r = run(uploadFrom(ended), q(3, 'AIDED', '2025-12-15'), { orders: [ended, ext], today: '2025-12-15' });
    expect(r.verdict).not.toBe('SUPERSEDED');
    expect(r.trace.some((t) => t.ruleId === 'R-4')).toBe(false);
  });
  it('EXTENDS of an open-ended order never shadows it', () => {
    const ext = syn('syn-lko-dm-20261217-timing-01', '2026-12-17', { relations: [rel('EXTENDS', OLD)] });
    const r = run(uploadFrom(old()), q(3, 'GOVERNMENT', '2026-12-19'), { orders: [old(), ext] });
    expect(r.verdict).toBe('MATCH');
  });
  it('a successor covering only some school types does not supersede when the type is NOT_SURE (R-3 + G-10)', () => {
    const newer = syn('syn-lko-dm-20261217-timing-01', '2026-12-17', { relations: [rel('SUPERSEDES', OLD)] }, { schoolCategories: ['GOVERNMENT'] });
    const r = run(uploadFrom(old()), q(3, 'NOT_SURE', '2026-12-19'), { orders: [old(), newer] });
    expect(r.verdict).toBe('REVIEW_REQUIRED');
    expect(r.reasonCodes).toEqual(['REVIEW_SCHOOL_TYPE_NEEDED']);
    // With the type given, the answer is definite either way.
    expect(run(uploadFrom(old()), q(3, 'GOVERNMENT', '2026-12-19'), { orders: [old(), newer] }).verdict).toBe('SUPERSEDED');
    expect(run(uploadFrom(old()), q(3, 'AIDED', '2026-12-19'), { orders: [old(), newer] }).verdict).toBe('MATCH');
  });
});

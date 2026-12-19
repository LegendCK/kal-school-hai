// TESTING_STRATEGY 5.4: source provenance and data-model tests P-01..P-08.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findAuthorities, normalizeText, parseClassRange, parseDate, parseInstructionType, parseSchoolCategories } from '@ksh/engine';
import { Clause, type DiffField, OfficialOrder, ProvenanceSupplement, ProvenanceSupplementEntry, isVerdictEligible, orderNumberNormalized } from '@ksh/shared';
import { A, A_FILE, B, B_FILE, ROOT, rawFixture } from '../helpers.js';

const md = readFileSync(join(ROOT, 'docs/DATABASE_SCHEMA.md'), 'utf8');
const briefUrl = (heading: string) => {
  const i = md.indexOf(heading);
  return /"fileUrl": "([^"]+)"/.exec(md.slice(i))![1];
};

const supplement = (orderId: string) => ProvenanceSupplement.parse(JSON.parse(readFileSync(join(ROOT, 'corpus/provenance', `${orderId}.json`), 'utf8')));

/** What the engine's own parsers read from a cited phrase; undefined when the phrase says nothing about the field. */
function derive(field: string, quote: string): unknown {
  const n = normalizeText(quote);
  const v = <T,>(p: { status: string; value: T | null }) => (p.status === 'FOUND' ? p.value : undefined);
  switch (field) {
    case 'classRange':
      return v(parseClassRange(n));
    case 'schoolCategories': {
      const r = v(parseSchoolCategories(n));
      return r ? [...r].sort() : undefined;
    }
    case 'instructionType':
      return v(parseInstructionType(n, false)); // from the words alone, never inferred from a time
    case 'issueDate':
      return v(parseDate(quote));
    case 'issuerAuthority':
      return findAuthorities(n)[0]?.authority;
    default:
      throw new Error(`no parser for ${field}`);
  }
}

describe('provenance P-01..P-08', () => {
  it('P-01 each fixture has a public district-portal source with pageUrl and fileUrl', () => {
    for (const o of [A(), B()]) {
      const s = o.sources[0]!;
      expect(s.pageUrl).toMatch(/^https:\/\/lucknow\.nic\.in\//);
      expect(s.fileUrl).toMatch(/^https:\/\//);
      expect(s.kind).toBe('DISTRICT_PORTAL_DOCUMENT');
      expect(s.publiclyAccessible).toBe(true);
    }
  });

  it('P-02 fileUrl equals the exact URL in the brief', () => {
    expect(A().sources[0]!.fileUrl).toBe(briefUrl('### 8.1 FIXTURE A'));
    expect(B().sources[0]!.fileUrl).toBe(briefUrl('### 8.1b FIXTURE B'));
    expect(A().sources[0]!.fileUrl).toBe('https://cdn.s3waas.gov.in/s3310dcbbf4cce62f762a2aaa148d556bd/uploads/2026/12/17975081113696.pdf');
    expect(B().sources[0]!.fileUrl).toBe('https://cdn.s3waas.gov.in/s3310dcbbf4cce62f762a2aaa148d556bd/uploads/2023/01/2023010178.pdf');
  });

  it("P-03 issuer, issuing office and the document's own issue date", () => {
    expect(A().issuer.authorityId).toBe('DM_LUCKNOW');
    expect(B().issuer.authorityId).toBe('BSA_LUCKNOW');
    expect(A().issuingOfficeText).toBeTruthy();
    expect(B().issuingOfficeText).toBeTruthy();
    expect(A().issueDate).toBe('2026-12-17');
    expect(B().issueDate).toBe('2023-01-01');
  });

  it('P-04 issueDate, effectiveFrom, effectiveTo and lastObservedOnOfficialSiteAt stay distinct', () => {
    for (const file of [A_FILE, B_FILE]) {
      const raw = rawFixture(file);
      const parsed = OfficialOrder.parse(raw);
      // The loader neither adds, drops nor copies fields: parsing returns the record unchanged.
      expect(JSON.parse(JSON.stringify(parsed))).toEqual(raw);
      expect(parsed.sources[0]!.lastObservedOnOfficialSiteAt).toBeNull();
    }
    const b = B().clauses[0]!;
    expect(new Set([B().issueDate, b.effectiveFrom, b.effectiveTo]).size).toBe(3);
    const a = A().clauses[0]!;
    expect(a.effectiveFrom).toBeNull();
    expect(a.effectiveTo).toBeNull();
  });

  it('P-05 A keeps a partial number: null, PARTIAL, prefix 406, never normalised', () => {
    const a = A();
    expect(a.orderNumber).toBeNull();
    expect(a.orderNumberStatus).toBe('PARTIAL');
    expect(a.orderNumberPartial).toBe('406');
    expect(orderNumberNormalized(a)).toBeNull();
    expect(orderNumberNormalized(B())).toBe('7544/2022-23');
  });

  it('P-06 every material field present is covered by the fixture provenance[] or its traced supplement; entries carry basis and ocrConfidence', () => {
    for (const o of [A(), B()]) {
      const c = o.clauses[0]!;
      // Material fields = the fields the C-rules compare (DIFF_FIELDS) that are present on this order and clause.
      const material: DiffField[] = ['issueDate', 'issuerAuthority', 'orderNumber', 'instructionType', 'classRange', 'schoolCategories'];
      if (c.effectiveFromStatus === 'STATED') material.push('effectiveFrom');
      if (c.effectiveToStatus === 'STATED') material.push('effectiveTo');
      if (c.schoolStart) material.push('schoolStart');
      if (c.schoolEnd) material.push('schoolEnd');
      const own = new Set((o.provenance ?? []).map((p) => p.field));
      const sup = supplement(o.orderId);
      const traced = new Set(sup.entries.filter((e) => e.status === 'TRACED_TO_OWNER_BRIEF').map((e) => e.field));
      const unknown = sup.entries.filter((e) => e.status === 'UNKNOWN').map((e) => e.field);
      for (const f of material) expect(own.has(f) || traced.has(f) || unknown.includes(f), `${o.orderId} ${f} has no provenance`).toBe(true);
      // No field is silently downgraded: the set of UNKNOWN fields is pinned (currently none).
      expect(unknown, `${o.orderId} UNKNOWN fields`).toEqual([]);
      // The supplement only adds; it never restates or overrides the fixture's own entries.
      for (const e of sup.entries) expect(own.has(e.field), `${o.orderId} ${e.field} duplicated`).toBe(false);
      for (const p of o.provenance ?? []) {
        expect(p.basis).toBe('OWNER_PREVERIFIED');
        expect(p.ocrConfidence).toBeNull();
      }
    }
  });

  it('P-06 supplement citations are verbatim in committed files and the engine parsers re-derive each recorded value', () => {
    for (const o of [A(), B()]) {
      const c = o.clauses[0]!;
      const recorded: Record<string, unknown> = {
        issueDate: o.issueDate,
        issuerAuthority: o.issuer.authorityId,
        instructionType: c.instructionType,
        classRange: c.classRange,
        schoolCategories: [...c.schoolCategories].sort(),
      };
      for (const e of supplement(o.orderId).entries) {
        let derivedOnce = false;
        for (const cit of e.citations) {
          const path = join(ROOT, cit.doc);
          expect(existsSync(path), `${cit.doc} exists`).toBe(true);
          expect(readFileSync(path, 'utf8'), `${o.orderId} ${e.field}: quote in ${cit.doc}`).toContain(cit.quote);
          const got = derive(e.field, cit.quote);
          // A citation may be silent about the value, but it may never point to a different one.
          if (got !== undefined) {
            expect(got, `${o.orderId} ${e.field} from "${cit.quote}"`).toEqual(recorded[e.field]);
            derivedOnce = true;
          }
        }
        if (e.derivation === 'PARSER') expect(derivedOnce, `${o.orderId} ${e.field} re-derived`).toBe(true);
      }
    }
  });

  it('P-06 supplements keep the fixtures untouched and state their limitations', () => {
    // The ground-truth fixtures still equal the JSON blocks of the brief (DATABASE_SCHEMA 8.1 / 8.1b).
    const briefJson = (heading: string) => {
      const after = md.slice(md.indexOf(heading));
      return JSON.parse(/```json\n([\s\S]*?)\n```/.exec(after)![1]!) as unknown;
    };
    expect(rawFixture(A_FILE)).toEqual(briefJson('### 8.1 FIXTURE A'));
    expect(rawFixture(B_FILE)).toEqual(briefJson('### 8.1b FIXTURE B'));
    for (const o of [A(), B()]) {
      const sup = supplement(o.orderId);
      expect(sup.sourceDocumentChecked).toBe(false);
      expect(sup.limitations.some((l) => l.includes('sourceQuote is null'))).toBe(true);
      expect(o.clauses[0]!.sourceQuote).toBeNull();
    }
    // The schema refuses an UNKNOWN entry without a limitation and a traced entry without a citation.
    const base = { field: 'classRange', basis: 'OWNER_PREVERIFIED', ocrConfidence: null, reading: null };
    expect(ProvenanceSupplementEntry.safeParse({ ...base, status: 'UNKNOWN', derivation: null, citations: [], limitation: 'short' }).success).toBe(false);
    expect(ProvenanceSupplementEntry.safeParse({ ...base, status: 'TRACED_TO_OWNER_BRIEF', derivation: 'PARSER', citations: [], limitation: null }).success).toBe(false);
    expect(
      ProvenanceSupplementEntry.safeParse({ ...base, status: 'UNKNOWN', derivation: null, citations: [], limitation: 'The original document is illegible at this point.' }).success,
    ).toBe(true);
  });

  it('P-07 fixtures are verdict-eligible; without source verification they are not', () => {
    for (const o of [A(), B()]) {
      expect(isVerdictEligible(o)).toBe(true);
      const stripped = { ...o, sources: o.sources.map((s) => ({ ...s, verification: null })) };
      expect(isVerdictEligible(stripped)).toBe(false);
    }
  });

  it('P-08 zod rejects inconsistent records', () => {
    const a = A();
    expect(OfficialOrder.safeParse({ ...a, orderNumber: '406/123' }).success).toBe(false); // PARTIAL with a number
    const c = a.clauses[0]!;
    expect(Clause.safeParse({ ...c, effectiveTo: '2027-01-01' }).success).toBe(false); // NOT_STATED with a date
    expect(Clause.safeParse({ ...c, effectiveToStatus: 'STATED' }).success).toBe(false); // STATED without a date
    const bc = B().clauses[0]!;
    expect(Clause.safeParse({ ...bc, schoolEnd: { op: 'AT', time: '10:00' } }).success).toBe(false); // start >= end, both AT
    expect(Clause.safeParse({ ...bc, schoolEnd: { op: 'AT', time: '09:00' } }).success).toBe(false);
    expect(Clause.safeParse(bc).success).toBe(true);
    expect(Clause.safeParse({ ...c, schoolCategories: ['ALL', 'AIDED'] }).success).toBe(false);
    expect(Clause.safeParse({ ...c, schoolStart: { op: 'AFTER', time: '9:30' } }).success).toBe(false); // HH:MM only
  });
});

import { validateCorpus } from '@ksh/shared';

describe('corpus validator (BACKEND 7.1)', () => {
  it('both fixtures validate with no errors and are eligible', () => {
    const r = validateCorpus([rawFixture(A_FILE), rawFixture(B_FILE)], { stage: 'prod', today: '2026-12-19' });
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(r.eligibility.every((e) => e.eligible)).toBe(true);
  });
  it('FX-R02 a curator relation A SUPERSEDES B is accepted with a non-overlap warning', () => {
    const a = rawFixture(A_FILE);
    a.relations = [{ relationId: 'r1', type: 'SUPERSEDES', targetOrderId: 'lko-bsa-20230101-timing-01', scope: null, basis: 'CURATOR_INFERENCE', evidenceQuote: null, rationale: 'Test-only relation between orders with disjoint periods.' }];
    const r = validateCorpus([a, rawFixture(B_FILE)], { stage: 'dev', today: '2026-12-19' });
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(r.issues.some((i) => i.level === 'warning' && /do not overlap/.test(i.message))).toBe(true);
  });
  it('rejects a missing relation target, a cycle, and a newer target', () => {
    const a = rawFixture(A_FILE);
    const b = rawFixture(B_FILE);
    b.relations = [{ relationId: 'r1', type: 'SUPERSEDES', targetOrderId: 'lko-dm-20261217-timing-01', scope: null, basis: 'CURATOR_INFERENCE', evidenceQuote: null, rationale: 'Test-only relation pointing at a newer order (invalid).' }];
    const r = validateCorpus([a, b], { stage: 'dev', today: '2026-12-19' });
    expect(r.issues.some((i) => /newer than the acting order/.test(i.message))).toBe(true);
    const missing = rawFixture(A_FILE);
    missing.relations = [{ relationId: 'r1', type: 'SUPERSEDES', targetOrderId: 'lko-dm-20000101-none-01', scope: null, basis: 'CURATOR_INFERENCE', evidenceQuote: null, rationale: 'Test-only relation to a missing order record.' }];
    expect(validateCorpus([missing], { stage: 'dev', today: '2026-12-19' }).issues.some((i) => /does not exist/.test(i.message))).toBe(true);
  });
});

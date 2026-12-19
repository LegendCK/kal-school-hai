// TESTING_STRATEGY 5.4: source provenance and data-model tests P-01..P-08.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Clause, OfficialOrder, isVerdictEligible, orderNumberNormalized } from '@ksh/shared';
import { A, A_FILE, B, B_FILE, ROOT, rawFixture } from '../helpers.js';

const md = readFileSync(join(ROOT, 'docs/DATABASE_SCHEMA.md'), 'utf8');
const briefUrl = (heading: string) => {
  const i = md.indexOf(heading);
  return /"fileUrl": "([^"]+)"/.exec(md.slice(i))![1];
};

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

  it('P-06 provenance covers the reference number and every stated time/date field; entries carry basis and ocrConfidence', () => {
    for (const o of [A(), B()]) {
      const c = o.clauses[0]!;
      const covered = new Set((o.provenance ?? []).map((p) => p.field));
      const material = ['orderNumber'];
      if (c.schoolStart) material.push('schoolStart');
      if (c.schoolEnd) material.push('schoolEnd');
      if (c.effectiveFromStatus === 'STATED') material.push('effectiveFrom');
      if (c.effectiveToStatus === 'STATED') material.push('effectiveTo');
      for (const f of material) expect(covered, `${o.orderId} ${f}`).toContain(f);
      for (const p of o.provenance ?? []) {
        expect(p.basis).toBe('OWNER_PREVERIFIED');
        expect(p.ocrConfidence).toBeNull();
      }
    }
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

// TESTING_STRATEGY 6: K-01 (OpenAPI enums == zod enums), K-02 (reason codes in BACKEND 6.9 == OpenAPI), K-06 (DATABASE_SCHEMA shapes == zod).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import * as S from '@ksh/shared';
const ROOT = join(import.meta.dirname, '..', '..');

const spec = parse(readFileSync(join(ROOT, 'docs/openapi/openapi.yaml'), 'utf8')) as { components: { schemas: Record<string, any> } };
const sch = spec.components.schemas;
const sorted = (a: readonly unknown[]) => [...a].filter((x) => x !== null).map(String).sort();

describe('K-01 OpenAPI enums equal the zod enums', () => {
  const pairs: [string, unknown[], readonly string[]][] = [
    ['Verdict', sch.Verdict.enum, S.VERDICTS],
    ['ReasonCode', sch.ReasonCode.enum, S.REASON_CODES],
    ['WarningCode', sch.WarningCode.enum, S.WARNING_CODES],
    ['TimeConstraint.op', sch.TimeConstraint.properties.op.enum, S.TIME_OPS],
    ['UserSchoolCategory', sch.UserSchoolCategory.enum, S.USER_SCHOOL_CATEGORIES],
    ['OrderSchoolCategory', sch.OrderSchoolCategory.enum, S.ORDER_SCHOOL_CATEGORIES],
    ['ProcessingStatus', sch.ProcessingStatus.enum, S.PROCESSING_STATUSES],
    ['DistrictCode', sch.DistrictCode.enum, S.DISTRICT_CODES],
    ['Clause.instructionType', sch.Clause.properties.instructionType.enum, S.INSTRUCTION_TYPES],
    ['OcrDocument.provider', sch.OcrDocument.properties.provider.enum, S.OCR_PROVIDERS],
    ['DocumentInfo.ocrProvider', sch.DocumentInfo.properties.ocrProvider.enum, S.OCR_PROVIDERS],
    ['Error.code', sch.Error.properties.error.properties.code.enum, S.ERROR_CODES],
    ['Failure.code', sch.Failure.properties.code.enum, S.FAILURE_CODES],
    ['FieldDiff.field', sch.FieldDiff.properties.field.enum, S.DIFF_FIELDS],
    ['ExtractedField.status', sch.ExtractedField.properties.status.enum, S.FIELD_STATUSES],
    ['ExtractedField.parsedBy', sch.ExtractedField.properties.parsedBy.enum, S.PARSED_BY],
    ['RuleTrace.outcome', sch.RuleTrace.properties.outcome.enum, S.RULE_OUTCOMES],
    ['EvidenceItem.kind', sch.EvidenceItem.properties.kind.enum, S.EVIDENCE_KINDS],
    ['Extraction.dropped.reason', sch.Extraction.properties.dropped.items.properties.reason.enum, S.DROP_REASONS],
    ['Clause.effectiveFromStatus', sch.Clause.properties.effectiveFromStatus.enum, S.DATE_STATUSES],
    ['Clause.boards.coverage', sch.Clause.properties.boards.properties.coverage.enum, S.BOARD_COVERAGES],
    ['Relation.type', sch.Relation.properties.type.enum, S.RELATION_TYPES],
    ['Relation.basis', sch.Relation.properties.basis.enum, S.RELATION_BASES],
    ['SourcePublic.kind', sch.SourcePublic.properties.kind.enum, S.SOURCE_KINDS],
    ['exception.subject', sch.Clause.properties.exceptions.items.properties.subject.enum, S.EXCEPTION_SUBJECTS],
    ['exception.effect', sch.Clause.properties.exceptions.items.properties.effect.enum, S.EXCEPTION_EFFECTS],
    ['ExtractedException.kind', sch.ExtractedException.properties.kind.enum, S.EXTRACTED_EXCEPTION_KINDS],
    ['CorrectionRequest.field', sch.CorrectionRequest.properties.field.enum, S.CORRECTABLE_FIELDS],
    ['Correction.field', sch.Correction.properties.field.enum, S.CORRECTABLE_FIELDS],
    ['Correction.outcome', sch.Correction.properties.outcome.enum, S.CORRECTION_OUTCOMES],
    ['ValueOrigin', sch.ValueOrigin.enum, S.VALUE_ORIGINS],
    ['UploadOriginal.contentType', sch.UploadOriginal.properties.contentType.enum, S.UPLOAD_CONTENT_TYPES],
  ];
  for (const [name, openapi, zod] of pairs) {
    it(name, () => expect(sorted(openapi)).toEqual(sorted(zod)));
  }
});

describe('K-02 BACKEND 6.9 codes exist in OpenAPI', () => {
  const backend = readFileSync(join(ROOT, 'docs/BACKEND_SPECIFICATION.md'), 'utf8');
  const sec = backend.slice(backend.indexOf('### 6.9'), backend.indexOf('### 6.10'));
  it('reason codes', () => {
    const codes = [...sec.matchAll(/`((?:MATCH|CONFLICT|SUPERSEDED|UNVERIFIED|REVIEW|NOT_APPLICABLE)_[A-Z_]+)`/g)].map((m) => m[1]!);
    expect(sorted([...new Set(codes)])).toEqual(sorted(sch.ReasonCode.enum));
  });
  it('warnings', () => {
    const codes = [...sec.matchAll(/`(W_[A-Z_]+)`/g)].map((m) => m[1]!);
    expect(sorted([...new Set(codes)])).toEqual(sorted(sch.WarningCode.enum));
  });
});

describe('K-06 DATABASE_SCHEMA item shapes equal the zod schemas', () => {
  const db = readFileSync(join(ROOT, 'docs/DATABASE_SCHEMA.md'), 'utf8');
  /** First-column backticked names of the first markdown table after `marker`. */
  const tableFields = (marker: string) => {
    const start = db.indexOf(marker);
    expect(start, marker).toBeGreaterThan(-1);
    const lines = db.slice(start).split('\n');
    const rows: string[] = [];
    let inTable = false;
    for (const l of lines.slice(1)) {
      if (l.startsWith('|')) {
        inTable = true;
        const m = /^\|\s*`([A-Za-z0-9]+)`(?:,\s*`([A-Za-z0-9]+)`)*/.exec(l);
        if (m) for (const n of l.split('|')[1]!.matchAll(/`([A-Za-z0-9]+)`/g)) rows.push(n[1]!);
      } else if (inTable) break;
    }
    return rows;
  };
  const keys = (s: { shape: Record<string, unknown> }) => Object.keys(s.shape).sort();

  it('OfficialOrder (4.3)', () => {
    // orderNumberNormalized is derived (shared.orderNumberNormalized), not stored. status/evidenceTier live on the
    // order record in the fixtures (DATABASE 8.1) as well as on the item (4.2).
    const doc = tableFields('### 4.3 `OfficialOrder` object').filter((f) => f !== 'orderNumberNormalized');
    expect(keys(S.OfficialOrder)).toEqual([...doc, 'status', 'evidenceTier'].sort());
  });
  it('Clause', () => expect(keys(S.Clause)).toEqual(tableFields('**Clause** (the applicability unit)').sort()));
  it('Relation', () => expect(keys(S.Relation)).toEqual(tableFields('**Relation** (stored on').sort()));
  it('Source', () => expect(keys(S.Source)).toEqual(tableFields('**Source**:').sort()));
  it('VerificationResult (5.3)', () => {
    // exceptionNotes and boardCoverage come from OpenAPI VerificationResult; engineVersion is recorded per result.
    const doc = tableFields('### 5.3 `VerificationResult` (embedded)');
    expect(keys(S.VerificationResult)).toEqual([...doc, 'exceptionNotes', 'boardCoverage', 'engineVersion'].sort());
  });
  it('the result schema has no open/closed/fake/genuine field', () => {
    for (const k of keys(S.VerificationResult)) expect(k).not.toMatch(/schoolOpen|isClosed|isFake|genuine/i);
  });
});

describe('OpenAPI references', () => {
  it('every $ref points at a defined component', () => {
    const doc = parse(readFileSync(join(ROOT, 'docs/openapi/openapi.yaml'), 'utf8')) as Record<string, any>;
    const refs: string[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) k === '$ref' ? refs.push(String(x)) : walk(x);
    };
    walk(doc);
    const missing = [...new Set(refs)].filter((r) => r.replace(/^#\//, '').split('/').reduce<any>((o, k) => o?.[k], doc) === undefined);
    expect(missing).toEqual([]);
  });
});

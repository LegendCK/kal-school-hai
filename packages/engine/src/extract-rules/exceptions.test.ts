// Exceptions in the uploaded order (contract C12, owner-approved 19 Dec 2026). SYNTHETIC TEXT: school names are
// invented. An exception is kept, with its exact text, holder, scope, conditions and line evidence, and is never an
// instruction. Cases marked "guard" passed before the change; the rest failed on the earlier extractor.
import { describe, expect, it } from 'vitest';
import { ExtractedDocument, type OcrDocument } from '@ksh/shared';
import { extractRules } from './index.js';

const ocr = (lines: string[]): OcrDocument => ({
  schemaVersion: '1',
  provider: 'fixture',
  providerVersion: 'test',
  createdAt: '2026-12-19T00:00:00Z',
  meanConfidence: null,
  pages: [{ page: 1, widthPx: null, heightPx: null, lines: lines.map((text, i) => ({ lineId: `p1-l${String(i + 1).padStart(2, '0')}`, text, confidence: null, bbox: null })) }],
});
const head = ['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', 'आदेश', 'जनपद लखनऊ के समस्त विद्यालयों में कक्षा 1 से 8 तक दिनांक 11.01.2024 से 13.01.2024 तक अवकाश घोषित किया जाता है।'];
const x = (lines: string[]) => extractRules(ocr(lines)).document;

describe('exceptions are extracted, with evidence, and are never instructions', () => {
  it('a named-school permission in the copy list keeps its exact text, holder, scope, conditions and lines', () => {
    const d = x([...head, 'जिलाधिकारी, लखनऊ', 'प्रतिलिपि:-', '1. जिला विद्यालय निरीक्षक, लखनऊ को अनुपालनार्थ।', '2. प्रधानाचार्य, Green Valley Public School, लखनऊ को 12.01.2024 को कक्षा 9 से 12 तक', 'की प्रयोगात्मक परीक्षा हेतु विद्यालय खोलने की अनुमति दी जाती है।']);
    expect(d.instructions).toHaveLength(1);
    expect(d.exceptions).toHaveLength(1);
    const e = d.exceptions![0]!;
    expect(e).toMatchObject({
      exceptionId: 'x1',
      kind: 'NAMED_SCHOOL_PERMISSION',
      text: 'प्रधानाचार्य, Green Valley Public School, लखनऊ को 12.01.2024 को कक्षा 9 से 12 तक की प्रयोगात्मक परीक्षा हेतु विद्यालय खोलने की अनुमति दी जाती है',
      page: 1,
      lineIds: ['p1-l08', 'p1-l09'],
      inDistributionList: true,
      openEndedScope: false,
    });
    expect(e.holder).toMatchObject({ status: 'FOUND', value: 'प्रधानाचार्य, Green Valley Public School, लखनऊ', lineIds: ['p1-l08'] });
    expect(e.scope.classRange).toMatchObject({ status: 'FOUND', value: { lo: 9, hi: 12 } });
    expect(e.conditions.effectiveFrom).toMatchObject({ status: 'FOUND', value: '2024-01-12' });
    expect(e.conditions.effectiveTo).toMatchObject({ status: 'FOUND', value: '2024-01-12' });
  });

  it('English: a principal permitted to hold classes is a named-school exception in the body', () => {
    const d = x(['Office of the District Magistrate, Lucknow', 'Date 10.01.2024', 'All schools of classes 1 to 8 shall remain closed from 11.01.2024 to 13.01.2024.', 'The Principal, Hill Side Academy is permitted to hold classes 6 to 8 from 11.01.2024 to 12.01.2024.']);
    expect(d.instructions).toHaveLength(1);
    expect(d.exceptions).toMatchObject([{ kind: 'NAMED_SCHOOL_PERMISSION', inDistributionList: false, holder: { status: 'FOUND', value: 'Principal, Hill Side Academy' } }]);
    expect(d.exceptions![0]!.conditions.effectiveFrom.value).toBe('2024-01-11');
    expect(d.exceptions![0]!.conditions.effectiveTo.value).toBe('2024-01-12');
  });

  it('"परिषदीय विद्यालयों में … यथावत रहेगा" is CATEGORY_UNCHANGED for government schools', () => {
    const d = x([...head, 'परिषदीय विद्यालयों में शीतकालीन अवकाश यथावत रहेगा।']);
    expect(d.instructions).toHaveLength(1);
    expect(d.exceptions).toMatchObject([{ kind: 'CATEGORY_UNCHANGED', holder: { status: 'ABSENT' }, scope: { schoolCategories: { status: 'FOUND', value: ['GOVERNMENT'] } } }]);
  });

  it('a category sentence with a class range that says "unchanged" is an exception, not a closure instruction', () => {
    const d = x([...head, 'कक्षा 1 से 8 तक के परिषदीय विद्यालयों में शीतकालीन अवकाश यथावत रहेगा।']);
    expect(d.instructions).toHaveLength(1);
    expect(d.exceptions).toMatchObject([{ kind: 'CATEGORY_UNCHANGED', scope: { classRange: { value: { lo: 1, hi: 8 } } } }]);
  });

  it('English "parishadiya schools remain unchanged" (Fixture B wording) is CATEGORY_UNCHANGED, government', () => {
    const d = x(['Office of the Basic Education Officer, Lucknow', 'Letter No. 7544/2022-23 Dated 01.01.2023', 'In aided and recognised schools, Classes 1 to 8 will run from 10:00 AM to 2:00 PM.', 'Winter vacations in parishadiya schools remain unchanged.']);
    expect(d.exceptions).toMatchObject([{ kind: 'CATEGORY_UNCHANGED', scope: { schoolCategories: { value: ['GOVERNMENT'] } } }]);
  });

  it('guard: a danda right after the keyword ("… यथावत।") still gives the exception', () => {
    expect(x([...head, 'परिषदीय विद्यालयों में शीतकालीन अवकाश यथावत।']).exceptions).toMatchObject([{ kind: 'CATEGORY_UNCHANGED' }]);
  });

  it('"… पर लागू नहीं होगा" is NOT_COVERED', () => {
    const d = x([...head, 'यह आदेश सहायता प्राप्त विद्यालयों पर लागू नहीं होगा।']);
    expect(d.exceptions).toMatchObject([{ kind: 'NOT_COVERED', scope: { schoolCategories: { value: ['AIDED'] } } }]);
  });

  it('open-ended wording ("अन्य … आदि") is flagged: the set of schools is not closed', () => {
    const d = x([...head, 'परिषदीय एवं अन्य विद्यालयों आदि में शीतकालीन अवकाश यथावत रहेगा।']);
    expect(d.exceptions![0]!.openEndedScope).toBe(true);
  });

  it('several dates in an exception sentence: dates AMBIGUOUS, nothing chosen', () => {
    const d = x([...head, 'पत्र 05.01.2024 के क्रम में प्रधानाचार्य, River Bank School को 12.01.2024 को विद्यालय खोलने की अनुमति दी जाती है।']);
    const c = d.exceptions![0]!.conditions;
    expect(c.effectiveFrom.status).toBe('AMBIGUOUS');
    expect(c.effectiveTo.status).toBe('AMBIGUOUS');
  });

  it('a cited letter\'s date beside a stated range: still AMBIGUOUS, the range is not trusted on its own', () => {
    const d = x([...head, 'पत्र 05.01.2024 के क्रम में प्रधानाचार्य, River Bank School को 11.01.2024 से 12.01.2024 तक विद्यालय खोलने की अनुमति दी जाती है।']);
    expect(d.exceptions![0]!.conditions.effectiveFrom).toMatchObject({ status: 'AMBIGUOUS', candidates: ['2024-01-05', '2024-01-11', '2024-01-12'] });
  });

  it('date forms: "X से" opens a range, "on X" is that day, a two-digit year stays a candidate only', () => {
    const from = x([...head, 'प्रधानाचार्य, River Bank School को 12.01.2024 से विद्यालय खोलने की अनुमति दी जाती है।']).exceptions![0]!.conditions;
    expect(from.effectiveFrom).toMatchObject({ status: 'FOUND', value: '2024-01-12' });
    expect(from.effectiveTo.status).toBe('ABSENT');
    const on = x([...head, 'The Principal, River Bank School is permitted to open the school on 12.01.2024.']).exceptions![0]!.conditions;
    expect([on.effectiveFrom.value, on.effectiveTo.value]).toEqual(['2024-01-12', '2024-01-12']);
    const two = x([...head, 'प्रधानाचार्य, River Bank School को 12.01.24 एवं 13.01.2024 को विद्यालय खोलने की अनुमति दी जाती है।']).exceptions![0]!.conditions;
    expect(two.effectiveFrom).toMatchObject({ status: 'AMBIGUOUS', candidates: ['2024-01-12', '2024-01-13'] });
  });

  it('a holder with no addressing word or verb after it runs to the end of the sentence', () => {
    const e = x([...head, 'विशेष छूट: प्रधानाचार्य, River Bank School।']).exceptions![0]!;
    expect(e.holder.value).toBe('प्रधानाचार्य, River Bank School');
  });

  it('negative: "शेष निर्देश यथावत रहेंगे" and ordinary instructions are not exceptions; none found gives []', () => {
    expect(x([...head, 'शेष निर्देश यथावत रहेंगे।']).exceptions).toEqual([]);
    expect(x(head).exceptions).toEqual([]);
  });

  it('guard: the instruction itself is unchanged by the exception sentence', () => {
    const plain = x(head).instructions;
    expect(x([...head, 'परिषदीय विद्यालयों में शीतकालीन अवकाश यथावत रहेगा।']).instructions).toEqual(plain);
  });
});

describe('the exceptions field survives validation (additive contract)', () => {
  it('a parsed extraction keeps exceptions (zod would strip an unknown key)', () => {
    const d = x([...head, 'परिषदीय विद्यालयों में शीतकालीन अवकाश यथावत रहेगा।']);
    const p = ExtractedDocument.parse(JSON.parse(JSON.stringify(d)));
    expect(p.exceptions).toEqual(d.exceptions);
  });

  it('an older extraction without the field still parses, and the field stays absent', () => {
    const { exceptions: _drop, ...old } = x(head);
    const p = ExtractedDocument.parse(old);
    expect('exceptions' in p).toBe(false);
  });
});

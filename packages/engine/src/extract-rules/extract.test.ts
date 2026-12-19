// Rule extractor edge cases (BACKEND 5.3): when more than one plausible candidate exists the field is AMBIGUOUS,
// never silently picked. RECONSTRUCTED / SYNTHETIC TEXT, not any government's wording.
import { describe, expect, it } from 'vitest';
import type { OcrDocument } from '@ksh/shared';
import { extractRules, sentences } from './index.js';

const ocr = (lines: string[], confidence: number | null = null): OcrDocument => ({
  schemaVersion: '1',
  provider: 'fixture',
  providerVersion: 'test',
  createdAt: '2026-12-19T00:00:00Z',
  meanConfidence: confidence,
  pages: [{ page: 1, widthPx: null, heightPx: null, lines: lines.map((text, i) => ({ lineId: `p1-l${String(i + 1).padStart(2, '0')}`, text, confidence, bbox: null })) }],
});

describe('issue date', () => {
  it('two different labelled dates in header contexts -> AMBIGUOUS with both candidates and distinctIssueDatesFound = 2', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Dated 17.12.2026', 'ORDER', 'Dated 19.12.2026', 'Classes 1 to 8 begin after 9:30 AM.'])).document;
    expect(d.issueDate.status).toBe('AMBIGUOUS');
    expect(d.issueDate.candidates).toEqual(['2026-12-17', '2026-12-19']);
    expect(d.signals.distinctIssueDatesFound).toBe(2);
  });
  it('without a label, the last date in the header is used', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', '17.12.2026', 'ORDER', 'Classes 1 to 8 begin after 9:30 AM.'])).document;
    expect(d.issueDate).toMatchObject({ status: 'FOUND', value: '2026-12-17', lineIds: ['p1-l02'] });
  });
  it('a dated reference to an earlier letter is not the issue date', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Dated 17.12.2026', 'With reference to the letter dated 10.12.2026.', 'Classes 1 to 8 begin after 9:30 AM.'])).document;
    expect(d.issueDate.value).toBe('2026-12-17');
    expect(d.signals.distinctIssueDatesFound).toBe(1);
  });
  it('no date at all -> ABSENT', () => expect(extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Classes 1 to 8 begin after 9:30 AM.'])).document.issueDate.status).toBe('ABSENT'));
});

describe('issuing authority', () => {
  it('header office and signature block naming different authorities -> AMBIGUOUS', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Dated 17.12.2026', 'Classes 1 to 8 begin after 9:30 AM.', 'x', 'y', 'Basic Education Officer, Lucknow'])).document;
    expect(d.issuerAuthority.status).toBe('AMBIGUOUS');
    expect(d.issuerAuthority.candidates).toEqual(['DM_LUCKNOW', 'BSA_LUCKNOW']);
  });
  it('an authority mentioned only in the body (approval) does not displace the issuing office', () => {
    const d = extractRules(ocr(['कार्यालय बेसिक शिक्षा अधिकारी, लखनऊ', 'दिनांक 01.01.2023', 'जिलाधिकारी महोदय के अनुमोदन से कक्षा 1 से 8 तक की कक्षाएं प्रातः 10:00 बजे से संचालित होंगी।', 'बेसिक शिक्षा अधिकारी, लखनऊ'])).document;
    expect(d.issuerAuthority.value).toBe('BSA_LUCKNOW');
  });
  it('no authority -> ABSENT', () => expect(extractRules(ocr(['Dated 17.12.2026', 'Classes 1 to 8 begin after 9:30 AM.'])).document.issuerAuthority.status).toBe('ABSENT'));
});

describe('reference number and signals', () => {
  it('a partial number is ABSENT but keeps its quote for traceability (N-10)', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Letter No. 406/...', 'Dated 17.12.2026'])).document;
    expect(d.orderNumber.status).toBe('ABSENT');
    expect(d.orderNumber.value).toBeNull();
    expect(d.orderNumber.quote).toContain('406');
  });
  it('two reference-number labels suggest more than one order block', () => {
    const d = extractRules(ocr(['पत्रांक: 12/2026 दिनांक 17.12.2026', 'कक्षा 1 से 8 तक प्रातः 9:30 बजे के बाद।', 'पत्रांक: 13/2026 दिनांक 17.12.2026'])).document;
    expect(d.signals.multipleOrderBlocksSuspected).toBe(true);
  });
  it('supersession wording is recorded with the referenced date and number (informational only)', () => {
    const d = extractRules(ocr(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 20.12.2026', 'पूर्व आदेश पत्रांक: 123/2026 दिनांक 10.12.2026 निरस्त किया जाता है।'])).document;
    expect(d.supersessionReferences).toHaveLength(1);
    expect(d.supersessionReferences[0]).toMatchObject({ referencedDate: '2026-12-10', referencedNumber: '123/2026' });
  });
  it('language detection: Hindi, English, mixed', () => {
    expect(extractRules(ocr(['कक्षा 1 से 8 तक की कक्षाएं संचालित होंगी'])).document.signals.languageDetected).toBe('hi');
    expect(extractRules(ocr(['Classes 1 to 8 will run'])).document.signals.languageDetected).toBe('en');
    expect(extractRules(ocr(['Classes 1 to 8 कक्षाएं संचालित'])).document.signals.languageDetected).toBe('mixed');
  });
  it('an empty page gives an empty extraction and zero readable characters', () => {
    const x = extractRules(ocr(['   ', '']));
    expect(x.textChars).toBe(0);
    expect(x.alnumRatio).toBe(0);
    expect(x.document.instructions).toEqual([]);
  });
  it('field confidence is the minimum of the lines used', () => {
    const doc = ocr(['Office of the District Magistrate, Lucknow', 'Dated 17.12.2026', 'Classes 1 to 8 begin after 9:30 AM.'], 90);
    doc.pages[0]!.lines[2]!.confidence = 61;
    expect(extractRules(doc).document.instructions[0]!.schoolStart.ocrConfidence).toBe(61);
  });
});

describe('sentences', () => {
  it('splits at danda, semicolon and full stop, but not after "No." or inside numbers', () => {
    const t = 'letter no. 12/2026 dated 17.12.2026. classes begin after 9.30 a.m. today; next। last';
    const parts = sentences(t).map((s) => t.slice(s.start, s.end).trim());
    expect(parts).toEqual(['letter no. 12/2026 dated 17.12.2026', 'classes begin after 9.30 a.m. today', 'next', 'last']);
  });
});

describe('effective dates versus the issue date', () => {
  it('"w.e.f." and "till" dates become the instruction window and are never taken as the issue date', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Classes 1 to 8 begin after 9:30 AM w.e.f. 18.12.2026', 'and continue till 24.12.2026.'])).document;
    expect(d.issueDate.status).toBe('ABSENT');
    const ins = d.instructions[0]!;
    expect(ins.effectiveFrom.value).toBe('2026-12-18');
  });
  it('a stated range "from X to Y" in the header region is not read as the issue date', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Dated 17.12.2026', 'Classes 1 to 8 begin after 9:30 AM from 18.12.2026 to 24.12.2026.'])).document;
    expect(d.issueDate).toMatchObject({ status: 'FOUND', value: '2026-12-17' });
    expect(d.instructions[0]).toMatchObject({ effectiveFrom: { value: '2026-12-18' }, effectiveTo: { value: '2026-12-24' } });
  });
});

describe('supersession references (informational only)', () => {
  it('cited number and date may follow the cancellation word', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Dated 20.12.2026', 'The following is cancelled: order no. 77/2026 dated 11.12.2026.'])).document;
    expect(d.supersessionReferences[0]).toMatchObject({ referencedDate: '2026-12-11', referencedNumber: '77/2026' });
    expect(d.issueDate.value).toBe('2026-12-20');
  });
  it('wording without a legible number or date records nulls, never a guess', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Dated 20.12.2026', 'All earlier instructions are revoked.'])).document;
    expect(d.supersessionReferences[0]).toMatchObject({ referencedDate: null, referencedNumber: null });
  });
});

describe('authority and number variants', () => {
  it('an authority named only in the signature block is used', () => {
    const d = extractRules(ocr(['Dated 17.12.2026', 'ORDER', 'x', 'y', 'z', 'Classes 1 to 8 begin after 9:30 AM.', 'District Magistrate, Lucknow'])).document;
    expect(d.issuerAuthority).toMatchObject({ status: 'FOUND', value: 'DM_LUCKNOW' });
  });
  it('an English "Ref. No." label is stripped from the reference number', () => {
    const d = extractRules(ocr(['Office of the District Magistrate, Lucknow', 'Ref. No. 406/ST/2026', 'Dated 17.12.2026'])).document;
    expect(d.orderNumber).toMatchObject({ status: 'FOUND', value: '406/ST/2026' });
  });
});

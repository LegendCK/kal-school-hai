// Exception applicability through verify() (owner decision, 19 Dec 2026). An extracted exception never changes the
// document-match verdict by itself, but a material exception that may cover the parent's school, class or date and
// cannot be resolved from the order's own words gives REVIEW_REQUIRED (REVIEW_EXCEPTION_UNRESOLVED).
// SYNTHETIC TEXT laid out like a real DM order and stating Fixture A's facts; school names are invented.
import { describe, expect, it } from 'vitest';
import type { OcrDocument } from '@ksh/shared';
import { q } from '../helpers.js';
import { runEngine } from './helpers.js';

const doc = (lines: string[], confidence = 90, low: string[] = []): OcrDocument => ({
  schemaVersion: '1',
  provider: 'tesseract',
  providerVersion: 'test',
  createdAt: '2026-12-19T00:00:00Z',
  meanConfidence: confidence,
  pages: [
    {
      page: 1,
      widthPx: 1000,
      heightPx: 1400,
      lines: lines.map((text, i) => ({ lineId: `p1-l${String(i + 1).padStart(2, '0')}`, text, confidence: low.includes(text) ? 40 : confidence, bbox: null })),
    },
  ],
});

const order = (time = 'प्रातः 09:30 बजे के पश्चात ही') => [
  'कार्यालय जिलाधिकारी, लखनऊ',
  'पत्रांक : 406/ओ0एस0डी0/2026',
  'दिनांक : 17.12.2026',
  'आदेश',
  'जनपद लखनऊ में शीतलहर/घना कोहरा होने के कारण सभी विद्यालयों (समस्त बोर्ड से संचालित विद्यालय) के',
  `प्री-प्राइमरी से 12 तक की कक्षाओं का संचालन ${time} प्रारम्भ`,
  'किया जाना सुनिश्चित करें।',
  'जिलाधिकारी, लखनऊ।',
  'प्रतिलिपि :-',
  '1. जिला विद्यालय निरीक्षक, जिला बेसिक शिक्षा अधिकारी, लखनऊ को अनुपालनार्थ।',
];
const permit = (when: string) => `2. प्रधानाचार्य, Green Valley Public School, लखनऊ को ${when} प्रातः 08:00 बजे से विद्यालय संचालित करने की अनुमति दी जाती है।`;
const govt = q(5, 'GOVERNMENT', '2026-12-19');

describe('named-school exception and the parent\'s selection', () => {
  it('a named-school permission covering the parent\'s date and class: REVIEW_REQUIRED, not MATCH', () => {
    const { x, result } = runEngine(doc([...order(), permit('19.12.2026 को कक्षा 1 से 8 तक')]), govt);
    expect(x.document.exceptions).toHaveLength(1);
    expect(result.verdict).toBe('REVIEW_REQUIRED');
    expect(result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
    expect(result.matchedOrderId).toBe('lko-dm-20261217-timing-01');
    // The exception's own words are evidence in the result.
    expect(result.evidence.some((e) => e.ref.field === 'exceptions' && e.quote?.includes('Green Valley Public School'))).toBe(true);
  });

  it('a named-school permission with no date or class: the parent\'s school is unknown, so unresolved', () => {
    expect(runEngine(doc([...order(), permit('')]), govt).result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });

  it('the same permission on another date: resolved by the order\'s own words, MATCH unchanged', () => {
    const { x, result } = runEngine(doc([...order(), permit('20.12.2026 को कक्षा 1 से 8 तक')]), govt);
    expect(x.document.exceptions).toHaveLength(1);
    expect(result.verdict).toBe('MATCH');
    expect(result.trace.find((t) => t.ruleId === 'E-1')).toMatchObject({ outcome: 'PASS' });
  });

  it('the same permission for other classes: resolved, MATCH unchanged', () => {
    expect(runEngine(doc([...order(), permit('19.12.2026 को कक्षा 9 से 12 तक')]), govt).result.verdict).toBe('MATCH');
  });

  it('a named school is never resolved by category: a category word in its sentence does not exclude the parent', () => {
    const line = '2. प्रधानाचार्य, Green Valley सहायता प्राप्त विद्यालय, लखनऊ को विद्यालय संचालित करने की अनुमति दी जाती है।';
    expect(runEngine(doc([...order(), line]), govt).result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });

  it('a date read with low OCR confidence does not resolve the exception', () => {
    const line = permit('20.12.2026 को कक्षा 1 से 8 तक');
    expect(runEngine(doc([...order(), line], 90, [line]), govt).result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });
});

describe('category exceptions', () => {
  const unchanged = 'परिषदीय विद्यालयों में शीतकालीन अवकाश यथावत रहेगा।';

  it('government schools excepted and the parent chose a government school: REVIEW_REQUIRED', () => {
    expect(runEngine(doc([...order(), unchanged]), govt).result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });

  it('government schools excepted and the parent chose an aided school: MATCH unchanged', () => {
    expect(runEngine(doc([...order(), unchanged]), q(5, 'AIDED', '2026-12-19')).result.verdict).toBe('MATCH');
  });

  it('open-ended wording cannot be resolved by category', () => {
    const open = 'परिषदीय एवं अन्य विद्यालयों आदि में शीतकालीन अवकाश यथावत रहेगा।';
    expect(runEngine(doc([...order(), open]), q(5, 'AIDED', '2026-12-19')).result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });
});

describe('school type and providers without field confidence', () => {
  const unchanged = 'परिषदीय विद्यालयों में शीतकालीन अवकाश यथावत रहेगा।';

  it('"not sure" of the school type: a category exception cannot be resolved', () => {
    expect(runEngine(doc([...order(), unchanged]), q(5, 'NOT_SURE', '2026-12-19')).result.reasonCodes).toEqual(['REVIEW_EXCEPTION_UNRESOLVED']);
  });

  it('a provider without field confidence (text layer, fixture): FOUND words still resolve, MATCH unchanged', () => {
    const d = { ...doc([...order(), unchanged]), provider: 'fixture' as const, meanConfidence: null };
    d.pages[0]!.lines.forEach((l) => (l.confidence = null));
    expect(runEngine(d, q(5, 'AIDED', '2026-12-19')).result.verdict).toBe('MATCH');
  });
});

describe('an exception alone never changes the document-match verdict', () => {
  it('a differing time stays CONFLICT, whatever exception the upload states', () => {
    const { result } = runEngine(doc([...order('प्रातः 10:00 बजे के पश्चात ही'), permit('19.12.2026 को कक्षा 1 से 8 तक')]), govt);
    expect(result.verdict).toBe('CONFLICT');
  });

  it('guard: without exceptions the order is a MATCH, and E-1 is skipped', () => {
    const { result } = runEngine(doc(order()), govt);
    expect(result.verdict).toBe('MATCH');
    expect(result.trace.find((t) => t.ruleId === 'E-1')).toMatchObject({ outcome: 'SKIP' });
  });
});

// End to end through the unchanged verify(): text laid out like a real DM order read by OCR (letterhead, title,
// wrapped body, signature, copy list). SYNTHETIC TEXT modelled on real constructions, stating Fixture A's facts.
import { describe, expect, it } from 'vitest';
import type { OcrDocument } from '@ksh/shared';
import { q } from '../helpers.js';
import { runEngine } from './helpers.js';

const doc = (lines: string[], confidence = 90): OcrDocument => ({
  schemaVersion: '1',
  provider: 'tesseract',
  providerVersion: 'test',
  createdAt: '2026-12-19T00:00:00Z',
  meanConfidence: confidence,
  pages: [{ page: 1, widthPx: 1000, heightPx: 1400, lines: lines.map((text, i) => ({ lineId: `p1-l${String(i + 1).padStart(2, '0')}`, text, confidence, bbox: null })) }],
});

const order = (opts: { date?: string; time?: string } = {}) => [
  'कार्यालय जिलाधिकारी, लखनऊ',
  'पत्रांक : 406/ओ0एस0डी0/2026',
  `दिनांक : ${opts.date ?? '17.12.2026'}`,
  'आदेश',
  'जनपद लखनऊ में शीतलहर/घना कोहरा होने के कारण सभी विद्यालयों (समस्त बोर्ड से संचालित विद्यालय) के',
  `प्री-प्राइमरी से 12 तक की कक्षाओं का संचालन ${opts.time ?? 'प्रातः 09:30 बजे के पश्चात ही'} प्रारम्भ`,
  'किया जाना सुनिश्चित करें।',
  'जिलाधिकारी, लखनऊ।',
  'प्रतिलिपि :-',
  '1. जिला विद्यालय निरीक्षक, जिला बेसिक शिक्षा अधिकारी, लखनऊ को अनुपालनार्थ।',
];
const query = q(5, 'GOVERNMENT', '2026-12-19');

describe('real-style order through the engine', () => {
  it('readable date and wording matching Fixture A: MATCH', () => {
    const { x, result } = runEngine(doc(order()), query);
    expect(x.document.issuerAuthority.value).toBe('DM_LUCKNOW');
    expect(x.document.instructions).toHaveLength(1);
    expect(result.verdict).toBe('MATCH');
  });

  it('OCR dropped the colon ("0930 बजे"): same facts, MATCH', () => {
    expect(runEngine(doc(order({ time: 'प्रात: 0930 बजे के पश्चात ही' })), query).result.verdict).toBe('MATCH');
  });

  it('handwritten date not read: REVIEW_REQUIRED with REVIEW_MISSING_ISSUE_DATE, nothing inferred', () => {
    const lines = order();
    lines[2] = 'दिनांक :';
    lines[1] = 'पत्रांक : ww /ओ0एस0डी0/202';
    const { x, result } = runEngine(doc(lines), query);
    expect(x.document.issueDate.status).toBe('ABSENT');
    expect(x.document.orderNumber.status).toBe('ABSENT');
    expect(result.verdict).toBe('REVIEW_REQUIRED');
    expect(result.reasonCodes).toEqual(['REVIEW_MISSING_ISSUE_DATE']);
  });

  it('a different time than the official order is not a MATCH', () => {
    expect(runEngine(doc(order({ time: 'प्रातः 10:00 बजे के पश्चात ही' })), query).result.verdict).not.toBe('MATCH');
  });

  it('AT_OR_AFTER wording is not treated as the official AFTER', () => {
    const { x, result } = runEngine(doc(order({ time: 'प्रातः 09:30 बजे से पहले नहीं' })), query);
    expect(x.document.instructions[0]!.schoolStart.value).toEqual({ op: 'AT_OR_AFTER', time: '09:30' });
    expect(result.verdict).not.toBe('MATCH');
  });

  it('offices of another district in the copy list do not make a Lucknow order NOT_APPLICABLE', () => {
    const lines = [...order(), '2. जिलाधिकारी, कानपुर नगर को सूचनार्थ।', '3. मण्डलायुक्त, कानपुर मण्डल, कानपुर।'];
    const { x, result } = runEngine(doc(lines), query);
    expect(x.document.districtMentioned).toMatchObject({ status: 'FOUND', value: 'UP-LKO' });
    expect(result.verdict).toBe('MATCH');
  });

  it('two districts in the operative text: district unknown, REVIEW_REQUIRED with REVIEW_AMBIGUOUS_FIELD', () => {
    const lines = order();
    lines[4] = 'जनपद लखनऊ एवं जनपद कानपुर में शीतलहर/घना कोहरा होने के कारण सभी विद्यालयों (समस्त बोर्ड से संचालित विद्यालय) के';
    const { x, result } = runEngine(doc(lines), query);
    expect(x.document.districtMentioned.status).toBe('AMBIGUOUS');
    expect(result.verdict).toBe('REVIEW_REQUIRED');
    expect(result.reasonCodes).toEqual(['REVIEW_AMBIGUOUS_FIELD']);
  });
});

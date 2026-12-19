// District provenance (M3 review, 19 Dec 2026): the order's jurisdiction comes from its text, never from a web
// address or e-mail in it. A URL says where a copy is published, not which district the order governs.
// SYNTHETIC TEXT. Cases marked "guard" passed before the change; the rest failed on the earlier extractor.
import { describe, expect, it } from 'vitest';
import type { OcrDocument } from '@ksh/shared';
import { parseDistrict } from '../normalize/index.js';
import { extractRules } from './index.js';

const ocr = (lines: string[]): OcrDocument => ({
  schemaVersion: '1',
  provider: 'fixture',
  providerVersion: 'test',
  createdAt: '2026-12-19T00:00:00Z',
  meanConfidence: null,
  pages: [{ page: 1, widthPx: null, heightPx: null, lines: lines.map((text, i) => ({ lineId: `p1-l${String(i + 1).padStart(2, '0')}`, text, confidence: null, bbox: null })) }],
});
const body = 'कक्षा 1 से 8 तक के समस्त विद्यालयों में अवकाश घोषित किया जाता है।';

describe('district comes from the order text, not from web addresses', () => {
  it.each([
    'इस आदेश की प्रमाणिकता को जनपद की वेबसाइट www.lucknow.nic.in पर चेक किया जा सकता है।',
    'वेबसाइट http://lucknow.nic.in/document/order पर उपलब्ध',
    'वेबसाइट hitpi//lucknow-nic-in के मुख्य पृष्ठ पर', // as OCR read it on a real order
    'प्रति जनपद की www. lucknow.nic.n के मुख्य पृष्ठ पर', // as OCR read it on a real order
    'ईमेल: dm.lucknow@nic.in',
  ])('a Lucknow address alone is not the district: %s', (line) => {
    const d = extractRules(ocr(['कार्यालय जिलाधिकारी', 'दिनांक 10.01.2024', body, line])).document;
    expect(d.districtMentioned.status).toBe('ABSENT');
  });

  it('another district\'s order that links to the Lucknow portal is that district\'s', () => {
    const d = extractRules(ocr(['कार्यालय जिलाधिकारी, कानपुर', 'दिनांक 10.01.2024', body, 'वेबसाइट www.lucknow.nic.in पर उपलब्ध'])).document;
    expect(d.districtMentioned).toMatchObject({ status: 'FOUND', value: 'OTHER' });
  });

  it('the evidence quote is the whole district word from the order text', () => {
    const d = extractRules(ocr(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', body, 'वेबसाइट www.lucknow.nic.in'])).document;
    expect(d.districtMentioned).toMatchObject({ status: 'FOUND', value: 'UP-LKO', quote: 'लखनऊ', lineIds: ['p1-l01'] });
    expect(parseDistrict('district lucknow')).toMatchObject({ status: 'FOUND', start: 9, end: 16 });
  });

  it('guard: two districts named in the order text stay AMBIGUOUS, with the first as evidence', () => {
    expect(parseDistrict('जनपद कानपुर एवं जनपद लखनऊ में')).toMatchObject({ status: 'AMBIGUOUS', candidates: ['UP-LKO', 'OTHER'], start: 5, end: 11 });
  });

  it('guard: a district named in the text is still found', () => {
    expect(parseDistrict('जनपद लखनऊ में').value).toBe('UP-LKO');
    expect(parseDistrict('district lucknow').value).toBe('UP-LKO');
    expect(parseDistrict('जनपद कानपुर में').value).toBe('OTHER');
  });
});

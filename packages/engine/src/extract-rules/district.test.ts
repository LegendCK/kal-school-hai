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

// Jurisdiction (owner decision, 19 Dec 2026): a district named only in the distribution (प्रतिलिपि) list, or only in
// an office the order is addressed to, does not establish which district the order governs. The district comes from
// the issuing-office heading, the operative text (including an explicit jurisdiction statement) and the signature.
// When those still name more than one district it stays AMBIGUOUS, and the engine sends it to review (S-2).
describe('district comes from the heading, operative text and signature, not from the copy list', () => {
  const copyList = (...entries: string[]) => ['प्रतिलिपि: निम्नलिखित को सूचनार्थ एवं आवश्यक कार्यवाही हेतु प्रेषित।', ...entries];
  const district = (lines: string[]) => extractRules(ocr(lines)).document.districtMentioned;

  it('a district named only in the copy list does not establish jurisdiction: ABSENT, never OTHER', () => {
    const d = district(['कार्यालय जिलाधिकारी', 'दिनांक 10.01.2024', body, 'जिलाधिकारी', ...copyList('1. जिलाधिकारी, कानपुर नगर।', '2. मण्डलायुक्त, कानपुर मण्डल।')]);
    expect(d.status).toBe('ABSENT');
  });

  it('a Lucknow order copied to another district\'s officers is a Lucknow order', () => {
    const d = district(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', body, 'जिलाधिकारी, लखनऊ', ...copyList('1. जिलाधिकारी, कानपुर नगर।', '2. जिला विद्यालय निरीक्षक, कानपुर।')]);
    expect(d).toMatchObject({ status: 'FOUND', value: 'UP-LKO', lineIds: ['p1-l01'] });
  });

  it('an office in another district that the order is addressed to does not set the district', () => {
    const d = district([
      'कार्यालय जिलाधिकारी, लखनऊ',
      'दिनांक 10.01.2024',
      'जिला विद्यालय निरीक्षक, कानपुर को सूचनार्थ प्रेषित।',
      body,
    ]);
    expect(d).toMatchObject({ status: 'FOUND', value: 'UP-LKO' });
  });

  it('an explicit jurisdiction statement in the operative text sets the district without a district in the heading', () => {
    const d = district(['कार्यालय जिलाधिकारी', 'दिनांक 10.01.2024', 'जनपद लखनऊ के समस्त विद्यालयों में कक्षा 1 से 8 तक अवकाश घोषित किया जाता है।', ...copyList('1. जिलाधिकारी, कानपुर नगर।')]);
    expect(d).toMatchObject({ status: 'FOUND', value: 'UP-LKO', lineIds: ['p1-l03'] });
  });

  it('with no district in the heading or body, the signature after the copy list still counts', () => {
    const d = district(['कार्यालय जिलाधिकारी', 'दिनांक 10.01.2024', body, ...copyList('1. जिलाधिकारी, कानपुर नगर।'), 'जिलाधिकारी, लखनऊ']);
    expect(d).toMatchObject({ status: 'FOUND', value: 'UP-LKO', lineIds: ['p1-l06'] });
  });

  it('English layout: "Copy to" list entries do not count either', () => {
    const d = district(['Office of the District Magistrate, Lucknow', 'Date 10.01.2024', 'All schools of classes 1 to 8 shall remain closed.', 'Copy to:', '1. District Magistrate, Kanpur Nagar.']);
    expect(d).toMatchObject({ status: 'FOUND', value: 'UP-LKO' });
  });

  it('guard: a Lucknow heading with another district in the operative text stays AMBIGUOUS', () => {
    const d = district(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', 'जनपद कानपुर के समस्त विद्यालयों में कक्षा 1 से 8 तक अवकाश घोषित किया जाता है।']);
    expect(d).toMatchObject({ status: 'AMBIGUOUS', candidates: ['UP-LKO', 'OTHER'] });
  });

  it('another district in the heading and signature stays OTHER with Lucknow offices in the copy list', () => {
    const d = district(['कार्यालय जिलाधिकारी, कानपुर नगर', 'दिनांक 10.01.2024', body, 'जिलाधिकारी, कानपुर नगर', ...copyList('1. मण्डलायुक्त, लखनऊ मण्डल, लखनऊ।', '2. शिक्षा निदेशक, उ0प्र0, लखनऊ।')]);
    expect(d).toMatchObject({ status: 'FOUND', value: 'OTHER' });
  });

  it('guard: a heading district and a different signature district stay AMBIGUOUS', () => {
    const d = district(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', body, 'जिलाधिकारी, कानपुर नगर']);
    expect(d.status).toBe('AMBIGUOUS');
  });
});

// Divisions (M3 closeout, owner decision 19 Dec 2026): a division (मण्डल) is named after its headquarters city, so
// "षष्ठ मण्डल, लखनऊ" or "लखनऊ मण्डल" names a division of several districts, not Lucknow district. Such a mention
// does not establish the order's district; with nothing else, the district stays unknown.
describe('a division is not a district', () => {
  const district = (lines: string[]) => extractRules(ocr(lines)).document.districtMentioned;

  it.each([
    ['षष्ठ मण्डल, लखनऊ', 'मण्डलीय सहायक शिक्षा निदेशक (बेसिक)'],
    ['षष्ठ मण्डल, लखनऊ।', 'मण्डलीय सहायक शिक्षा निदेशक (बेसिक)'], // a danda ends the word (as OCR read the real letter)
    ['लखनऊ मण्डल, लखनऊ', 'मण्डलायुक्त'],
    ['षष्ठ मंडल लखनऊ', 'मण्डलीय सहायक शिक्षा निदेशक'],
    ['Lucknow Division, Lucknow', 'Divisional Commissioner'],
  ])('"%s" alone leaves the district unknown', (division, office) => {
    expect(district([office, division, 'दिनांक 10.01.2024', body, office, division]).status).toBe('ABSENT');
  });

  it('a division office writing about Kanpur district: Kanpur (OTHER), the division\'s city does not count', () => {
    expect(district(['मण्डलीय सहायक शिक्षा निदेशक', 'षष्ठ मण्डल, लखनऊ', 'दिनांक 10.01.2024', 'जनपद कानपुर के समस्त विद्यालयों में कक्षा 1 से 8 तक अवकाश घोषित किया जाता है।'])).toMatchObject({
      status: 'FOUND',
      value: 'OTHER',
    });
  });

  it('guard: a district office with a division in passing stays Lucknow district', () => {
    expect(district(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', 'लखनऊ मण्डल के निर्देशों के क्रम में ' + body, 'जिलाधिकारी, लखनऊ'])).toMatchObject({ status: 'FOUND', value: 'UP-LKO', lineIds: ['p1-l01'] });
  });

  it('"जनपद लखनऊ" in the operative text is Lucknow district even from a division office', () => {
    expect(district(['मण्डलीय सहायक शिक्षा निदेशक', 'षष्ठ मण्डल, लखनऊ', 'दिनांक 10.01.2024', 'जनपद लखनऊ के समस्त विद्यालयों में कक्षा 1 से 8 तक अवकाश घोषित किया जाता है।'])).toMatchObject({
      status: 'FOUND',
      value: 'UP-LKO',
      lineIds: ['p1-l04'],
    });
  });
});

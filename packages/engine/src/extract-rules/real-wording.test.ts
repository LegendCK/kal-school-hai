// Real-order wording and layout (M3, owner-approved extractor changes, 19 Dec 2026). SYNTHETIC TEXT modelled on the
// constructions seen in real Lucknow orders read by OCR: not any order's wording, not copied from the samples.
// Every case here failed on the M1 extractor unless marked "guard" (a guard pins behaviour that must not change).
import { describe, expect, it } from 'vitest';
import type { OcrDocument } from '@ksh/shared';
import { parseClassRange, parseInstructionType, parseSchoolCategories, parseTimes } from '../normalize/index.js';
import { extractRules } from './index.js';

const ocr = (lines: string[], confidence: number | null = 90): OcrDocument => ({
  schemaVersion: '1',
  provider: 'fixture',
  providerVersion: 'test',
  createdAt: '2026-12-19T00:00:00Z',
  meanConfidence: confidence,
  pages: [{ page: 1, widthPx: null, heightPx: null, lines: lines.map((text, i) => ({ lineId: `p1-l${String(i + 1).padStart(2, '0')}`, text, confidence, bbox: null })) }],
});
const x = (lines: string[]) => extractRules(ocr(lines)).document;

describe('class ranges in real wording', () => {
  it.each([
    ['प्री-प्राइमरी से 12 तक की कक्षाओं का संचालन', { lo: 0, hi: 12 }],
    ['प्री प्राइमरी से कक्षा 8 तक', { lo: 0, hi: 8 }],
    ['कक्षा-9 से कक्षा-12 के विद्यार्थियों के लिए', { lo: 9, hi: 12 }],
    ['1 से 8 तक की कक्षाएं बंद रहेंगी', { lo: 1, hi: 8 }],
    ['classes 6 to 8 ki kakshayen', { lo: 6, hi: 8 }], // guard: English range unchanged
  ])('%s', (text, value) => {
    expect(parseClassRange(text)).toMatchObject({ status: 'FOUND', value });
  });

  it('"कक्षा-8 तक" and "12 तक की कक्षाओं" do not say whether pre-primary is included: AMBIGUOUS (N-4)', () => {
    for (const [text, hi] of [['कक्षा-8 तक के समस्त विद्यालय', 8], ['विद्यालयों में 12 तक की कक्षाओं का', 12]] as const) {
      const r = parseClassRange(text);
      expect(r.status).toBe('AMBIGUOUS');
      expect(r.candidates).toEqual([{ lo: 0, hi }, { lo: 1, hi }]);
    }
  });

  it('negative: reversed or out-of-range levels in the level-first forms are not read', () => {
    expect(parseClassRange('8 से 1 तक की कक्षाएं').status).toBe('ABSENT');
    expect(parseClassRange('13 से 15 तक की कक्षाओं').status).toBe('ABSENT');
    expect(parseClassRange('14 तक की कक्षाओं').status).toBe('ABSENT');
    expect(parseClassRange('दिनांक 13.01.2024 तक की कक्षाएं').status).toBe('ABSENT');
  });

  it('negative: words near "कक्षा" without a level, room numbers and phone numbers are not class ranges', () => {
    for (const text of ['कक्षाओं का संचालन ऑनलाइन', 'प्रत्येक कक्ष में तापमान सामान्य', 'दूरभाष 0522-2623912', '13 तक की बैठक']) {
      expect(parseClassRange(text).status).toBe('ABSENT');
    }
  });
});

describe('times in real wording and OCR output', () => {
  it('"0930 बजे" (OCR dropped the colon) with "के पश्चात" is AFTER 09:30, never AT_OR_AFTER', () => {
    expect(parseTimes('प्रात: 0930 बजे के पश्चात ही प्रारम्भ').schoolStart).toMatchObject({ status: 'FOUND', value: { op: 'AFTER', time: '09:30' } });
  });
  it('a range with the spelling "अपराहन" and OCR "वजे": start and end AT', () => {
    for (const text of ['प्रातः 10:00 बजे से अपराहन 03:00 बजे के मध्य', 'प्रातः 1000 बजे से अपराहन 0300 वजे के मध्य']) {
      const t = parseTimes(text);
      expect(t.schoolStart).toMatchObject({ status: 'FOUND', value: { op: 'AT', time: '10:00' } });
      expect(t.schoolEnd).toMatchObject({ status: 'FOUND', value: { op: 'AT', time: '15:00' } });
    }
  });
  it('colonless time with am/pm: "0930 a.m." and "1500 बजे"', () => {
    expect(parseTimes('after 0930 a.m.').schoolStart.value).toEqual({ op: 'AFTER', time: '09:30' });
    expect(parseTimes('1500 बजे के बाद').schoolStart.value).toEqual({ op: 'AFTER', time: '15:00' });
  });
  it('guard: AFTER and AT_OR_AFTER stay distinct', () => {
    expect(parseTimes('9:30 बजे से पहले नहीं').schoolStart.value).toEqual({ op: 'AT_OR_AFTER', time: '09:30' });
    expect(parseTimes('9:30 बजे के बाद').schoolStart.value).toEqual({ op: 'AFTER', time: '09:30' });
    expect(parseTimes('not earlier than 9:30 am').schoolStart.value).toEqual({ op: 'AT_OR_AFTER', time: '09:30' });
    expect(parseTimes('after 9:30 am').schoolStart.value).toEqual({ op: 'AFTER', time: '09:30' });
  });
  it('negative: four digits without "बजे"/am/pm, impossible clock values and dates are not times', () => {
    for (const text of ['प्रात: 0930 के पश्चात', '0960 बजे के बाद', '2575 बजे के बाद', 'दिनांक 13012024 तक', 'दूरभाष 0522-2623912']) {
      expect(parseTimes(text).schoolStart.status).toBe('ABSENT');
    }
  });
});

describe('school categories', () => {
  it('"गैर सरकारी" is private, not government', () => {
    expect(parseSchoolCategories('गैर सरकारी विद्यालयों में').value).toEqual(['PRIVATE_RECOGNISED']);
    expect(parseSchoolCategories('समस्त सरकारी / गैर सरकारी / प्राइवेट विद्यालयों में').value).toEqual(['GOVERNMENT', 'PRIVATE_RECOGNISED']);
  });
  it('guard: "सभी विद्यालयों (समस्त बोर्ड से संचालित विद्यालय)" is ALL', () => {
    expect(parseSchoolCategories('सभी विद्यालयों (समस्त बोर्ड से संचालित विद्यालय) के').value).toEqual(['ALL']);
  });
});

describe('instruction type', () => {
  it('negated closure is not read as CLOSED', () => {
    for (const text of ['कक्षा 9 से 12 तक अवकाश नहीं रहेगा', 'schools for classes 1 to 8 will not be closed']) {
      const r = parseInstructionType(text, false);
      expect(r.status === 'FOUND' && r.value === 'CLOSED').toBe(false);
      expect(r.status).toBe('AMBIGUOUS');
    }
  });
  it('guard: a plain closure is CLOSED', () => {
    expect(parseInstructionType('कक्षा 1 से 8 तक अवकाश घोषित किया जाता है', false)).toMatchObject({ status: 'FOUND', value: 'CLOSED' });
  });
});

describe('layout: wrapped sentences and numbered items', () => {
  it('an instruction wrapped over three OCR lines keeps evidence for every line it came from', () => {
    const d = x([
      'कार्यालय जिलाधिकारी, लखनऊ',
      'दिनांक 17.12.2026',
      'आदेश',
      'जनपद में शीतलहर को देखते हुये सभी विद्यालयों (समस्त बोर्ड से संचालित विद्यालय) के',
      'प्री-प्राइमरी से 12 तक की कक्षाओं का संचालन प्रातः 09:30 बजे के पश्चात ही प्रारम्भ',
      'किया जाना सुनिश्चित करें।',
      'जिलाधिकारी, लखनऊ',
    ]);
    expect(d.instructions).toHaveLength(1);
    const i = d.instructions[0]!;
    expect(i.classRange).toMatchObject({ status: 'FOUND', value: { lo: 0, hi: 12 }, page: 1, lineIds: ['p1-l05'] });
    expect(i.schoolStart).toMatchObject({ status: 'FOUND', value: { op: 'AFTER', time: '09:30' }, lineIds: ['p1-l05'] });
    expect(i.schoolCategories).toMatchObject({ status: 'FOUND', value: ['ALL'], lineIds: ['p1-l04'] });
    expect(i.instructionType.lineIds).toEqual(['p1-l04', 'p1-l05', 'p1-l06']);
    expect(i.classRange.quote).toBe('प्री-प्राइमरी से 12');
  });

  it('numbered items are separate instructions: a preamble\'s dates do not leak into item 1', () => {
    const d = x([
      'कार्यालय जिलाधिकारी, लखनऊ',
      'दिनांक 10.01.2024',
      'जिन विद्यालयों में दिनांक 11.01.2024 से 13.01.2024 तक अवकाश घोषित नहीं है, उन विद्यालयों हेतु निम्न आदेश पारित किए जाते हैं:-',
      '1) कक्षा-8 तक के समस्त सरकारी / गैर सरकारी विद्यालयों में दिनांक 13.01.2024 तक अवकाश घोषित किया जाता है।',
      '2) कक्षा-9 से कक्षा-12 के विद्यार्थियों के लिए उनका समय प्रातः 10:00 बजे से अपराहन 03:00 बजे के मध्य ही रखा जाएगा।',
      'जिलाधिकारी, लखनऊ',
    ]);
    expect(d.instructions).toHaveLength(2);
    const [a, b] = d.instructions as [(typeof d.instructions)[0], (typeof d.instructions)[0]];
    expect(a.effectiveFrom.status).toBe('ABSENT');
    expect(a.effectiveTo).toMatchObject({ status: 'FOUND', value: '2024-01-13', lineIds: ['p1-l04'] });
    expect(a.instructionType).toMatchObject({ status: 'FOUND', value: 'CLOSED' });
    expect(a.classRange.status).toBe('AMBIGUOUS');
    expect(a.schoolCategories.value).toEqual(['GOVERNMENT', 'PRIVATE_RECOGNISED']);
    expect(b.classRange.value).toEqual({ lo: 9, hi: 12 });
    expect(b.schoolStart.value).toEqual({ op: 'AT', time: '10:00' });
    expect(b.schoolEnd.value).toEqual({ op: 'AT', time: '15:00' });
    expect(d.issueDate.value).toBe('2024-01-10');
  });

  it('a permission for one named school is an exception, not a general instruction', () => {
    const d = x([
      'कार्यालय जिलाधिकारी, लखनऊ',
      'दिनांक 10.01.2024',
      '1) कक्षा 1 से 8 तक के समस्त विद्यालयों में अवकाश घोषित किया जाता है।',
      'जिलाधिकारी, लखनऊ',
      'प्रतिलिपि :-',
      '1. प्रधानाचार्य, क ख ग पब्लिक स्कूल को उनके अनुरोध के क्रम में कक्षा 9 से 12 की कक्षायें प्रातः 10:00 बजे से संचालित करने की अनुमति दी जाती है।',
      'Principal, X Y Z School is permitted to hold classes 9 to 12 from 10:00 am.',
    ]);
    expect(d.instructions).toHaveLength(1);
    expect(d.instructions[0]!.classRange.value).toEqual({ lo: 1, hi: 8 });
  });
});

describe('issuing authority', () => {
  const body = 'कक्षा 1 से 8 तक के समस्त विद्यालयों में अवकाश घोषित किया जाता है।';
  it('distribution-list offices are not the issuer (header and signature agree)', () => {
    const d = x(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', body, 'जिलाधिकारी, लखनऊ', 'प्रतिलिपि :-', '1. जिला विद्यालय निरीक्षक, लखनऊ को अनुपालनार्थ।', '2. जिला बेसिक शिक्षा अधिकारी, लखनऊ को अनुपालनार्थ।']);
    expect(d.issuerAuthority).toMatchObject({ status: 'FOUND', value: 'DM_LUCKNOW' });
  });
  it('unreadable header: the signature block decides, the copy list does not', () => {
    const d = x(['Ww', 'दिनांक 10.01.2024', body, '(नाम)', 'जिलाधिकारी, लखनऊ', 'प्रतिलिपि', '4. जिला विद्यालय निरीक्षक / जिला बेसिक शिक्षा अधिकारी, लखनऊ को अनुपालनार्थ।']);
    expect(d.issuerAuthority).toMatchObject({ status: 'FOUND', value: 'DM_LUCKNOW', lineIds: ['p1-l05'] });
  });
  it('English layout with "Copy to"', () => {
    const d = x(['Office of the Basic Education Officer, Lucknow', 'Dated 01.01.2023', 'Classes I to VIII will remain closed till 10.01.2023.', 'Basic Education Officer, Lucknow', 'Copy to:', '1. District Magistrate, Lucknow for information.', '2. District Inspector of Schools, Lucknow for necessary action.']);
    expect(d.issuerAuthority).toMatchObject({ status: 'FOUND', value: 'BSA_LUCKNOW' });
  });
  it('reusable for other offices: a DIOS order copying the DM and the BSA', () => {
    const d = x(['कार्यालय जिला विद्यालय निरीक्षक, लखनऊ', 'दिनांक 05.01.2024', 'कक्षा 9 से 12 तक के समस्त विद्यालयों में अवकाश घोषित किया जाता है।', 'जिला विद्यालय निरीक्षक, लखनऊ', 'प्रतिलिपि:', '1. जिलाधिकारी, लखनऊ को सूचनार्थ।', '2. जिला बेसिक शिक्षा अधिकारी, लखनऊ को सूचनार्थ।']);
    expect(d.issuerAuthority).toMatchObject({ status: 'FOUND', value: 'DIOS_LUCKNOW' });
  });
  it('a list item wrapped so that an office sits alone on a line is still a list item', () => {
    const d = x(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', body, 'जिलाधिकारी, लखनऊ', 'प्रतिलिपि :-', '1. जिला विद्यालय निरीक्षक /', 'जिला बेसिक शिक्षा अधिकारी, लखनऊ', 'को अनुपालनार्थ।']);
    expect(d.issuerAuthority).toMatchObject({ status: 'FOUND', value: 'DM_LUCKNOW' });
  });
  it('negative: only copy-list offices are readable -> issuer unknown, not guessed', () => {
    const d = x(['Ww', 'दिनांक 10.01.2024', body, 'प्रतिलिपि :-', '1. जिला बेसिक शिक्षा अधिकारी, लखनऊ को अनुपालनार्थ।']);
    expect(d.issuerAuthority.status).toBe('ABSENT');
  });
  it('guard: header and signature naming different offices stay AMBIGUOUS', () => {
    const d = x(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', body, 'जिला बेसिक शिक्षा अधिकारी, लखनऊ']);
    expect(d.issuerAuthority.status).toBe('AMBIGUOUS');
  });
  it('guard: a BSA order acting on the DM\'s direction is the BSA\'s', () => {
    const d = x(['कार्यालय जिला बेसिक शिक्षा अधिकारी, लखनऊ', 'दिनांक 10.01.2024', 'जिलाधिकारी महोदय के निर्देशानुसार ' + body, 'जिला बेसिक शिक्षा अधिकारी, लखनऊ']);
    expect(d.issuerAuthority).toMatchObject({ status: 'FOUND', value: 'BSA_LUCKNOW' });
  });
});

describe('issue date and reference number stay unknown when unreadable', () => {
  it('a handwritten (unread) reference and date give no value, and a website publication date is not used', () => {
    const d = x([
      'कार्यालय जिलाधिकारी, लखनऊ',
      'पत्रांक : ww /ओ0एस0डी0/202',
      'दिनांक :',
      'आदेश',
      'कक्षा 1 से 8 तक के समस्त विद्यालयों में अवकाश घोषित किया जाता है।',
      'यह आदेश जनपद की वेबसाइट पर दिनांक 18.12.2026 को प्रकाशित किया गया है।',
      'जिलाधिकारी, लखनऊ',
    ]);
    expect(d.issueDate.status).toBe('ABSENT');
    expect(d.orderNumber.status).toBe('ABSENT');
  });
});

// "संचालित" (run, conduct, operate) is not by itself a timing instruction (M3 closeout, owner decision 19 Dec 2026).
// It describes a timing change only together with a stated time; otherwise the type is not read from it.
describe('"संचालित" needs a stated time to be a timing instruction', () => {
  it('running a composite school for classes 1 to 8 is not a timing instruction', () => {
    const r = parseInstructionType('संविलियन कर एक कक्षा-1 से 8 तक संविलियन(कंपोजिट) विद्यालय संचालित करने', false);
    expect(r.status).toBe('ABSENT');
  });

  it('end to end: a letter about running schools gives no readable instruction, so no definite verdict', () => {
    const d = x(['कार्यालय जिलाधिकारी, लखनऊ', 'दिनांक 10.01.2024', 'आदेश', 'एक ही परिसर में कक्षा 1 से 8 तक कंपोजिट विद्यालय एक इकाई के रूप में संचालित किये जायेंगे।']);
    expect(d.instructions).toHaveLength(1);
    expect(d.instructions[0]!.instructionType.status).toBe('ABSENT');
  });

  it('"ऑनलाइन संचालित" is the online instruction, not also a timing one', () => {
    expect(parseInstructionType('कक्षा 9 से 12 तक की कक्षाएं ऑनलाइन संचालित होंगी', false)).toMatchObject({ status: 'FOUND', value: 'ONLINE_PERMITTED' });
  });

  it('guard: with a stated time, "संचालित" wording is a timing instruction', () => {
    expect(parseInstructionType('कक्षाएं प्रातः 9:30 बजे के बाद ही संचालित की जाएंगी', true)).toMatchObject({ status: 'FOUND', value: 'REVISED_TIMING' });
    expect(parseInstructionType('प्रातः 10:00 बजे से अपराह्न 2:00 बजे तक संचालित होंगी', true).value).toBe('REVISED_TIMING');
  });

  it('guard: other timing words still count without a clock time', () => {
    expect(parseInstructionType('विद्यालयों का समय परिवर्तित किया जाता है', false).value).toBe('REVISED_TIMING');
  });
});

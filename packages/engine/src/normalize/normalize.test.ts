// Normalisation N-1..N-10 (BACKEND 5.2), table-driven.
import { describe, expect, it } from 'vitest';
import {
  containsPhrase,
  findDates,
  parseDate,
  normalizeDisplay,
  normalizeOrderNumber,
  normalizeText,
  parseClassRange,
  parseDistrict,
  parseInstructionType,
  parseOrderNumber,
  parseSchoolCategories,
  parseTimes,
} from './index.js';

const n = normalizeText;

describe('N-1 text', () => {
  it('NFC, zero-width removal, whitespace collapse, Devanagari digits', () => {
    expect(normalizeDisplay('a\u200b  b\n\tc')).toBe('a b c');
    expect(n('९:३० बजे')).toBe('9:30 बजे');
    expect(n('दिनांक १७.१२.२०२६')).toBe('दिनांक 17.12.2026');
    expect(n('Class XII')).toBe('class xii');
  });
});

describe('N-2 dates', () => {
  const cases: [string, string | null, string?][] = [
    ['17.12.2026', '2026-12-17'],
    ['02/01/2023', '2023-01-02'],
    ['2-1-2023', '2023-01-02'],
    ['17 December 2026', '2026-12-17'],
    ['17th Dec, 2026', '2026-12-17'],
    ['December 17, 2026', '2026-12-17'],
    ['17 दिसंबर 2026', '2026-12-17'],
    ['17 दिसम्बर 2026', '2026-12-17'],
    ['१ जनवरी २०२३', '2023-01-01'],
  ];
  for (const [input, expected] of cases) {
    it(`${input} -> ${expected}`, () => expect(findDates(n(input))[0]?.value).toBe(expected));
  }
  it('two-digit year is AMBIGUOUS', () => expect(findDates(n('17.12.26'))[0]?.status).toBe('AMBIGUOUS'));
  it('year outside 2000-2100 and impossible dates are not dates', () => {
    expect(findDates(n('17.12.1999'))).toEqual([]);
    expect(findDates(n('31.02.2026'))).toEqual([]);
  });
  it('day-first, not month-first', () => expect(findDates(n('02.01.2023'))[0]?.value).toBe('2023-01-02'));
});

describe('N-3 / N-9 times and operators', () => {
  const start = (s: string) => parseTimes(n(s)).schoolStart;
  it('after 9:30 -> AFTER 09:30 (never AT_OR_AFTER)', () => expect(start('classes begin only after 9:30 AM').value).toEqual({ op: 'AFTER', time: '09:30' }));
  it('9:30 बजे के बाद -> AFTER', () => expect(start('कक्षाएं प्रातः 9:30 बजे के बाद संचालित').value).toEqual({ op: 'AFTER', time: '09:30' }));
  it('९.३० बजे के बाद (Devanagari digits, dot) -> AFTER 09:30', () => expect(start('प्रातः ९.३० बजे के बाद').value).toEqual({ op: 'AFTER', time: '09:30' }));
  it('not before 9:30 -> AT_OR_AFTER', () => expect(start('not before 9:30').value).toEqual({ op: 'AT_OR_AFTER', time: '09:30' }));
  it('9:30 से पहले नहीं -> AT_OR_AFTER', () => expect(start('9:30 बजे से पहले नहीं').value).toEqual({ op: 'AT_OR_AFTER', time: '09:30' }));
  it('at or after -> AT_OR_AFTER', () => expect(start('at or after 09:30').value).toEqual({ op: 'AT_OR_AFTER', time: '09:30' }));
  it('from 10:00 -> AT', () => expect(start('from 10:00').value).toEqual({ op: 'AT', time: '10:00' }));
  it('10 बजे से -> AT', () => expect(start('10 बजे से').value).toEqual({ op: 'AT', time: '10:00' }));
  it('before -> BEFORE; not later than -> AT_OR_BEFORE', () => {
    expect(start('before 9:00').value).toEqual({ op: 'BEFORE', time: '09:00' });
    expect(start('not later than 9:00').value).toEqual({ op: 'AT_OR_BEFORE', time: '09:00' });
  });
  it('a bare time is AMBIGUOUS, never defaulted', () => {
    const s = start('schools 9:30');
    expect(s.status).toBe('AMBIGUOUS');
    expect(s.value).toBeNull();
  });
  it('range 10:00 बजे से अपराह्न 2:00 बजे तक -> AT 10:00 / AT 14:00', () => {
    const t = parseTimes(n('प्रातः 10:00 बजे से अपराह्न 2:00 बजे तक'));
    expect(t.schoolStart.value).toEqual({ op: 'AT', time: '10:00' });
    expect(t.schoolEnd.value).toEqual({ op: 'AT', time: '14:00' });
  });
  it('end time of 1-6 without AM/PM is read as PM', () => {
    expect(parseTimes(n('from 10:00 to 2:00')).schoolEnd.value).toEqual({ op: 'AT', time: '14:00' });
  });
  it('start time outside 06:00-12:00 without AM/PM is AMBIGUOUS', () => expect(start('after 3:00').status).toBe('AMBIGUOUS'));
  it('dates are not read as times', () => expect(parseTimes(n('दिनांक 02.01.2023')).schoolStart.status).toBe('ABSENT'));
});

describe('N-4 class ranges', () => {
  const cr = (s: string) => parseClassRange(n(s));
  it('कक्षा 1 से 8', () => expect(cr('कक्षा 1 से 8 तक').value).toEqual({ lo: 1, hi: 8 }));
  it('Class I to VIII (Roman)', () => expect(cr('Classes I to VIII').value).toEqual({ lo: 1, hi: 8 }));
  it('class 1-8', () => expect(cr('class 1-8').value).toEqual({ lo: 1, hi: 8 }));
  it('pre-primary to Class 12 -> 0..12', () => expect(cr('from pre-primary to Class 12').value).toEqual({ lo: 0, hi: 12 }));
  it('पूर्व प्राथमिक से कक्षा 12 तक -> 0..12', () => expect(cr('पूर्व प्राथमिक से कक्षा 12 तक').value).toEqual({ lo: 0, hi: 12 }));
  it('nursery to 8 -> 0..8', () => expect(cr('nursery to 8').value).toEqual({ lo: 0, hi: 8 }));
  it('"up to Class 8" / "कक्षा 8 तक" is AMBIGUOUS {0,8} | {1,8}', () => {
    for (const s of ['up to Class 8', 'कक्षा 8 तक']) {
      const r = cr(s);
      expect(r.status).toBe('AMBIGUOUS');
      expect(r.candidates).toEqual([{ lo: 0, hi: 8 }, { lo: 1, hi: 8 }]);
    }
  });
});

describe('N-5 school categories', () => {
  const sc = (s: string) => parseSchoolCategories(n(s)).value;
  it('aided and recognised schools of all boards -> AIDED + PRIVATE_RECOGNISED (boards are not categories)', () =>
    expect(sc('aided and recognised schools of all boards')).toEqual(['AIDED', 'PRIVATE_RECOGNISED']));
  it('सहायता प्राप्त एवं मान्यता प्राप्त', () => expect(sc('सहायता प्राप्त एवं मान्यता प्राप्त विद्यालयों')).toEqual(['AIDED', 'PRIVATE_RECOGNISED']));
  it('all schools -> ALL', () => expect(sc('all schools')).toEqual(['ALL']));
  it('समस्त विद्यालय -> ALL', () => expect(sc('सभी बोर्डों के समस्त विद्यालयों')).toEqual(['ALL']));
  it('परिषदीय -> GOVERNMENT', () => expect(sc('परिषदीय विद्यालय')).toEqual(['GOVERNMENT']));
  it('authority names are not categories', () => expect(sc('बेसिक शिक्षा अधिकारी')).toBeNull());
});

describe('N-6 / district / N-8', () => {
  it('district', () => {
    expect(parseDistrict(n('जनपद लखनऊ')).value).toBe('UP-LKO');
    expect(parseDistrict(n('District Kanpur')).value).toBe('OTHER');
    expect(parseDistrict(n('Lucknow and Kanpur')).status).toBe('AMBIGUOUS');
    expect(parseDistrict(n('no place')).status).toBe('ABSENT');
  });
  it('instruction types', () => {
    expect(parseInstructionType(n('विद्यालय बंद रहेंगे'), false).value).toBe('CLOSED');
    expect(parseInstructionType(n('classes online'), false).value).toBe('ONLINE_PERMITTED');
    expect(parseInstructionType(n('कक्षाएं संचालित'), true).value).toBe('REVISED_TIMING');
    expect(parseInstructionType(n('schools closed; timing'), false).status).toBe('AMBIGUOUS');
  });
});

describe('N-7 / N-10 order numbers', () => {
  it('normalise a full number', () => expect(normalizeOrderNumber(' 7544 / 2022-23 ')).toBe('7544/2022-23'));
  it('full number', () => expect(parseOrderNumber(n('पत्रांक: 7544/2022-23 दिनांक'))).toMatchObject({ status: 'FULL', raw: '7544/2022-23' }));
  it('English label', () => expect(parseOrderNumber(n('Letter No. 7544/2022-23 Dated'))).toMatchObject({ status: 'FULL' }));
  it('partial (ellipsis) is PARTIAL', () => expect(parseOrderNumber(n('पत्रांक: 406/...')).status).toBe('PARTIAL'));
  it('partial (trailing slash, illegible) is PARTIAL', () => {
    expect(parseOrderNumber(n('Letter No. 406/ (illegible)')).status).toBe('PARTIAL');
  });
  it('no number', () => expect(parseOrderNumber(n('no number here')).status).toBe('ABSENT'));
});

describe('normalisation edge cases', () => {
  it('several times that are not a stated range are AMBIGUOUS (never one picked)', () => {
    const t = parseTimes(n('assembly at 9:00, classes after 9:30 and lunch at 12:30'));
    expect(t.schoolStart.status).toBe('AMBIGUOUS');
    expect(t.schoolEnd.status).toBe('ABSENT');
  });
  it('a single class is a one-level range', () => expect(parseClassRange(n('Class 10 only')).value).toEqual({ lo: 10, hi: 10 }));
  it('pre-primary alone is level 0', () => expect(parseClassRange(n('nursery wing')).value).toEqual({ lo: 0, hi: 0 }));
  it('parseDate: one date found; repeated same date found; two different dates AMBIGUOUS', () => {
    expect(parseDate('17.12.2026').value).toBe('2026-12-17');
    expect(parseDate('17.12.2026 and 17 December 2026').value).toBe('2026-12-17');
    expect(parseDate('17.12.2026 and 18.12.2026')).toMatchObject({ status: 'AMBIGUOUS', candidates: ['2026-12-17', '2026-12-18'] });
    expect(parseDate('none').status).toBe('ABSENT');
  });
  it('containsPhrase respects word boundaries for Latin words only', () => {
    expect(containsPhrase('the schools are closed', 'closed')).toBe(true);
    expect(containsPhrase('enclosed herewith', 'closed')).toBe(false);
    expect(containsPhrase('विद्यालय बंद', 'बंद')).toBe(true);
  });
  it('12-hour times with AM/PM', () => {
    expect(parseTimes(n('after 12:30 PM')).schoolStart.value).toEqual({ op: 'AFTER', time: '12:30' });
    expect(parseTimes(n('after 12:00 AM')).schoolStart.value).toEqual({ op: 'AFTER', time: '00:00' });
    expect(parseTimes(n('after 13:15')).schoolStart.value).toEqual({ op: 'AFTER', time: '13:15' });
  });
});

describe('N-2 impossible calendar dates are dropped in every written form', () => {
  it.each([
    ['30.02.26', 'two-digit year'],
    ['31 February 2026', 'English day-first'],
    ['February 30, 2026', 'English month-first'],
    ['31 फरवरी 2026', 'Hindi month name'],
  ])('%s (%s) yields no date', (text) => expect(findDates(normalizeText(text))).toEqual([]));
  it('a two-digit year repeating a four-digit one stays AMBIGUOUS (one reading is not fully legible)', () => {
    expect(parseDate('17.12.26 and 17.12.2026')).toMatchObject({ status: 'AMBIGUOUS', candidates: ['2026-12-17'] });
  });
});

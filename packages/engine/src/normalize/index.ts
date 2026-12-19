import { isValidCalendarDate, toDateOnly, normalizeOrderNumber } from '@ksh/shared';
import type { ClassRange, TimeConstraint, AuthorityId, OrderSchoolCategory } from '@ksh/shared';
import {
  AFTERNOON_WORDS,
  AUTHORITY_WORDS,
  CATEGORY_WORDS,
  ENGLISH_MONTHS,
  EN_OPERATOR_BEFORE_TIME,
  HINDI_MONTHS,
  HI_OPERATOR_AFTER_TIME,
  INSTRUCTION_KEYWORDS,
  LUCKNOW_WORDS,
  MORNING_WORDS,
  OTHER_DISTRICT_WORDS,
  PRE_PRIMARY_WORDS,
} from './lexicon.js';

export { normalizeOrderNumber };

/** Parse outcome shared by all field parsers. */
export interface Parsed<T> {
  status: 'FOUND' | 'AMBIGUOUS' | 'ABSENT';
  value: T | null;
  candidates: T[];
  /** Character span in the normalised text the value was read from. */
  start: number;
  end: number;
}

export function absent<T>(): Parsed<T> {
  return { status: 'ABSENT', value: null, candidates: [], start: -1, end: -1 };
}

// ---------- N-1 ----------

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** N-1 display form: NFC, zero-width removed, whitespace collapsed. Original digits kept (used for quotes). */
export function normalizeDisplay(s: string): string {
  return s.normalize('NFC').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ').trim();
}

/** Devanagari digits to ASCII; one code unit for one code unit, so offsets are preserved. */
export function toAsciiDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

/** Matching form: display form, ASCII digits, lower case (length-preserving for the scripts we handle). */
export function normalizeText(s: string): string {
  return toAsciiDigits(normalizeDisplay(s)).toLowerCase();
}

// ---------- helpers ----------

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isLatin = (s: string) => /^[\x00-\x7F]+$/.test(s);

/** Index of a phrase in matching-form text; Latin phrases need word boundaries, Devanagari ones do not. */
export function findPhrase(text: string, phrase: string, from = 0): number {
  if (!isLatin(phrase)) return text.indexOf(phrase, from);
  const re = new RegExp(`(?<![a-z0-9])${esc(phrase)}(?![a-z0-9])`, 'g');
  re.lastIndex = from;
  const m = re.exec(text);
  return m ? m.index : -1;
}

export function containsPhrase(text: string, phrase: string): boolean {
  return findPhrase(text, phrase) >= 0;
}

// ---------- N-2 dates ----------

export interface DateMatch extends Parsed<string> {}

function yearOk(y: number) {
  return y >= 2000 && y <= 2100;
}

function makeDate(d: number, m: number, yRaw: string, start: number, end: number): DateMatch | null {
  if (yRaw.length === 2) {
    const y = 2000 + Number(yRaw);
    if (!isValidCalendarDate(y, m, d)) return null;
    // Two-digit years are AMBIGUOUS (N-2); the 20yy reading is kept as the only candidate.
    return { status: 'AMBIGUOUS', value: null, candidates: [toDateOnly(y, m, d)], start, end };
  }
  const y = Number(yRaw);
  if (!yearOk(y) || !isValidCalendarDate(y, m, d)) return null;
  return { status: 'FOUND', value: toDateOnly(y, m, d), candidates: [], start, end };
}

const EN_MONTH_ALT = Object.keys(ENGLISH_MONTHS).sort((a, b) => b.length - a.length).join('|');
const HI_MONTH_ALT = Object.keys(HINDI_MONTHS).sort((a, b) => b.length - a.length).map(esc).join('|');

/** All dates in matching-form text, in order of appearance. Day-first (Indian convention). */
export function findDates(text: string): DateMatch[] {
  const out: DateMatch[] = [];
  const numeric = /(?<![\d.:/-])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?![\d])/g;
  for (const m of text.matchAll(numeric)) {
    const r = makeDate(Number(m[1]), Number(m[2]), m[3]!, m.index, m.index + m[0].length);
    if (r) out.push(r);
  }
  const enDayFirst = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s+(${EN_MONTH_ALT})\\.?,?\\s+(\\d{4})(?!\\d)`, 'g');
  for (const m of text.matchAll(enDayFirst)) {
    const r = makeDate(Number(m[1]), ENGLISH_MONTHS[m[2]!]!, m[3]!, m.index, m.index + m[0].length);
    if (r) out.push(r);
  }
  const enMonthFirst = new RegExp(`(?<![a-z])(${EN_MONTH_ALT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\d)`, 'g');
  for (const m of text.matchAll(enMonthFirst)) {
    const r = makeDate(Number(m[2]), ENGLISH_MONTHS[m[1]!]!, m[3]!, m.index, m.index + m[0].length);
    if (r) out.push(r);
  }
  const hi = new RegExp(`(?<!\\d)(\\d{1,2})\\s+(${HI_MONTH_ALT}),?\\s+(\\d{4})(?!\\d)`, 'g');
  for (const m of text.matchAll(hi)) {
    const r = makeDate(Number(m[1]), HINDI_MONTHS[m[2]!]!, m[3]!, m.index, m.index + m[0].length);
    if (r) out.push(r);
  }
  return out.sort((a, b) => a.start - b.start);
}

export function parseDate(text: string): Parsed<string> {
  const all = findDates(normalizeText(text));
  if (all.length === 0) return absent();
  if (all.length === 1) return all[0]!;
  const values = [...new Set(all.map((d) => d.value ?? d.candidates[0]!))];
  if (values.length === 1 && all.every((d) => d.status === 'FOUND')) return all[0]!;
  return { status: 'AMBIGUOUS', value: null, candidates: values, start: all[0]!.start, end: all.at(-1)!.end };
}

// ---------- N-3 times ----------

export interface TimeToken {
  start: number;
  end: number;
  hour: number;
  minute: number;
  meridiem: 'AM' | 'PM' | null;
}

export function findTimeTokens(text: string): TimeToken[] {
  const out: TimeToken[] = [];
  const re = /(?<![\d.:/-])(\d{1,2})(?:[:.](\d{2}))?(?![\d])(?!\.\d)(?![/-]\d)\s*(a\.?\s?m\.?|p\.?\s?m\.?)?(\s*बजे)?/g;
  for (const m of text.matchAll(re)) {
    const hasMinutes = m[2] !== undefined;
    const mer = m[3];
    const baje = m[4];
    if (!hasMinutes && !mer && !baje) continue;
    const hour = Number(m[1]);
    const minute = hasMinutes ? Number(m[2]) : 0;
    if (hour > 23 || minute > 59) continue;
    let meridiem: TimeToken['meridiem'] = mer ? (mer.startsWith('a') ? 'AM' : 'PM') : null;
    if (!meridiem) {
      const before = text.slice(Math.max(0, m.index - 14), m.index);
      if (MORNING_WORDS.some((w) => before.includes(w))) meridiem = 'AM';
      else if (AFTERNOON_WORDS.some((w) => before.includes(w))) meridiem = 'PM';
    }
    out.push({ start: m.index, end: m.index + m[0].length, hour, minute, meridiem });
  }
  return out;
}

const hhmm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

/** N-3: a start time without AM/PM is accepted in 06:00-12:00; an end time of 1-6 is read as PM; otherwise AMBIGUOUS. */
export function resolveTime(tok: TimeToken, role: 'start' | 'end'): Parsed<string> {
  const { hour: h, minute: mi, meridiem } = tok;
  const found = (v: string): Parsed<string> => ({ status: 'FOUND', value: v, candidates: [], start: tok.start, end: tok.end });
  if (meridiem) {
    if (h < 1 || h > 12) return { status: 'AMBIGUOUS', value: null, candidates: [hhmm(h % 24, mi)], start: tok.start, end: tok.end };
    const h24 = meridiem === 'PM' ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
    return found(hhmm(h24, mi));
  }
  if (h >= 13) return found(hhmm(h, mi));
  if (role === 'start' && h >= 6 && h <= 12) return found(hhmm(h, mi));
  if (role === 'end' && h >= 1 && h <= 6) return found(hhmm(h + 12, mi));
  return { status: 'AMBIGUOUS', value: null, candidates: [hhmm(h, mi), hhmm((h + 12) % 24, mi)], start: tok.start, end: tok.end };
}

// ---------- N-9 time operators ----------

type Op = TimeConstraint['op'];

/** Operator stated around a time token; null when no operator word is present (never defaulted). */
export function operatorFor(text: string, tok: TimeToken): Op | null {
  const after = text.slice(tok.end).replace(/^\s*(ही\s*)?/, '');
  for (const { phrase, op } of HI_OPERATOR_AFTER_TIME) {
    if (after.startsWith(phrase)) {
      // "से" followed by a later time is a range ("10 बजे से 2 बजे तक"), handled by the caller; here it is AT.
      return op;
    }
  }
  const before = text
    .slice(Math.max(0, tok.start - 30), tok.start)
    .replace(/(प्रातः|प्रात:|सुबह|पूर्वाह्न|अपराह्न|दोपहर|सायं|शाम)\s*$/, '')
    .replace(/\s+(only\s+)?$/, ' ')
    .trimEnd();
  for (const { phrase, op } of EN_OPERATOR_BEFORE_TIME) {
    if (new RegExp(`(?<![a-z])${esc(phrase)}$`).test(before)) return op;
  }
  return null;
}

export interface TimesParse {
  schoolStart: Parsed<TimeConstraint>;
  schoolEnd: Parsed<TimeConstraint>;
}

function constraint(op: Op, t: Parsed<string>): Parsed<TimeConstraint> {
  if (t.status === 'FOUND') return { status: 'FOUND', value: { op, time: t.value! }, candidates: [], start: t.start, end: t.end };
  return { status: 'AMBIGUOUS', value: null, candidates: t.candidates.map((time) => ({ op, time })), start: t.start, end: t.end };
}

const RANGE_BETWEEN_HI = /^\s*से\s*(प्रातः|प्रात:|सुबह|पूर्वाह्न|अपराह्न|दोपहर|सायं|शाम)?\s*$/;
const RANGE_BETWEEN_EN = /^\s*(to|till|until|upto|up to|-|–)\s*$/;

/** Times stated in one instruction sentence (matching form). */
export function parseTimes(text: string): TimesParse {
  const toks = findTimeTokens(text);
  if (toks.length === 0) return { schoolStart: absent(), schoolEnd: absent() };
  if (toks.length >= 2) {
    const [t1, t2] = toks as [TimeToken, TimeToken];
    const between = text.slice(t1.end, t2.start);
    if (toks.length === 2 && (RANGE_BETWEEN_HI.test(between) || RANGE_BETWEEN_EN.test(between))) {
      // A stated range: "10:00 बजे से 2:00 बजे तक" / "from 10:00 to 14:00". Both ends are AT (Fixture B wording).
      return { schoolStart: constraint('AT', resolveTime(t1, 'start')), schoolEnd: constraint('AT', resolveTime(t2, 'end')) };
    }
    const cands = toks.map((t) => resolveTime(t, 'start').value).filter((v): v is string => v !== null);
    return {
      schoolStart: { status: 'AMBIGUOUS', value: null, candidates: cands.map((time) => ({ op: 'AT' as Op, time })), start: t1.start, end: toks.at(-1)!.end },
      schoolEnd: absent(),
    };
  }
  const tok = toks[0]!;
  const op = operatorFor(text, tok);
  const t = resolveTime(tok, 'start');
  if (op === null) {
    // A bare time with no operator word is AMBIGUOUS (N-9), never defaulted.
    const time = t.value ?? t.candidates[0]!;
    return {
      schoolStart: { status: 'AMBIGUOUS', value: null, candidates: [{ op: 'AT', time }, { op: 'AFTER', time }], start: tok.start, end: tok.end },
      schoolEnd: absent(),
    };
  }
  return { schoolStart: constraint(op, t), schoolEnd: absent() };
}

// ---------- N-4 class ranges ----------

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
const LEVEL = '(\\d{1,2}|xii|xi|ix|x|viii|vii|vi|iv|v|iii|ii|i)(?![a-z0-9])';
const CLASS_WORD = '(?:कक्षा|class(?:es)?|std\\.?|standard)';
const PRE_ALT = PRE_PRIMARY_WORDS.map(esc).join('|');
const TO = '(?:से|to|till|until|up to|upto|-|–)';

function level(s: string): number | null {
  const n = /^\d+$/.test(s) ? Number(s) : ROMAN[s];
  return n !== undefined && n >= 0 && n <= 12 ? n : null;
}

export function parseClassRange(text: string): Parsed<ClassRange> {
  const pre = new RegExp(`(?:${PRE_ALT})\\s*${TO}\\s*(?:${CLASS_WORD})?\\s*${LEVEL}`);
  let m = pre.exec(text);
  if (m) {
    const hi = level(m[1]!);
    if (hi !== null) return { status: 'FOUND', value: { lo: 0, hi }, candidates: [], start: m.index, end: m.index + m[0].length };
  }
  const range = new RegExp(`${CLASS_WORD}\\s*${LEVEL}\\s*${TO}\\s*(?:${CLASS_WORD})?\\s*${LEVEL}`);
  m = range.exec(text);
  if (m) {
    const lo = level(m[1]!);
    const hi = level(m[2]!);
    if (lo !== null && hi !== null && lo <= hi) return { status: 'FOUND', value: { lo, hi }, candidates: [], start: m.index, end: m.index + m[0].length };
  }
  const upTo = new RegExp(`(?:${CLASS_WORD}\\s*${LEVEL}\\s*तक)|(?:(?:up to|upto|till)\\s*${CLASS_WORD}\\s*${LEVEL})`);
  m = upTo.exec(text);
  if (m) {
    const n = level((m[1] ?? m[2])!);
    if (n !== null) {
      // "up to Class N" does not say whether pre-primary is included (N-4).
      return { status: 'AMBIGUOUS', value: null, candidates: [{ lo: 0, hi: n }, { lo: 1, hi: n }], start: m.index, end: m.index + m[0].length };
    }
  }
  const single = new RegExp(`${CLASS_WORD}\\s*${LEVEL}`);
  m = single.exec(text);
  if (m) {
    const n = level(m[1]!);
    if (n !== null) return { status: 'FOUND', value: { lo: n, hi: n }, candidates: [], start: m.index, end: m.index + m[0].length };
  }
  const preOnly = new RegExp(`(?:${PRE_ALT})`).exec(text);
  if (preOnly) return { status: 'FOUND', value: { lo: 0, hi: 0 }, candidates: [], start: preOnly.index, end: preOnly.index + preOnly[0].length };
  return absent();
}

// ---------- N-5 school categories ----------

const CATEGORY_ORDER: OrderSchoolCategory[] = ['GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED'];

export function parseSchoolCategories(text: string): Parsed<OrderSchoolCategory[]> {
  // Authority names contain category-like words ("बेसिक शिक्षा अधिकारी"); remove them first.
  let t = text;
  for (const a of AUTHORITY_WORDS) for (const w of a.words) t = t.split(w).join(' '.repeat(w.length));
  const specific = new Set<OrderSchoolCategory>();
  let all = false;
  let start = -1;
  let end = -1;
  for (const { category, words } of CATEGORY_WORDS) {
    for (const w of words) {
      const i = findPhrase(t, w);
      if (i < 0) continue;
      if (category === 'ALL') all = true;
      else specific.add(category);
      start = start < 0 ? i : Math.min(start, i);
      end = Math.max(end, i + w.length);
    }
  }
  // Specific categories win over an "all boards" phrase: boards are not school categories (N-5).
  if (specific.size > 0) return { status: 'FOUND', value: CATEGORY_ORDER.filter((c) => specific.has(c)), candidates: [], start, end };
  if (all) return { status: 'FOUND', value: ['ALL'], candidates: [], start, end };
  return absent();
}

// ---------- N-6 authority ----------

export interface AuthorityHit {
  authority: AuthorityId;
  start: number;
  end: number;
}

export function findAuthorities(text: string): AuthorityHit[] {
  const hits: AuthorityHit[] = [];
  const masked = { t: text };
  for (const { authority, words } of AUTHORITY_WORDS) {
    for (const w of words) {
      let i = findPhrase(masked.t, w);
      while (i >= 0) {
        hits.push({ authority, start: i, end: i + w.length });
        masked.t = masked.t.slice(0, i) + ' '.repeat(w.length) + masked.t.slice(i + w.length);
        i = findPhrase(masked.t, w, i + w.length);
      }
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

// ---------- district ----------

export function parseDistrict(text: string): Parsed<'UP-LKO' | 'OTHER'> {
  const lko = LUCKNOW_WORDS.map((w) => findPhrase(text, w)).filter((i) => i >= 0);
  const other = OTHER_DISTRICT_WORDS.map((w) => findPhrase(text, w)).filter((i) => i >= 0);
  if (lko.length && other.length) {
    return { status: 'AMBIGUOUS', value: null, candidates: ['UP-LKO', 'OTHER'], start: Math.min(...lko, ...other), end: -1 };
  }
  if (lko.length) return { status: 'FOUND', value: 'UP-LKO', candidates: [], start: Math.min(...lko), end: Math.min(...lko) + 5 };
  if (other.length) return { status: 'FOUND', value: 'OTHER', candidates: [], start: Math.min(...other), end: Math.min(...other) + 5 };
  return absent();
}

// ---------- N-8 instruction type ----------

export function parseInstructionType(text: string, hasTime: boolean): Parsed<'CLOSED' | 'REVISED_TIMING' | 'ONLINE_PERMITTED'> {
  const found = new Set<'CLOSED' | 'REVISED_TIMING' | 'ONLINE_PERMITTED'>();
  let start = -1;
  for (const { type, words } of INSTRUCTION_KEYWORDS) {
    for (const w of words) {
      const i = findPhrase(text, w);
      if (i >= 0) {
        found.add(type);
        if (start < 0 || i < start) start = i;
      }
    }
  }
  if (hasTime) found.add('REVISED_TIMING');
  if (found.size === 0) return absent();
  if (found.size === 1) {
    const v = [...found][0]!;
    return { status: 'FOUND', value: v, candidates: [], start, end: start + 1 };
  }
  return { status: 'AMBIGUOUS', value: null, candidates: [...found], start, end: start + 1 };
}

// ---------- N-7 / N-10 order numbers ----------

export interface OrderNumberParse {
  status: 'FULL' | 'PARTIAL' | 'ABSENT';
  raw: string | null;
  start: number;
  end: number;
}

export function parseOrderNumber(text: string): OrderNumberParse {
  const re = /(पत्रांक|पत्र संख्या|आदेश संख्या|letter no\.?|order no\.?|ref\.?\s?no\.?|no\.)\s*[:\-–]?\s*([^\s,;।]+(?:\s*\/\s*[^\s,;।]+)*)/;
  const m = re.exec(text);
  if (!m || !/\d/.test(m[2]!)) return { status: 'ABSENT', raw: null, start: -1, end: -1 };
  let raw = m[2]!.replace(/\s+/g, '');
  const after = text.slice(m.index + m[0].length, m.index + m[0].length + 14);
  const partial = /(…|\.\.\.|\?|\[|_{2,})/.test(raw) || /^\s*(…|\.\.\.|\(illegible\)|\[illegible\]|अपठनीय)/.test(after) || /[/-]$/.test(raw);
  raw = raw.replace(/[.।]+$/, '');
  // N-10: a partly legible number is never normalised and never an anchor.
  return { status: partial ? 'PARTIAL' : 'FULL', raw, start: m.index, end: m.index + m[0].length };
}

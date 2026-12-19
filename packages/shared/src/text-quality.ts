/**
 * Deterministic quality checks for a PDF page's embedded text (M3-0 design, section 3).
 * Shared by the browser (decides which pages to render) and the worker (authoritative). A page is usable only if no
 * rule fires; every rule is conservative, because a false "usable" puts unchecked text in front of the engine.
 * Thresholds are provisional until the calibration on real notices (M3-7).
 */

export const TEXT_QUALITY_REASONS = ['TOO_LITTLE_TEXT', 'NO_LETTERS', 'UNMAPPED_GLYPHS', 'BROKEN_DEVANAGARI_ORDER', 'LIKELY_LEGACY_FONT'] as const;
export type TextQualityReason = (typeof TEXT_QUALITY_REASONS)[number];

export interface TextQualityThresholds {
  minChars: number;
  maxUnmappedShare: number;
  maxBrokenDevanagariWordShare: number;
  minCommonWordShare: number;
  maxOddSymbolShare: number;
}

export const DEFAULT_TEXT_QUALITY: TextQualityThresholds = {
  minChars: 40,
  maxUnmappedShare: 0.01,
  maxBrokenDevanagariWordShare: 0.05,
  minCommonWordShare: 0.05,
  maxOddSymbolShare: 0.03,
};

export interface TextQualityStats {
  chars: number;
  devanagariLetters: number;
  latinLetters: number;
  unmapped: number;
  devanagariWords: number;
  brokenDevanagariWords: number;
  latinWords: number;
  commonLatinWords: number;
  oddSymbols: number;
}

export interface TextQuality {
  usable: boolean;
  reasons: TextQualityReason[];
  stats: TextQualityStats;
}

// Devanagari letters: independent vowels, consonants, nukta forms (U+0904-U+0939, U+0958-U+0961, U+0972-U+097F).
const DEV_LETTER = /[\u0904-\u0939\u0958-\u0961\u0972-\u097F]/u;
// Dependent vowel signs, virama and nukta: never the first character of a correctly ordered word.
const DEV_DEPENDENT = /^[\u093A-\u094F\u0955-\u0957\u0962\u0963\u093C]/u;
const DEV_WORD = /[\u0900-\u097F]+/gu;
const LATIN_LETTER = /[A-Za-z]/;
const LATIN_WORD = /[A-Za-z]{2,}/g;
// Legacy Hindi fonts (Kruti Dev and similar) map Hindi glyphs to these ASCII symbols heavily.
const ODD_SYMBOL = /[{}~`|^\\;]/;

/** Common words in English school and government notices. A legacy-font page decodes to almost none of these. */
const COMMON_WORDS = new Set(
  (
    'the of and to in for is on by be as at or with from this that are all will shall not no it its an a ' +
    'school schools class classes order orders office officer district magistrate education basic board date dated ' +
    'time timing timings from till up till hours am pm students student teachers teacher parents till holiday holidays ' +
    'closed open reference letter no ref subject regarding hereby directed instructed government aided recognised recognized ' +
    'private council winter cold weather wave due upto until till lucknow uttar pradesh copy information necessary action'
  ).split(/\s+/),
);

const count = (s: string, re: RegExp) => [...s].filter((c) => re.test(c)).length;

export function textQuality(text: string, t: TextQualityThresholds = DEFAULT_TEXT_QUALITY): TextQuality {
  const nonSpace = [...text.replace(/\s+/gu, '')];
  const chars = nonSpace.length;
  const unmapped = nonSpace.filter((c) => {
    const cp = c.codePointAt(0)!;
    return cp === 0xfffd || (cp >= 0xe000 && cp <= 0xf8ff);
  }).length;
  const devanagariLetters = count(text, DEV_LETTER);
  const latinLetters = count(text, LATIN_LETTER);
  const devWords = text.match(DEV_WORD) ?? [];
  const brokenDevanagariWords = devWords.filter((w) => DEV_DEPENDENT.test(w)).length;
  const latinWords = (text.match(LATIN_WORD) ?? []).map((w) => w.toLowerCase());
  const commonLatinWords = latinWords.filter((w) => COMMON_WORDS.has(w)).length;
  const oddSymbols = count(text, ODD_SYMBOL);

  const stats: TextQualityStats = {
    chars,
    devanagariLetters,
    latinLetters,
    unmapped,
    devanagariWords: devWords.length,
    brokenDevanagariWords,
    latinWords: latinWords.length,
    commonLatinWords,
    oddSymbols,
  };

  const reasons: TextQualityReason[] = [];
  if (chars < t.minChars) reasons.push('TOO_LITTLE_TEXT');
  if (devanagariLetters + latinLetters === 0) reasons.push('NO_LETTERS');
  if (chars > 0 && unmapped / chars > t.maxUnmappedShare) reasons.push('UNMAPPED_GLYPHS');
  if (devWords.length > 0 && brokenDevanagariWords / devWords.length > t.maxBrokenDevanagariWordShare) reasons.push('BROKEN_DEVANAGARI_ORDER');
  if (latinLetters > devanagariLetters) {
    const fewCommon = latinWords.length === 0 || commonLatinWords / latinWords.length < t.minCommonWordShare;
    const manyOdd = chars > 0 && oddSymbols / chars > t.maxOddSymbolShare;
    if (fewCommon || manyOdd) reasons.push('LIKELY_LEGACY_FONT');
  }
  return { usable: reasons.length === 0, reasons, stats };
}

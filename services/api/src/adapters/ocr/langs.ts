/** Tesseract language settings (no dependency on tesseract.js, so config can validate them). */
export const TESSERACT_LANG_CODES = ['eng', 'hin'] as const;
export type TesseractLang = (typeof TESSERACT_LANG_CODES)[number];

/**
 * Default order: English first, Hindi second (owner decision, 19 Dec 2026). Tesseract treats the first language as
 * primary. With Hindi primary, the Latin digits that orders use for dates, times and classes were misread on the
 * owner's two real circulars and on synthetic Hindi pages (12 -> t2, 11 -> 0, कक्षा 12 -> कक्षा 2); with English
 * primary they were read correctly. Observed on a small sample only: not a general claim, and re-evaluated in the
 * broader calibration. Configurable through TESSERACT_LANGS.
 */
export const TESSERACT_LANGS: readonly TesseractLang[] = ['eng', 'hin'];

/** Parses "eng+hin" style settings: bundled languages only, no duplicates, at least one. Null when invalid. */
export function parseTesseractLangs(value: string): TesseractLang[] | null {
  const parts = value.split('+').map((p) => p.trim());
  if (!parts.length || new Set(parts).size !== parts.length) return null;
  return parts.every((p): p is TesseractLang => (TESSERACT_LANG_CODES as readonly string[]).includes(p)) ? parts : null;
}

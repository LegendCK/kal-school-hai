import type { ExtractedDocument, ExtractedException, ExtractedField, ExtractedInstruction, OcrDocument } from '@ksh/shared';
import {
  findAuthorities,
  findDates,
  findPhrase,
  normalizeDisplay,
  parseClassRange,
  parseDistrict,
  parseInstructionType,
  parseOrderNumber,
  parseSchoolCategories,
  parseTimes,
  toAsciiDigits,
  type Parsed,
} from '../normalize/index.js';
import {
  ADDRESSED_WORDS,
  AUTHORITY_WORDS,
  DISTRICT_SUFFIX_WORDS,
  DISTRIBUTION_MARKERS,
  HOLDER_END_WORDS,
  ISSUE_DATE_LABELS,
  NAMED_SCHOOL_HOLDERS,
  NOT_COVERED_WORDS,
  OPEN_SCOPE_WORDS,
  PERMISSION_WORDS,
  PUBLICATION_AFTER_WORDS,
  PUBLICATION_WORDS,
  REFERENCE_WORDS,
  SUPERSESSION_WORDS,
  TITLE_WORDS,
  UNCHANGED_WORDS,
} from '../normalize/lexicon.js';

interface LineSpan {
  lineId: string;
  page: number;
  start: number;
  end: number;
  confidence: number | null;
}

interface Span {
  start: number;
  end: number;
}

export interface RuleExtraction {
  document: ExtractedDocument;
  /** Non-space characters read (gate G-1). */
  textChars: number;
  /** Share of non-space characters that are letters, marks or digits (gate G-1). */
  alnumRatio: number;
}

/** Text of an OCR document laid out once, with offsets back to OCR lines. */
export class LaidOutText {
  readonly display: string;
  readonly norm: string;
  readonly lines: LineSpan[];

  constructor(ocr: OcrDocument) {
    const parts: string[] = [];
    const lines: LineSpan[] = [];
    let offset = 0;
    for (const page of ocr.pages) {
      for (const line of page.lines) {
        const d = normalizeDisplay(line.text);
        if (!d) continue;
        if (parts.length) offset += 1; // joining space
        lines.push({ lineId: line.lineId, page: page.page, start: offset, end: offset + d.length, confidence: line.confidence });
        parts.push(d);
        offset += d.length;
      }
    }
    this.display = parts.join(' ');
    this.norm = toAsciiDigits(this.display).toLowerCase();
    this.lines = lines;
  }

  linesFor(span: Span): LineSpan[] {
    return this.lines.filter((l) => l.start < span.end && l.end > span.start);
  }

  field<T>(p: Parsed<T>, base = 0, quoteSpan?: Span): ExtractedField<T> {
    if (p.status === 'ABSENT') return emptyField<T>();
    const span = quoteSpan ?? { start: base + p.start, end: base + Math.max(p.end, p.start + 1) };
    const ls = this.linesFor(span);
    const confs = ls.map((l) => l.confidence);
    return {
      status: p.status,
      value: p.value,
      candidates: p.status === 'AMBIGUOUS' ? p.candidates : [],
      quote: this.display.slice(span.start, span.end).trim() || null,
      page: ls[0]?.page ?? null,
      lineIds: ls.map((l) => l.lineId),
      parsedBy: 'RULES',
      ocrConfidence: confs.length && confs.every((c) => c !== null) ? Math.min(...(confs as number[])) : null,
    };
  }
}

const AUTHORITY_PHRASES = AUTHORITY_WORDS.flatMap((a) => a.words).sort((a, b) => b.length - a.length);
const FILLER = new RegExp(
  `^(?:[\\s,/()\\-–:;]+|\\([^)]{0,24}\\)|(?:${[...DISTRICT_SUFFIX_WORDS, ...AUTHORITY_PHRASES, 'जिला', 'district', 'एवं', 'तथा', 'व', 'and', 'the']
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')})(?![a-z\\u0900-\\u0963\\u0966-\\u097F]))`,
);

/**
 * When the office named just before `pos` is the addressee (only names, districts and joiners until "को"/"for"),
 * the end of the addressing word; otherwise -1.
 */
function addressedEnd(norm: string, pos: number): number {
  let rest = norm.slice(pos, pos + 160);
  let at = pos;
  for (let guard = 0; guard < 20; guard++) {
    const m = FILLER.exec(rest);
    if (!m || m[0].length === 0) break;
    rest = rest.slice(m[0].length);
    at += m[0].length;
  }
  const w = ADDRESSED_WORDS.find((a) => findPhrase(rest, a) === 0);
  return w === undefined ? -1 : at + w.length;
}

const DISTRICT_NAME = new RegExp(
  `(?<![a-z\\u0900-\\u0963\\u0966-\\u097F])(?:${DISTRICT_SUFFIX_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![a-z\\u0900-\\u0963\\u0966-\\u097F])`,
  'g',
);

/** A signature line holds an office and nothing else but the district, an officer's name in brackets and punctuation. */
function isSignatureLine(line: string): boolean {
  let rest = line.replace(/\([^)]*\)/g, ' ').replace(DISTRICT_NAME, ' ');
  rest = rest.replace(/[\s,।|.:;\-–/]+/g, ' ').trim().replace(/^(जिला|district)\s+/, '');
  return AUTHORITY_PHRASES.some((w) => rest === w || rest === `जिला ${w}`);
}

export function emptyField<T>(): ExtractedField<T> {
  return { status: 'ABSENT', value: null, candidates: [], quote: null, page: null, lineIds: [], parsedBy: 'RULES', ocrConfidence: null };
}

const ABBREVIATIONS = /(?:^|[\s(])(no|nos|dr|sri|shri|smt|st|a\.m|p\.m|w\.e\.f|i\.e|e\.g|ref|vs|govt|u\.p)$/;

/**
 * Sentence spans: split at danda, ';', or '.' followed by a space (not after common abbreviations or inside numbers),
 * and before each offset in `breaks` (the start of a numbered or bulleted item: real orders list instructions as
 * "1) ...", "2) ..." whose preamble often has no full stop).
 */
export function sentences(norm: string, breaks: readonly number[] = []): Span[] {
  const out: Span[] = [];
  const breakAt = new Set(breaks);
  let start = 0;
  for (let i = 0; i < norm.length; i++) {
    if (breakAt.has(i) && i > start) {
      if (norm.slice(start, i).trim()) out.push({ start, end: i });
      start = i;
    }
    const ch = norm[i];
    let cut = false;
    if (ch === '।' || ch === '|' || ch === ';') cut = true;
    else if (ch === '.' && (i + 1 >= norm.length || norm[i + 1] === ' ')) {
      cut = !ABBREVIATIONS.test(norm.slice(Math.max(0, i - 8), i));
    }
    if (cut) {
      if (norm.slice(start, i).trim()) out.push({ start, end: i });
      start = i + 1;
    }
  }
  if (norm.slice(start).trim()) out.push({ start, end: norm.length });
  return out;
}

function datesInSentence(text: string): { from: Parsed<string>; to: Parsed<string> } {
  const ds = findDates(text);
  let from: Parsed<string> = { status: 'ABSENT', value: null, candidates: [], start: -1, end: -1 };
  let to: Parsed<string> = { ...from };
  for (let i = 0; i < ds.length; i++) {
    const d = ds[i]!;
    const next = ds[i + 1];
    if (next && /^\s*(से|to|till|until|upto|up to|-|–)\s*(दिनांक\s*)?$/.test(text.slice(d.end, next.start))) {
      from = d;
      to = next;
      i++;
      continue;
    }
    const after = text.slice(d.end, d.end + 12);
    const before = text.slice(Math.max(0, d.start - 22), d.start);
    if (/^\s*से(?!\s*(पहले|पूर्व))/.test(after) || /(from|w\.e\.f\.?|with effect from)\s*$/.test(before)) from = d;
    else if (/^\s*तक/.test(after) || /(till|until|up to|upto)\s*$/.test(before)) to = d;
  }
  return { from, to };
}

/** "1) ", "2. ", "(3) ", "a) ", bullets, and the "o"/"०" that OCR makes of a bullet. */
const LIST_ITEM = /^(?:\(?\d{1,2}\s*[).]|\(?[a-h]\)|[•●▪◦‣∙·*]|[o०]\.?)(?=\s)/;
const lineText = (t: LaidOutText, l: LineSpan) => t.norm.slice(l.start, l.end);
const isDistributionMarker = (text: string) => text.length <= 80 && DISTRIBUTION_MARKERS.some((w) => findPhrase(text, w) === 0);

/** Exception for one named school (its principal or manager is given permission or exemption). */
function isNamedSchoolException(text: string): boolean {
  return NAMED_SCHOOL_HOLDERS.some((w) => findPhrase(text, w) >= 0) && PERMISSION_WORDS.some((w) => findPhrase(text, w) >= 0);
}

const escRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** First whole-word occurrence of any of `words` (Devanagari-aware: a word inside another word does not count). */
function wordAt(text: string, words: readonly string[]): number {
  const m = new RegExp(`(?<![a-z0-9\\u0900-\\u0963\\u0966-\\u097F])(?:${words.map(escRe).join('|')})(?![a-z0-9\\u0900-\\u0963\\u0966-\\u097F])`).exec(text);
  return m ? m.index : -1;
}

type ExceptionKind = ExtractedException['kind'];

/** The exception a sentence states, if any. A one-school permission, or a category kept as it was or not covered. */
function exceptionKind(text: string): ExceptionKind | null {
  if (isNamedSchoolException(text)) return 'NAMED_SCHOOL_PERMISSION';
  if (parseSchoolCategories(text).status === 'ABSENT') return null;
  if (wordAt(text, UNCHANGED_WORDS) >= 0) return 'CATEGORY_UNCHANGED';
  if (wordAt(text, NOT_COVERED_WORDS) >= 0) return 'NOT_COVERED';
  return null;
}

/**
 * Span of the excepted school's name as printed: from the holder's title to the addressing word or the verb. Called
 * only for a NAMED_SCHOOL_PERMISSION sentence, which always holds a holder's title.
 */
function holderSpan(text: string): Span {
  const start = Math.min(...NAMED_SCHOOL_HOLDERS.map((w) => findPhrase(text, w)).filter((i) => i >= 0));
  const rel = wordAt(text.slice(start + 1), HOLDER_END_WORDS);
  let end = rel < 0 ? text.length : start + 1 + rel;
  while (end > start && /[\s,;:\-–]/.test(text[end - 1]!)) end--;
  return { start, end };
}

/**
 * When an exception applies. A stated range, or one date "को"/"on" (that day only). Any other set of dates, such as
 * a cited letter's date beside the permitted day, is AMBIGUOUS: no date is chosen.
 */
function exceptionDates(text: string): { from: Parsed<string>; to: Parsed<string> } {
  const ds = findDates(text);
  const none: Parsed<string> = { status: 'ABSENT', value: null, candidates: [], start: -1, end: -1 };
  if (ds.length === 0) return { from: none, to: none };
  const r = datesInSentence(text);
  const used = [r.from, r.to].filter((p) => p.status !== 'ABSENT');
  const d = ds[0]!;
  if (ds.length === 1 && used.length) return r;
  if (ds.length === 1 && (/^\s*(को|on)(?![a-z\u0900-\u0963\u0966-\u097F])/.test(text.slice(d.end, d.end + 6)) || /(?<![a-z])on\s*$/.test(text.slice(Math.max(0, d.start - 4), d.start)))) {
    return { from: d, to: d };
  }
  if (ds.length === 2 && used.length === 2) return r;
  const values = [...new Set(ds.flatMap((x) => (x.value !== null ? [x.value] : x.candidates)))];
  const amb: Parsed<string> = { status: 'AMBIGUOUS', value: null, candidates: values, start: d.start, end: ds.at(-1)!.end };
  return { from: amb, to: amb };
}

export function extractRules(ocr: OcrDocument): RuleExtraction {
  const t = new LaidOutText(ocr);
  const norm = t.norm;
  const markerLine = t.lines.find((l) => isDistributionMarker(lineText(t, l)));
  /** Start of the distribution (copy) list, or the end of the text when there is none. */
  const distributionStart = markerLine?.start ?? norm.length;
  // The title line ("आदेश", "ORDER") separates the letterhead from the body, which has no full stop between them.
  const titleIndex = t.lines.slice(0, 10).findIndex((l) => TITLE_WORDS.some((w) => lineText(t, l).replace(/[\s:.\-–|।]+$/, '') === w));
  const titleLine = titleIndex >= 0 ? t.lines[titleIndex] : undefined;
  const bodyLine = titleIndex >= 0 ? t.lines[titleIndex + 1] : undefined;
  const breaks = t.lines.filter((l) => LIST_ITEM.test(lineText(t, l)) || l === markerLine || l === titleLine || l === bodyLine).map((l) => l.start);
  const sents = sentences(norm, breaks);

  // Instructions: one per sentence that contains a class expression (BACKEND 5.3). Sentences in the distribution
  // list are addressed to one office, and a permission for one named school is an exception: neither is a general
  // instruction.
  const instructionSents: Span[] = [];
  const instructions: ExtractedInstruction[] = [];
  // Exceptions (C12): kept wherever they are, the distribution list included, with their exact text and evidence.
  // A sentence that states an exception is never also an instruction.
  const exceptions: ExtractedException[] = [];
  const exceptionSents = new Set<Span>();
  for (const s of sents) {
    const text = norm.slice(s.start, s.end);
    const kind = exceptionKind(text);
    if (!kind) continue;
    exceptionSents.add(s);
    const ls = t.linesFor(s);
    const h = kind === 'NAMED_SCHOOL_PERMISSION' ? holderSpan(text) : null;
    const holderText = h ? t.display.slice(s.start + h.start, s.start + h.end).trim() : '';
    const times = parseTimes(text);
    const { from, to } = exceptionDates(text);
    exceptions.push({
      exceptionId: `x${exceptions.length + 1}`,
      kind,
      text: t.display.slice(s.start, s.end).trim(),
      page: ls[0]?.page ?? null,
      lineIds: ls.map((l) => l.lineId),
      inDistributionList: s.start >= distributionStart,
      holder: h && holderText ? t.field({ status: 'FOUND', value: holderText, candidates: [], start: h.start, end: h.end }, s.start) : emptyField(),
      openEndedScope: wordAt(text, OPEN_SCOPE_WORDS) >= 0,
      scope: { classRange: t.field(parseClassRange(text), s.start), schoolCategories: t.field(parseSchoolCategories(text), s.start) },
      conditions: {
        effectiveFrom: t.field(from, s.start),
        effectiveTo: t.field(to, s.start),
        schoolStart: t.field(times.schoolStart, s.start),
        schoolEnd: t.field(times.schoolEnd, s.start),
      },
    });
  }
  for (const s of sents) {
    const text = norm.slice(s.start, s.end);
    if (s.start >= distributionStart || exceptionSents.has(s)) continue;
    const cr = parseClassRange(text);
    if (cr.status === 'ABSENT') continue;
    instructionSents.push(s);
    const times = parseTimes(text);
    const it = parseInstructionType(text, times.schoolStart.status !== 'ABSENT');
    const cats = parseSchoolCategories(text);
    const { from, to } = datesInSentence(text);
    instructions.push({
      instructionType: t.field(it, s.start, it.status === 'ABSENT' ? undefined : { start: s.start, end: s.end }),
      classRange: t.field(cr, s.start),
      schoolCategories: t.field(cats, s.start),
      effectiveFrom: t.field(from, s.start),
      effectiveTo: t.field(to, s.start),
      schoolStart: t.field(times.schoolStart, s.start),
      schoolEnd: t.field(times.schoolEnd, s.start),
    });
  }
  // Issue date. Decided from the words around each date rather than the whole sentence, because OCR often runs the
  // header into the body without a sentence break.
  const allDates = findDates(norm);
  /** Opens or closes a stated effective range, or follows from/till: an effective date, not the issue date. */
  const isEffectiveDate = (d: (typeof allDates)[number]) =>
    /^\s*(से|to|till|until|तक|-|–)(?![a-z])/.test(norm.slice(d.end, d.end + 8)) ||
    allDates.some((o) => o !== d && o.end <= d.start && /^\s*(से|to|till|until|-|–)\s*(दिनांक\s*)?$/.test(norm.slice(o.end, d.start))) ||
    /(from|w\.e\.f\.?|with effect from|till|until|up to|upto)\s*(dated\s*)?$/.test(norm.slice(Math.max(0, d.start - 22), d.start));
  /** Cites another document: a reference or cancellation word shortly before it, or a cancellation word shortly after it. */
  const isReferenceDate = (d: (typeof allDates)[number]) => {
    // Windows stay on the date's own OCR line: a missed reference leaves the date labelled (at worst AMBIGUOUS),
    // whereas a window spilling into the next line could hide the real issue date.
    const line = t.lines.find((l) => l.start <= d.start && d.start < l.end);
    const prevEnd = Math.max(line?.start ?? 0, ...allDates.filter((o) => o.end <= d.start).map((o) => o.end));
    const before = norm.slice(Math.max(prevEnd, d.start - 45), d.start);
    const after = norm.slice(d.end, Math.min(d.end + 30, line?.end ?? norm.length));
    return [...REFERENCE_WORDS, ...SUPERSESSION_WORDS].some((w) => findPhrase(before, w) >= 0) || SUPERSESSION_WORDS.some((w) => findPhrase(after, w) >= 0);
  };
  /** A website or portal publication date is never the order's issue date. */
  const isPublicationDate = (d: (typeof allDates)[number]) => {
    const line = t.lines.find((l) => l.start <= d.start && d.start < l.end);
    const before = norm.slice(Math.max(line?.start ?? 0, d.start - 45), d.start);
    const after = norm.slice(d.end, Math.min(d.end + 30, line?.end ?? norm.length));
    return PUBLICATION_WORDS.some((w) => findPhrase(before, w) >= 0) || PUBLICATION_AFTER_WORDS.some((w) => findPhrase(after, w) >= 0);
  };
  const candidatesForIssue = allDates.filter((d) => !isEffectiveDate(d) && !isReferenceDate(d) && !isPublicationDate(d));
  const labelled = candidatesForIssue.filter((d) => ISSUE_DATE_LABELS.some((l) => findPhrase(norm.slice(Math.max(0, d.start - 14), d.start), l) >= 0));
  const headerEnd = t.lines[Math.min(4, t.lines.length - 1)]?.end ?? 0;
  const values = [...new Set(labelled.map((d) => d.value ?? d.candidates[0]!))];
  let issueDate: ExtractedField<string>;
  let issueDateStart = -1;
  if (values.length === 1) {
    issueDate = t.field(labelled[0]!);
    issueDateStart = labelled[0]!.start;
  }
  else if (values.length > 1) {
    issueDate = t.field<string>({ status: 'AMBIGUOUS', value: null, candidates: values, start: labelled[0]!.start, end: labelled.at(-1)!.end });
  } else {
    const header = candidatesForIssue.filter((d) => d.start < headerEnd);
    issueDate = header.length ? t.field(header.at(-1)!) : emptyField();
    issueDateStart = header.at(-1)?.start ?? -1;
  }

  // Authority: the issuing office in the letterhead, cross-checked with the signature block. Offices that are
  // addressed ("... लखनऊ को अनुपालनार्थ", "... for information") or listed in the distribution list are recipients.
  const allHits = findAuthorities(norm);
  const hits = allHits.filter((h) => addressedEnd(norm, h.end) < 0);
  const lineOf = (pos: number) => t.lines.find((l) => l.start <= pos && pos < l.end);
  const onSignatureLine = (h: (typeof hits)[number]) => {
    const l = lineOf(h.start);
    return l !== undefined && isSignatureLine(lineText(t, l));
  };
  const eligible = hits.filter((h) => h.start < distributionStart || onSignatureLine(h));
  const letterheadEnd = Math.max(headerEnd, titleLine?.start ?? 0);
  const headerHit = eligible.find((h) => h.start < letterheadEnd);
  // The signature is compared with the letterhead wherever it sits (a short page can fit both in the header window).
  // Without a readable signature line, the last other mention is used, as in M1.
  const others = eligible.filter((h) => h !== headerHit);
  const lastHit = others.filter(onSignatureLine).at(-1) ?? others.at(-1);
  let issuerAuthority: ExtractedField<(typeof hits)[number]['authority']>;
  if (!headerHit && !lastHit) issuerAuthority = emptyField();
  else if (headerHit && lastHit && headerHit.authority !== lastHit.authority) {
    issuerAuthority = t.field({
      status: 'AMBIGUOUS',
      value: null,
      candidates: [headerHit.authority, lastHit.authority],
      start: headerHit.start,
      end: lastHit.end,
    });
  } else {
    const h = (headerHit ?? lastHit)!;
    issuerAuthority = t.field({ status: 'FOUND', value: h.authority, candidates: [], start: h.start, end: h.end });
  }

  // Order number: only a completely legible number is used (N-10).
  const on = parseOrderNumber(norm);
  let orderNumber: ExtractedField<string>;
  if (on.status === 'FULL') {
    const rawDisplay = toAsciiDigits(t.display.slice(on.start, on.end))
      .replace(/^(पत्रांक|पत्र संख्या|आदेश संख्या|letter no\.?|order no\.?|ref\.?\s?no\.?|no\.)\s*[:\-–]?\s*/i, '')
      .replace(/\s+/g, '')
      .replace(/[.।]+$/, '');
    orderNumber = t.field({ status: 'FOUND', value: rawDisplay || on.raw!, candidates: [], start: on.start, end: on.end });
  } else if (on.status === 'PARTIAL') {
    orderNumber = { ...t.field({ status: 'FOUND', value: on.raw!, candidates: [], start: on.start, end: on.end }), status: 'ABSENT', value: null };
  } else orderNumber = emptyField();

  // District (jurisdiction): read from the letterhead, the operative text (including a statement such as "जनपद
  // लखनऊ के समस्त विद्यालयों") and the signature. The distribution list, apart from its signature lines, and offices
  // the order is addressed to name recipients, not the district the order governs. Masked text keeps its offsets.
  const notJurisdiction: Span[] = allHits.flatMap((h) => {
    const end = addressedEnd(norm, h.end);
    return end < 0 ? [] : [{ start: h.start, end }];
  });
  for (const l of t.lines) if (l.start >= distributionStart && !isSignatureLine(lineText(t, l))) notJurisdiction.push(l);
  let districtText = norm;
  for (const m of notJurisdiction) districtText = districtText.slice(0, m.start) + ' '.repeat(m.end - m.start) + districtText.slice(m.end);
  const district = parseDistrict(districtText);

  const supersessionReferences = sents.flatMap((s) => {
    const text = norm.slice(s.start, s.end);
    const kw = Math.min(...SUPERSESSION_WORDS.map((w) => findPhrase(text, w)).filter((i) => i >= 0));
    if (!Number.isFinite(kw)) return [];
    // The cited order is the one named closest before the cancellation word (header text may share the sentence).
    // The order's own issue date is never the cited one.
    const ds = findDates(text).filter((x) => s.start + x.start !== issueDateStart);
    const d = ds.filter((x) => x.end <= kw).at(-1) ?? ds.find((x) => x.start >= kw);
    const numberRe = /(पत्रांक|पत्र संख्या|आदेश संख्या|letter no|order no)/g;
    const labels = [...text.matchAll(numberRe)].map((m) => m.index);
    const at = labels.filter((i) => i < kw).at(-1) ?? labels.find((i) => i >= kw);
    const n = at === undefined ? null : parseOrderNumber(text.slice(at));
    return [{ rawText: t.display.slice(s.start, s.end).trim(), referencedDate: d?.value ?? null, referencedNumber: n?.status === 'FULL' ? n.raw : null }];
  });

  const orderNumberLabels = [...norm.matchAll(/(पत्रांक|पत्र संख्या|आदेश संख्या|letter no|order no)/g)].length;
  const devanagari = (t.display.match(/[\u0900-\u097F]/g) ?? []).length;
  const latin = (t.display.match(/[A-Za-z]/g) ?? []).length;
  const languageDetected: 'hi' | 'en' | 'mixed' = devanagari > latin * 4 ? 'hi' : latin > devanagari * 4 ? 'en' : 'mixed';

  const nonSpace = t.display.replace(/\s/g, '');
  const alnum = (nonSpace.match(/[\p{L}\p{M}\p{N}]/gu) ?? []).length;

  return {
    document: {
      issuerAuthority,
      orderNumber,
      issueDate,
      districtMentioned: t.field(district),
      instructions,
      supersessionReferences,
      exceptions,
      signals: {
        multipleOrderBlocksSuspected: orderNumberLabels > 1,
        distinctIssueDatesFound: values.length,
        languageDetected,
      },
    },
    textChars: nonSpace.length,
    alnumRatio: nonSpace.length ? alnum / nonSpace.length : 0,
  };
}

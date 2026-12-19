import type { ExtractedDocument, ExtractedField, ExtractedInstruction, OcrDocument } from '@ksh/shared';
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
import { ISSUE_DATE_LABELS, REFERENCE_WORDS, SUPERSESSION_WORDS } from '../normalize/lexicon.js';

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

export function emptyField<T>(): ExtractedField<T> {
  return { status: 'ABSENT', value: null, candidates: [], quote: null, page: null, lineIds: [], parsedBy: 'RULES', ocrConfidence: null };
}

const ABBREVIATIONS = /(?:^|[\s(])(no|nos|dr|sri|shri|smt|st|a\.m|p\.m|w\.e\.f|i\.e|e\.g|ref|vs|govt|u\.p)$/;

/** Sentence spans: split at danda, ';', or '.' followed by a space (not after common abbreviations or inside numbers). */
export function sentences(norm: string): Span[] {
  const out: Span[] = [];
  let start = 0;
  for (let i = 0; i < norm.length; i++) {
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

export function extractRules(ocr: OcrDocument): RuleExtraction {
  const t = new LaidOutText(ocr);
  const norm = t.norm;
  const sents = sentences(norm);

  // Instructions: one per sentence that contains a class expression (BACKEND 5.3).
  const instructionSents: Span[] = [];
  const instructions: ExtractedInstruction[] = [];
  for (const s of sents) {
    const text = norm.slice(s.start, s.end);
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
  const inInstruction = (i: number) => instructionSents.some((s) => i >= s.start && i < s.end);
  const sentenceOf = (i: number) => sents.find((s) => i >= s.start && i < s.end) ?? { start: 0, end: norm.length };

  // Issue date: a labelled date outside instruction and reference sentences, else the last date in the header.
  const allDates = findDates(norm);
  const labelled = allDates.filter((d) => {
    // A labelled date that opens or closes an effective range ("दिनांक 02.01.2023 से ...") is not the issue date.
    if (/^\s*(से|to|till|until|तक|-|–)(?![a-z])/.test(norm.slice(d.end, d.end + 8))) return false;
    if (allDates.some((o) => o !== d && o.end <= d.start && /^\s*(से|to|till|until|-|–)\s*$/.test(norm.slice(o.end, d.start)))) return false;
    const s = sentenceOf(d.start);
    const sentence = norm.slice(s.start, s.end);
    if (REFERENCE_WORDS.some((w) => findPhrase(sentence, w) >= 0)) return false;
    const before = norm.slice(Math.max(0, d.start - 14), d.start);
    return ISSUE_DATE_LABELS.some((l) => findPhrase(before, l) >= 0);
  });
  const headerEnd = t.lines[Math.min(4, t.lines.length - 1)]?.end ?? 0;
  const values = [...new Set(labelled.map((d) => d.value ?? d.candidates[0]!))];
  let issueDate: ExtractedField<string>;
  if (values.length === 1) issueDate = t.field(labelled[0]!);
  else if (values.length > 1) {
    issueDate = t.field<string>({ status: 'AMBIGUOUS', value: null, candidates: values, start: labelled[0]!.start, end: labelled.at(-1)!.end });
  } else {
    const header = allDates.filter((d) => d.start < headerEnd && !inInstruction(d.start));
    issueDate = header.length ? t.field(header.at(-1)!) : emptyField();
  }

  // Authority: the issuing office in the header, cross-checked with the last mention (signature block).
  const hits = findAuthorities(norm);
  const headerHit = hits.find((h) => h.start < headerEnd);
  const lastHit = hits.at(-1);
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

  const district = parseDistrict(norm);

  const supersessionReferences = sents
    .filter((s) => SUPERSESSION_WORDS.some((w) => findPhrase(norm.slice(s.start, s.end), w) >= 0))
    .map((s) => {
      const text = norm.slice(s.start, s.end);
      const d = findDates(text)[0];
      const n = parseOrderNumber(text);
      return { rawText: t.display.slice(s.start, s.end).trim(), referencedDate: d?.value ?? null, referencedNumber: n.status === 'FULL' ? n.raw : null };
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

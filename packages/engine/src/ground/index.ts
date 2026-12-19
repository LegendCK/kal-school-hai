import type { DroppedField, ExtractedDocument, ExtractedField, OcrDocument } from '@ksh/shared';
import {
  findAuthorities,
  normalizeOrderNumber,
  normalizeText,
  parseClassRange,
  parseDate,
  parseInstructionType,
  parseOrderNumber,
  parseSchoolCategories,
  parseTimes,
} from '../normalize/index.js';

/** A field proposed by the optional LLM locator (BACKEND 5.4). Never trusted on its own. */
export interface ProposedField {
  /** `issueDate`, `issuerAuthority`, `orderNumber`, or `instructions[i].<field>`. */
  field: string;
  value: unknown;
  quote: string;
  page: number;
  lineIds: string[];
}

export interface LlmProposal {
  fields: ProposedField[];
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** G-Q2: re-parse the quote deterministically. Returns the reproduced value or undefined when no parser applies. */
export function reparse(field: string, quote: string): unknown {
  const t = normalizeText(quote);
  const base = field.replace(/^instructions\[\d+\]\./, '');
  switch (base) {
    case 'issueDate':
    case 'effectiveFrom':
    case 'effectiveTo':
      return parseDate(quote).value;
    case 'issuerAuthority': {
      const hits = [...new Set(findAuthorities(t).map((h) => h.authority))];
      return hits.length === 1 ? hits[0] : null;
    }
    case 'orderNumber': {
      // N-10: a partly legible number never reproduces a value, so a guessed suffix cannot be grounded.
      const p = parseOrderNumber(t);
      if (p.status === 'FULL') return normalizeOrderNumber(p.raw!);
      if (p.status === 'PARTIAL' || /(…|\.\.\.|\?)/.test(quote)) return null;
      const bare = normalizeOrderNumber(quote);
      return /\d/.test(bare) ? bare : null;
    }
    case 'classRange':
      return parseClassRange(t).value;
    case 'schoolCategories':
      return parseSchoolCategories(t).value;
    case 'schoolStart':
      return parseTimes(t).schoolStart.value;
    case 'schoolEnd':
      return parseTimes(t).schoolEnd.value;
    case 'instructionType':
      return parseInstructionType(t, parseTimes(t).schoolStart.status !== 'ABSENT').value;
    default:
      return undefined;
  }
}

function getField(doc: ExtractedDocument, path: string): ExtractedField<unknown> | undefined {
  const m = /^instructions\[(\d+)\]\.(\w+)$/.exec(path);
  if (m) return (doc.instructions[Number(m[1])] as Record<string, ExtractedField<unknown>> | undefined)?.[m[2]!];
  return (doc as unknown as Record<string, ExtractedField<unknown>>)[path];
}

function setField(doc: ExtractedDocument, path: string, f: ExtractedField<unknown>) {
  const m = /^instructions\[(\d+)\]\.(\w+)$/.exec(path);
  if (m) {
    // Only called after getField found the field, so the instruction exists.
    (doc.instructions[Number(m[1])] as unknown as Record<string, ExtractedField<unknown>>)[m[2]!] = f;
    return;
  }
  (doc as unknown as Record<string, ExtractedField<unknown>>)[path] = f;
}

/**
 * G-Q1..G-Q3 and merge (BACKEND 5.5). A proposal survives only if its quote is in the OCR text, its lines exist on
 * the stated page, and deterministic re-parsing of the quote reproduces its value. Survivors can confirm a rule
 * value, fill an absent field, or choose among the rule extractor's own candidates; a disagreement becomes AMBIGUOUS.
 */
export function groundAndMerge(ocr: OcrDocument, rules: ExtractedDocument, proposal: LlmProposal | null): { document: ExtractedDocument; dropped: DroppedField[] } {
  const doc: ExtractedDocument = structuredClone(rules);
  const dropped: DroppedField[] = [];
  if (!proposal) return { document: doc, dropped };
  const pageText = new Map(ocr.pages.map((p) => [p.page, normalizeText(p.lines.map((l) => l.text).join(' '))]));
  const lineText = new Map(ocr.pages.flatMap((p) => p.lines.map((l) => [`${p.page}:${l.lineId}`, l.text] as const)));

  for (const pf of proposal.fields) {
    const q = normalizeText(pf.quote);
    const linesOk = pf.lineIds.every((id) => lineText.has(`${pf.page}:${id}`)); // G-Q3
    const haystack = pf.lineIds.length && linesOk ? normalizeText(pf.lineIds.map((id) => lineText.get(`${pf.page}:${id}`)).join(' ')) : (pageText.get(pf.page) ?? '');
    if (!q || !linesOk || !haystack.includes(q)) {
      dropped.push({ field: pf.field, reason: 'QUOTE_NOT_IN_OCR' }); // G-Q1
      continue;
    }
    const re = reparse(pf.field, pf.quote);
    const expected = pf.field === 'orderNumber' && typeof pf.value === 'string' ? normalizeOrderNumber(pf.value) : pf.value;
    if (re === undefined || re === null || !eq(re, expected)) {
      dropped.push({ field: pf.field, reason: 'VALUE_NOT_REPRODUCIBLE_FROM_QUOTE' }); // G-Q2
      continue;
    }
    const current = getField(doc, pf.field);
    if (!current) {
      dropped.push({ field: pf.field, reason: 'SCHEMA_INVALID' });
      continue;
    }
    const confirmed: ExtractedField<unknown> = {
      status: 'FOUND',
      value: pf.value,
      candidates: [],
      quote: pf.quote,
      page: pf.page,
      lineIds: pf.lineIds,
      parsedBy: 'LLM_CONFIRMED_BY_RULES',
      ocrConfidence: minConfidence(ocr, pf.page, pf.lineIds),
    };
    if (current.status === 'ABSENT') setField(doc, pf.field, confirmed);
    else if (current.status === 'FOUND') {
      if (!eq(current.value, pf.value)) setField(doc, pf.field, { ...current, status: 'AMBIGUOUS', value: null, candidates: [current.value, pf.value] });
    } else if (current.candidates.some((c) => eq(c, pf.value))) setField(doc, pf.field, confirmed);
  }
  return { document: doc, dropped };
}

function minConfidence(ocr: OcrDocument, page: number, ids: string[]): number | null {
  const ls = ocr.pages.find((p) => p.page === page)?.lines.filter((l) => ids.includes(l.lineId)) ?? [];
  const c = ls.map((l) => l.confidence);
  return c.length && c.every((x) => x !== null) ? Math.min(...(c as number[])) : null;
}

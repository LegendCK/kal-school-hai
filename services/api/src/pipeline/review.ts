/**
 * Assisted review (M4, owner decision 19 Dec 2026; M3_REVIEW_FOLLOWUPS section 2).
 *
 * A person may transcribe a critical field the document shows but OCR could not read (a handwritten date or reference
 * number). The entry:
 *   - is stored as USER_ENTERED beside the untouched OCR value and its evidence, with who entered it and when; a later
 *     entry for the same field supersedes the earlier one, and both stay in the history;
 *   - is NOT used when it contradicts a readable OCR value (or is not one of the ambiguous candidates): H-1;
 *   - is otherwise used only to select which saved official order to compare against. The engine then compares every
 *     field the document itself shows with that source-verified order, unchanged;
 *   - never yields a definite result on its own: a definite outcome needs the document's own readable instruction to
 *     agree with the order (H-2); a difference found only through a typed anchor is left for a person, not called a
 *     conflict.
 * The OCR-only `result` is never changed; the assisted outcome is `review.assistedResult`.
 */
import { normalizeOrderNumber, type Correction, type CorrectionRequest, type ExtractedDocument, type ExtractedField, type Review, type VerificationRecord, type VerificationResult } from '@ksh/shared';
import type { StoredDocument, PipelineDeps } from './worker.js';
import { runEngine } from './worker.js';

type Field = Correction['field'];

const sameValue = (field: Field, a: string, b: string) => (field === 'orderNumber' ? normalizeOrderNumber(a) === normalizeOrderNumber(b) : a === b);

function snapshot(f: ExtractedField<string>): Correction['ocr'] {
  return { status: f.status, value: f.value, candidates: f.candidates.map(String), quote: f.quote, page: f.page, lineIds: [...f.lineIds] };
}

/** H-1: how a typed value relates to what the document shows. */
export function correctionOutcome(field: Field, value: string, ocr: Correction['ocr']): Correction['outcome'] {
  if (ocr.status === 'FOUND') return ocr.value !== null && sameValue(field, ocr.value, value) ? 'SAME_AS_DOCUMENT' : 'CONFLICTS_WITH_DOCUMENT';
  if (ocr.status === 'AMBIGUOUS') return ocr.candidates.some((c) => sameValue(field, c, value)) ? 'USED' : 'CONFLICTS_WITH_DOCUMENT';
  return 'USED';
}

/** The latest correction of each field. */
export const activeCorrections = (r: Review | undefined): Correction[] => (r?.corrections ?? []).filter((c) => c.supersededBy === null);

export function addCorrection(record: VerificationRecord, req: CorrectionRequest, now: Date): Review {
  const fields = record.extraction!.fields;
  const prev = record.review ?? { corrections: [], assistedResult: null, updatedAt: now.toISOString() };
  const correctionId = `cor_${prev.corrections.length + 1}`;
  const ocr = snapshot(fields[req.field] as ExtractedField<string>);
  const corrections = prev.corrections.map((c) => (c.field === req.field && c.supersededBy === null ? { ...c, supersededBy: correctionId } : c));
  corrections.push({
    correctionId,
    field: req.field,
    value: req.value,
    origin: 'USER_ENTERED',
    enteredBy: req.enteredBy,
    note: req.note,
    enteredAt: now.toISOString(),
    ocr,
    outcome: correctionOutcome(req.field, req.value, ocr),
    supersededBy: null,
  });
  return { corrections, assistedResult: null, updatedAt: now.toISOString() };
}

/** The extraction with the used entries filled in, marked HUMAN_ENTERED and without document evidence. */
export function assistedExtraction(fields: ExtractedDocument, used: Correction[]): ExtractedDocument {
  const x = structuredClone(fields);
  for (const c of used) {
    const f: ExtractedField<string> = { status: 'FOUND', value: c.value, candidates: [], quote: null, page: null, lineIds: [], parsedBy: 'HUMAN_ENTERED', ocrConfidence: null };
    (x as unknown as Record<string, ExtractedField<string>>)[c.field] = f;
  }
  return x;
}

const DEFINITE = new Set(['MATCH', 'SUPERSEDED', 'CONFLICT']);

/**
 * The assisted result for the active corrections, or null when no entry is used (all equal the document).
 * Pure apart from reading the saved orders.
 */
export async function assistedResult(record: VerificationRecord, review: Review, deps: Pick<PipelineDeps, 'orders' | 'ops' | 'config'>, now: Date): Promise<VerificationResult | null> {
  const active = activeCorrections(review);
  const conflicting = active.filter((c) => c.outcome === 'CONFLICTS_WITH_DOCUMENT');
  const used = active.filter((c) => c.outcome === 'USED');
  const base = record.result!;

  if (conflicting.length) {
    // H-1: an entry that contradicts what the document shows is not used, and a person has to look.
    return {
      ...structuredClone(base),
      verdict: 'REVIEW_REQUIRED',
      reasonCodes: ['REVIEW_USER_ENTRY_CONFLICT'],
      matchedOrderId: null,
      successorOrderId: null,
      diffs: [],
      generatedAt: now.toISOString(),
      trace: [
        ...base.trace,
        { ruleId: 'H-1', outcome: 'FAIL', detail: `Entered value contradicts the document for: ${conflicting.map((c) => c.field).join(', ')}`, inputs: { correctionIds: conflicting.map((c) => c.correctionId) } },
      ],
    };
  }
  if (!used.length) return null;

  const doc = record.document as unknown as StoredDocument;
  const result = await runEngine(
    deps,
    assistedExtraction(record.extraction!.fields, used),
    { provider: doc.ocrProvider ?? 'tesseract', meanConfidence: doc.ocrMeanConfidence, textChars: doc.textChars ?? 0, alnumRatio: doc.alnumRatio ?? 0, pages: doc.pages ?? 1 },
    { query: record.query, now },
    record.extraction!.dropped,
  );
  result.warnings = [...new Set([...result.warnings, 'W_USER_ENTERED_VALUE_USED' as const])].sort();
  result.trace.push({ ruleId: 'H-0', outcome: 'INFO', detail: `Entered by a person and used as a lookup anchor: ${used.map((c) => c.field).join(', ')}`, inputs: { correctionIds: used.map((c) => c.correctionId) } });

  if (DEFINITE.has(result.verdict)) {
    // H-2: the document's own readable instruction must have been paired with the order (C-2), and nothing it shows
    // may differ. A difference seen only through a typed anchor may mean the typed value picked the wrong order.
    const paired = result.trace.some((t) => t.ruleId === 'C-2' && t.outcome === 'PASS');
    if (result.verdict === 'CONFLICT' || !paired) {
      result.trace.push({ ruleId: 'H-2', outcome: 'FAIL', detail: result.verdict === 'CONFLICT' ? 'With the entered value the document differs from the saved order; not concluded' : 'No instruction read from the document was compared' });
      return { ...result, verdict: 'REVIEW_REQUIRED', reasonCodes: ['REVIEW_USER_ENTRY_UNCONFIRMED'], successorOrderId: null };
    }
    result.trace.push({ ruleId: 'H-2', outcome: 'PASS', detail: 'Every field read from the document agrees with the source-verified saved order' });
  }
  return result;
}

/** Field-by-field provenance for the review screen (M5): OCR, typed and source-verified values side by side. */
export async function provenanceView(record: VerificationRecord, deps: Pick<PipelineDeps, 'orders'>) {
  const fields = record.extraction?.fields;
  const matched = record.review?.assistedResult?.matchedOrderId ?? record.result?.matchedOrderId ?? null;
  const order = matched ? (await deps.orders.get(matched))?.order ?? null : null;
  const active = activeCorrections(record.review);
  return (['issueDate', 'orderNumber'] as const).map((field) => {
    const c = active.find((x) => x.field === field) ?? null;
    const officialValue = order ? (field === 'issueDate' ? order.issueDate : order.orderNumberStatus === 'FULL' ? order.orderNumber : order.orderNumberPartial ?? null) : null;
    return {
      field,
      ocr: fields ? { origin: 'OCR_EXTRACTED' as const, ...snapshot(fields[field] as ExtractedField<string>) } : null,
      userEntered: c ? { origin: 'USER_ENTERED' as const, correctionId: c.correctionId, value: c.value, enteredBy: c.enteredBy, enteredAt: c.enteredAt, outcome: c.outcome } : null,
      official: order && officialValue !== null ? { origin: 'SOURCE_VERIFIED' as const, orderId: order.orderId, value: officialValue, partial: field === 'orderNumber' && order.orderNumberStatus === 'PARTIAL' } : null,
    };
  });
}

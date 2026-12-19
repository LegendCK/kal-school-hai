import {
  ExtractedDocument as ExtractedDocumentSchema,
  OfficialOrder as OfficialOrderSchema,
  Query as QuerySchema,
  addDays,
  isKnownAuthority,
  isVerdictEligible,
  normalizeOrderNumber,
  type Clause,
  type DiffField,
  type DroppedField,
  type EvidenceItem,
  type ExceptionNote,
  type ExtractedDocument,
  type ClauseException,
  type ExtractedException,
  type ExtractedField,
  type ExtractedInstruction,
  type FieldDiff,
  type IndexMeta,
  type OcrProviderId,
  type OfficialOrder,
  type Query,
  type ReasonCode,
  type RuleTrace,
  type TimeConstraint,
  type VerificationResult,
  type Verdict,
  type WarningCode,
} from '@ksh/shared';
import { clauseApplicability, evaluateOrder, governingClauseRefs, governingWarnings, sortOrders, type ClauseRef, type Shadow } from './governing.js';

// 1.1.0 (19 Dec 2026, M3): real-order wording, issuer identification and district provenance rules in the extractor.
// 1.2.0 (19 Dec 2026, M3): district (jurisdiction) not taken from the distribution list or addressed offices.
// 1.3.0 (19 Dec 2026, M3): exceptions read from the upload (C12) and rule E-1 (unresolved exception => review).
// 1.4.0 (19 Dec 2026, M3 closeout): "संचालित" alone is not a timing instruction; a division's city is not a district.
// 1.5.0 (19 Dec 2026, M4): rule E-2, exceptions recorded on the matched official clauses.
export const ENGINE_VERSION = 'engine-1.5.0';

export interface EngineConfig {
  /** G-2 thresholds by provider (provisional: tesseract 65, textract 85; calibrated in M3). */
  ocrMeanMin: Partial<Record<OcrProviderId, number>>;
  /** G-3 thresholds by provider (provisional: tesseract 60, textract 80). */
  ocrFieldMin: Partial<Record<OcrProviderId, number>>;
  minTextChars: number;
  minAlnumRatio: number;
  staleAfterHours: number;
  stage: 'dev' | 'prod' | 'test';
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  ocrMeanMin: { tesseract: 65, textract: 85 },
  ocrFieldMin: { tesseract: 60, textract: 80, 'bedrock-vision': 80 },
  minTextChars: 80,
  minAlnumRatio: 0.5,
  staleAfterHours: 24,
  stage: 'dev',
};

export interface VerifyInput {
  extraction: unknown;
  /** Fields dropped by grounding (G-8). */
  dropped?: DroppedField[];
  ocr: {
    provider: OcrProviderId;
    meanConfidence: number | null;
    textChars: number;
    alnumRatio?: number;
    pages: number;
    /** bedrock-vision only: whether the second independent transcription agreed (G-7). */
    secondPassAgrees?: boolean | null;
  };
  query: Query;
  index: { orders: OfficialOrder[]; meta: IndexMeta };
  /** Injected IST calendar date. */
  today: string;
  /** Injected instant (ISO) for index staleness and generatedAt; defaults to the start of `today`. */
  now?: string;
  aiExpected?: boolean;
  aiUsed?: boolean;
  config?: Partial<EngineConfig>;
}

const INSTRUCTION_FIELDS = ['instructionType', 'classRange', 'schoolCategories', 'effectiveFrom', 'effectiveTo', 'schoolStart', 'schoolEnd'] as const;
type InstructionField = (typeof INSTRUCTION_FIELDS)[number];
/** G-3 material fields of an instruction (schoolCategories is compared but not OCR-gated). */
const MATERIAL_INSTRUCTION_FIELDS: InstructionField[] = ['instructionType', 'classRange', 'schoolStart', 'schoolEnd', 'effectiveFrom', 'effectiveTo'];
const MATERIAL_TOP = ['issueDate', 'issuerAuthority', 'orderNumber'] as const;

class Run {
  trace: RuleTrace[] = [];
  evidence: EvidenceItem[] = [];
  warnings = new Set<WarningCode>(['W_SCHOOL_NOTICE_NOT_COVERED']);
  private n = 0;

  rule(ruleId: string, outcome: RuleTrace['outcome'], detail: string, inputs?: Record<string, unknown>) {
    this.trace.push(inputs ? { ruleId, outcome, detail, inputs } : { ruleId, outcome, detail });
  }

  ev(kind: EvidenceItem['kind'], ref: Record<string, unknown>, quote: string | null, labelKey: string): string {
    const evidenceId = `ev-${String(++this.n).padStart(2, '0')}`;
    this.evidence.push({ evidenceId, kind, ref, quote, labelKey });
    return evidenceId;
  }

  uploadEv(field: string, f: ExtractedField<unknown>, instructionIndex?: number): string {
    for (const lineId of f.lineIds) this.ev('OCR_LINE', { page: f.page, lineId }, null, 'evidence.ocrLine');
    return this.ev('UPLOAD_FIELD', instructionIndex === undefined ? { field } : { field, instructionIndex }, f.quote, `evidence.upload.${field}`);
  }

  officialEv(o: OfficialOrder, clauseId: string | null, field: string): string {
    const c = clauseId ? o.clauses.find((x) => x.clauseId === clauseId) : undefined;
    return this.ev('OFFICIAL_ORDER_FIELD', { orderId: o.orderId, clauseId, field }, c?.sourceQuote?.text ?? null, `evidence.official.${field}`);
  }

  sources(o: OfficialOrder) {
    for (const s of o.sources) {
      this.ev(
        'OFFICIAL_SOURCE',
        { orderId: o.orderId, sourceId: s.sourceId, url: s.fileUrl ?? s.pageUrl, pageUrl: s.pageUrl, retrievedAt: s.retrievedAt, sha256: s.sha256 },
        null,
        'evidence.officialSource',
      );
    }
  }
}

interface Outcome {
  verdict: Verdict;
  reasonCodes: ReasonCode[];
  matchedOrderId?: string | null;
  successorOrderId?: string | null;
  lookalikeOrderIds?: string[];
  leadOrderIds?: string[];
  notStatedInUpload?: string[];
  diffs?: FieldDiff[];
  anchor?: OfficialOrder | null;
  matchedClauses?: Clause[];
}

const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const fmtTime = (t: TimeConstraint | null) => (t ? `${t.op} ${t.time}` : 'not stated');

/** The deterministic verifier (BACKEND 6). Pure: no clock, no randomness, no I/O. Never throws for data problems. */
export function verify(input: VerifyInput): VerificationResult {
  const cfg: EngineConfig = { ...DEFAULT_ENGINE_CONFIG, ...input.config };
  const q = QuerySchema.parse(input.query);
  const run = new Run();

  // Index orders are validated again here; an invalid record is ignored rather than trusted.
  const orders: OfficialOrder[] = [];
  for (const raw of input.index.orders) {
    const p = OfficialOrderSchema.safeParse(raw);
    if (p.success) {
      if (p.data.status === 'ACTIVE') orders.push(p.data);
    } else run.rule('INDEX', 'INFO', 'An index record failed validation and was ignored', { orderId: (raw as { orderId?: string }).orderId ?? null });
  }
  const eligible = sortOrders(orders.filter((o) => isVerdictEligible(o, { stage: cfg.stage })));
  const governing = governingClauseRefs({ orders: eligible }, q, { stage: cfg.stage });

  const outcome = decide(input, cfg, q, run, orders, eligible);
  return assemble(input, cfg, q, run, outcome, governing);
}

function decide(input: VerifyInput, cfg: EngineConfig, q: Query, run: Run, orders: OfficialOrder[], eligible: OfficialOrder[]): Outcome {
  const review = (ruleId: string, code: ReasonCode, detail: string, extra: Partial<Outcome> = {}): Outcome => {
    run.rule(ruleId, 'FAIL', detail);
    run.ev('RULE', { ruleId }, null, `rule.${ruleId}`);
    return { verdict: 'REVIEW_REQUIRED', reasonCodes: [code], ...extra };
  };
  const { ocr } = input;

  // ---- Gates ----
  if (ocr.textChars < cfg.minTextChars || (ocr.alnumRatio ?? 1) < cfg.minAlnumRatio) {
    return review('G-1', 'REVIEW_UNREADABLE_DOCUMENT', `Too little readable text (${ocr.textChars} characters)`);
  }
  run.rule('G-1', 'PASS', 'Enough readable text');

  const meanMin = cfg.ocrMeanMin[ocr.provider];
  if (meanMin !== undefined && ocr.meanConfidence !== null && ocr.meanConfidence < meanMin) {
    return review('G-2', 'REVIEW_OCR_LOW_CONFIDENCE', `Mean OCR confidence ${ocr.meanConfidence} is below ${meanMin}`);
  }
  run.rule('G-2', meanMin === undefined || ocr.meanConfidence === null ? 'SKIP' : 'PASS', 'Mean OCR confidence check');

  const parsed = ExtractedDocumentSchema.safeParse(input.extraction);
  if (!parsed.success) return review('G-4', 'REVIEW_EXTRACTION_INVALID', 'The extraction did not pass schema validation');
  const x: ExtractedDocument = parsed.data;

  const fieldMin = cfg.ocrFieldMin[ocr.provider];
  if (fieldMin !== undefined) {
    const low: string[] = [];
    for (const k of MATERIAL_TOP) {
      const f = x[k];
      if (f.status !== 'ABSENT' && f.ocrConfidence !== null && f.ocrConfidence < fieldMin) low.push(k);
    }
    x.instructions.forEach((ins, i) => {
      for (const k of MATERIAL_INSTRUCTION_FIELDS) {
        const f = ins[k];
        if (f.status !== 'ABSENT' && f.ocrConfidence !== null && f.ocrConfidence < fieldMin) low.push(`instructions[${i}].${k}`);
      }
    });
    if (low.length) return review('G-3', 'REVIEW_OCR_LOW_CONFIDENCE', `Low OCR confidence on: ${low.join(', ')}`);
    run.rule('G-3', 'PASS', 'Field confidence check');
  } else run.rule('G-3', 'SKIP', 'Provider gives no field confidence');
  run.rule('G-4', 'PASS', 'Extraction is valid');

  if (x.issuerAuthority.status !== 'FOUND' || !isKnownAuthority(x.issuerAuthority.value)) {
    if (x.issuerAuthority.status === 'AMBIGUOUS') return review('G-5d', 'REVIEW_AMBIGUOUS_FIELD', 'More than one possible issuing authority');
    return review('G-5a', 'REVIEW_MISSING_AUTHORITY', 'No known issuing authority was read');
  }
  run.rule('G-5a', 'PASS', `Issuing authority read: ${x.issuerAuthority.value}`);
  if (x.issueDate.status === 'ABSENT') return review('G-5b', 'REVIEW_MISSING_ISSUE_DATE', 'No issue date was read');
  run.rule('G-5b', 'PASS', 'Issue date present');
  // An instruction whose type or class range is AMBIGUOUS is left to G-5d so the reason names the ambiguity.
  if (!x.instructions.some((i) => i.instructionType.status !== 'ABSENT' && i.classRange.status !== 'ABSENT')) {
    return review('G-5c', 'REVIEW_MISSING_INSTRUCTION', 'No instruction with both an instruction type and a class range');
  }
  run.rule('G-5c', 'PASS', 'At least one instruction present');
  const ambiguous: string[] = [];
  for (const k of MATERIAL_TOP) if (x[k].status === 'AMBIGUOUS') ambiguous.push(k);
  x.instructions.forEach((ins, i) => {
    for (const k of INSTRUCTION_FIELDS) if (ins[k].status === 'AMBIGUOUS') ambiguous.push(`instructions[${i}].${k}`);
  });
  if (ambiguous.length) return review('G-5d', 'REVIEW_AMBIGUOUS_FIELD', `Ambiguous fields: ${ambiguous.join(', ')}`);
  run.rule('G-5d', 'PASS', 'No ambiguous material field');

  if (x.signals.multipleOrderBlocksSuspected || x.signals.distinctIssueDatesFound > 1) {
    return review('G-6', 'REVIEW_MULTIPLE_ORDERS_DETECTED', 'The document may contain more than one order');
  }
  run.rule('G-6', 'PASS', 'One order block');

  if (ocr.provider === 'bedrock-vision' && ocr.secondPassAgrees !== true) {
    return review('G-7', 'REVIEW_UNSCORED_OCR_DISAGREEMENT', 'The second transcription pass is missing or disagrees');
  }
  run.rule('G-7', ocr.provider === 'bedrock-vision' ? 'PASS' : 'SKIP', 'Unscored OCR cross-check');

  const ungrounded = (input.dropped ?? []).filter((d) => {
    const m = /^instructions\[(\d+)\]\.(\w+)$/.exec(d.field);
    if (m) {
      const ins = x.instructions[Number(m[1])];
      const k = m[2] as InstructionField;
      return MATERIAL_INSTRUCTION_FIELDS.includes(k) && (!ins || ins[k].status === 'ABSENT');
    }
    return (MATERIAL_TOP as readonly string[]).includes(d.field) && x[d.field as (typeof MATERIAL_TOP)[number]].status === 'ABSENT';
  });
  if (ungrounded.length) return review('G-8', 'REVIEW_UNGROUNDED_VALUE', `Dropped by grounding and not replaced: ${ungrounded.map((d) => d.field).join(', ')}`);
  run.rule('G-8', 'PASS', 'No unreplaced ungrounded value');

  const issueDate = x.issueDate.value!;
  if (issueDate > addDays(input.today, 1)) return review('G-9', 'REVIEW_AMBIGUOUS_FIELD', 'The issue date is in the future');
  run.rule('G-9', 'PASS', 'Issue date not in the future');

  // ---- Scope ----
  const dm = x.districtMentioned;
  if (dm.status === 'FOUND' && dm.value !== q.districtCode) {
    run.rule('S-1', 'FAIL', 'The document names a different district');
    run.ev('RULE', { ruleId: 'S-1' }, null, 'rule.S-1');
    return { verdict: 'NOT_APPLICABLE', reasonCodes: ['NOT_APPLICABLE_DISTRICT'] };
  }
  if (dm.status === 'AMBIGUOUS') return review('S-2', 'REVIEW_AMBIGUOUS_FIELD', 'The district could not be read unambiguously');
  run.rule(dm.status === 'ABSENT' ? 'S-3' : 'S-1', dm.status === 'ABSENT' ? 'INFO' : 'PASS', dm.status === 'ABSENT' ? 'District not stated' : 'District matches');

  const authority = x.issuerAuthority.value!;
  const leads = orders
    .filter((o) => !eligible.includes(o) && o.issueDate === issueDate && o.issuer.authorityId === authority)
    .map((o) => o.orderId);

  // ---- Anchors ----
  if (eligible.length === 0) {
    run.rule('A-0', 'FAIL', 'No verdict-eligible order is saved');
    return { verdict: 'UNVERIFIED', reasonCodes: ['UNVERIFIED_INDEX_EMPTY'], leadOrderIds: leads };
  }
  run.rule('A-0', 'PASS', `${eligible.length} verdict-eligible orders saved`);

  let a1: OfficialOrder | null = null;
  if (x.orderNumber.status === 'FOUND') {
    const n = normalizeOrderNumber(x.orderNumber.value!);
    a1 = eligible.find((o) => o.orderNumberStatus === 'FULL' && o.orderNumber && normalizeOrderNumber(o.orderNumber) === n) ?? null;
  }
  run.rule('A-1', a1 ? 'PASS' : 'SKIP', a1 ? `Reference number equals saved order ${a1.orderId}` : 'No full reference number match');
  const a2 = eligible.filter((o) => o.issueDate === issueDate && o.issuer.authorityId === authority);
  run.rule('A-2', a2.length ? 'PASS' : 'SKIP', `${a2.length} saved orders with the same issue date and authority`, { orderIds: a2.map((o) => o.orderId) });

  let anchor: OfficialOrder | null = null;
  if (a1) {
    if (a2.length && !a2.includes(a1)) return review('A-3', 'REVIEW_AMBIGUOUS_ANCHOR', 'Reference number and date/authority point to different saved orders');
    anchor = a1;
  } else if (a2.length === 1) anchor = a2[0]!;
  else if (a2.length > 1) {
    const equal = a2.filter((o) => {
      const c = compareInstructions(o, x, null);
      return c.diffs.length === 0 && c.ambiguous.length === 0;
    });
    if (equal.length !== 1) return review('A-3', 'REVIEW_AMBIGUOUS_ANCHOR', 'More than one saved order could be the anchor');
    anchor = equal[0]!;
  }

  if (!anchor) {
    run.rule('A-4', 'FAIL', 'No saved order anchors this document');
    return unverifiedNoAnchor(x, run, eligible, leads);
  }
  run.rule(a1 ? 'A-1' : 'A-2', 'INFO', `Anchored on ${anchor.orderId}`);

  // ---- Comparison ----
  const cmp = compareAll(anchor, x, run);
  for (const w of cmp.warnings) run.warnings.add(w);
  if (cmp.ambiguous.length) {
    return review('T-2', 'REVIEW_AMBIGUOUS_FIELD', `Same time but different wording on: ${cmp.ambiguous.join(', ')}`, {
      matchedOrderId: anchor.orderId,
      anchor,
      notStatedInUpload: cmp.notStated,
    });
  }
  if (cmp.diffs.length) {
    run.rule('C-5', 'FAIL', `${cmp.diffs.length} field(s) differ from the saved order`, { fields: cmp.diffs.map((d) => d.field) });
    run.ev('RULE', { ruleId: 'C-5' }, null, 'rule.C-5');
    run.sources(anchor);
    return { verdict: 'CONFLICT', reasonCodes: ['CONFLICT_FIELD_DIFFERS'], matchedOrderId: anchor.orderId, diffs: cmp.diffs, notStatedInUpload: cmp.notStated, anchor };
  }
  run.rule('C-5', 'PASS', 'All compared fields equal');

  // ---- Resolution ----
  run.sources(anchor);
  const base = { matchedOrderId: anchor.orderId, notStatedInUpload: cmp.notStated, anchor };
  const out = evaluateOrder(anchor, q, eligible);
  switch (out.kind) {
    case 'NOT_APPLICABLE_CLASS':
      run.rule('R-1', 'FAIL', `The saved order does not cover class ${q.classLevel}`);
      run.ev('RULE', { ruleId: 'R-1' }, null, 'rule.R-1');
      return { verdict: 'NOT_APPLICABLE', reasonCodes: ['NOT_APPLICABLE_CLASS'], ...base };
    case 'SCHOOL_TYPE_NEEDED':
      return review('G-10', 'REVIEW_SCHOOL_TYPE_NEEDED', 'The saved order covers only some school types; the school type is needed', base);
    case 'NOT_APPLICABLE_SCHOOL_CATEGORY':
      run.rule('R-1', 'FAIL', `The saved order does not cover ${q.schoolCategory} schools for this class`);
      run.ev('RULE', { ruleId: 'R-1' }, null, 'rule.R-1');
      return { verdict: 'NOT_APPLICABLE', reasonCodes: ['NOT_APPLICABLE_SCHOOL_CATEGORY'], ...base };
    case 'GOVERNING': {
      // E-1: an exception the upload states may cover the parent's school, class or date. It never turns the match
      // into another definite verdict; if the order's own words do not settle it, a person has to look.
      const read = x.exceptions ?? [];
      const open = read.filter((e) => !exceptionExcludes(e, q, cfg.ocrFieldMin[ocr.provider]));
      if (open.length) {
        for (const e of open) {
          for (const lineId of e.lineIds) run.ev('OCR_LINE', { page: e.page, lineId }, null, 'evidence.ocrLine');
          run.ev('UPLOAD_FIELD', { field: 'exceptions', exceptionId: e.exceptionId, kind: e.kind }, e.text, 'evidence.upload.exceptions');
        }
        return review('E-1', 'REVIEW_EXCEPTION_UNRESOLVED', `The upload states ${open.length} exception(s) that may cover this selection: ${open.map((e) => e.exceptionId).join(', ')}`, base);
      }
      run.rule('E-1', read.length ? 'PASS' : 'SKIP', read.length ? `${read.length} exception(s) in the upload do not cover this selection` : 'No exception read from the upload');
      // E-2: exceptions recorded by curators on the matched clauses. Curated, so their mapped categories may settle
      // them; a named school or an unknown school type cannot be settled and needs a person.
      const curated = out.clauses.flatMap((c) => (c.exceptions ?? []).map((e) => ({ c, e })));
      const openCurated = curated.filter(({ e }) => !curatedExceptionExcludes(e, q));
      if (openCurated.length) {
        for (const { c, e } of openCurated) {
          run.ev('OFFICIAL_ORDER_FIELD', { orderId: anchor.orderId, clauseId: c.clauseId, field: 'exceptions', exceptionId: e.exceptionId }, e.text, 'evidence.official.exceptions');
        }
        return review('E-2', 'REVIEW_EXCEPTION_UNRESOLVED', `The saved order records ${openCurated.length} exception(s) that may cover this selection: ${openCurated.map(({ e }) => e.exceptionId).join(', ')}`, base);
      }
      run.rule('E-2', curated.length ? 'PASS' : 'SKIP', curated.length ? `${curated.length} recorded exception(s) exclude this school type` : 'No exception recorded on the matched clauses');
      run.rule('R-2', 'PASS', `In force on ${q.targetDate}`);
      run.rule('R-3', 'PASS', 'Not replaced by any recorded relation');
      run.rule('R-5', 'PASS', 'Matches a saved order in force for the selection');
      run.ev('RULE', { ruleId: 'R-5' }, null, 'rule.R-5');
      return { verdict: 'MATCH', reasonCodes: ['MATCH_EXACT'], matchedClauses: out.clauses, ...base };
    }
    case 'SUPERSEDED':
      return superseded(run, out.shadow, out.governing, out.clauses, base);
    case 'NOT_IN_FORCE':
      run.rule('R-2', 'FAIL', `Not in force on ${q.targetDate}`);
      run.rule('R-5', 'INFO', 'No recorded successor; nothing is concluded about the date');
      run.ev('RULE', { ruleId: 'R-5' }, null, 'rule.R-5');
      return { verdict: 'UNVERIFIED', reasonCodes: ['UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE'], ...base };
  }
}

/**
 * E-1: true only when the exception's own words, read with enough confidence, leave the parent's selection out: its
 * dates exclude the target date, its classes exclude the class, or (closed wording, a category exception) its
 * categories exclude the school type. A named school can never be excluded by category: the parent's school is unknown.
 */
function exceptionExcludes(e: ExtractedException, q: Query, fieldMin: number | undefined): boolean {
  const usable = <T>(f: ExtractedField<T>): f is ExtractedField<T> & { value: T } =>
    f.status === 'FOUND' && f.value !== null && (fieldMin === undefined || f.ocrConfidence === null || f.ocrConfidence >= fieldMin);
  const { effectiveFrom: from, effectiveTo: to } = e.conditions;
  if (usable(from) && q.targetDate < from.value) return true;
  if (usable(to) && q.targetDate > to.value) return true;
  const cr = e.scope.classRange;
  if (usable(cr) && (q.classLevel < cr.value.lo || q.classLevel > cr.value.hi)) return true;
  const cats = e.scope.schoolCategories;
  if (e.kind !== 'NAMED_SCHOOL_PERMISSION' && !e.openEndedScope && usable(cats) && q.schoolCategory !== 'NOT_SURE') {
    const list = cats.value as string[];
    if (!list.includes('ALL') && !list.includes(q.schoolCategory)) return true;
  }
  return false;
}

/** E-2: a curated exception is settled only when its mapped categories are known and exclude the selected school type. */
function curatedExceptionExcludes(e: ClauseException, q: Query): boolean {
  const cats = e.mappedCategories as string[];
  return cats.length > 0 && !cats.includes('ALL') && q.schoolCategory !== 'NOT_SURE' && !cats.includes(q.schoolCategory);
}

function superseded(run: Run, shadow: Shadow, governing: Shadow, clauses: Clause[], base: Partial<Outcome>): Outcome {
  const r = shadow.relation;
  run.rule(r.type === 'EXTENDS' ? 'R-4' : 'R-3', 'PASS', `Replaced on this date through relation ${r.relationId} (${r.type}) recorded on ${shadow.by.orderId}`);
  run.ev('RELATION', { relationId: r.relationId, from: shadow.by.orderId, to: r.targetOrderId, basis: r.basis }, r.evidenceQuote?.text ?? null, 'evidence.relation');
  run.sources(governing.by);
  const curator = r.basis === 'CURATOR_INFERENCE';
  if (curator) run.warnings.add('W_SUPERSESSION_IS_CURATOR_READING');
  run.rule('R-5', 'PASS', 'A related newer saved order governs the selection');
  run.ev('RULE', { ruleId: 'R-5' }, null, 'rule.R-5');
  return {
    verdict: 'SUPERSEDED',
    reasonCodes: [curator ? 'SUPERSEDED_BY_CURATOR_POLICY' : 'SUPERSEDED_BY_EXPLICIT_RELATION'],
    successorOrderId: governing.by.orderId,
    matchedClauses: clauses,
    ...base,
  };
}

function unverifiedNoAnchor(x: ExtractedDocument, run: Run, eligible: OfficialOrder[], leads: string[]): Outcome {
  const issueDate = x.issueDate.value!;
  const authority = x.issuerAuthority.value!;
  const lookalikes = eligible.filter((o) => {
    if (o.issuer.authorityId !== authority || o.issueDate === issueDate) return false;
    return x.instructions.some(
      (u) =>
        u.instructionType.status === 'FOUND' &&
        u.classRange.status === 'FOUND' &&
        u.schoolStart.status === 'FOUND' &&
        o.clauses.some((c) => c.instructionType === u.instructionType.value && eq(c.classRange, u.classRange.value) && eq(c.schoolStart, u.schoolStart.value)),
    );
  });
  run.rule('U-1', lookalikes.length ? 'PASS' : 'SKIP', lookalikes.length ? 'Looks like a saved order with a different date' : 'No look-alike saved order');
  run.rule('U-4', leads.length ? 'INFO' : 'SKIP', `${leads.length} reported, not verdict-eligible leads`);
  if (lookalikes.length) {
    run.ev('RULE', { ruleId: 'U-1' }, null, 'rule.U-1');
    return { verdict: 'UNVERIFIED', reasonCodes: ['UNVERIFIED_LOOKALIKE_OF_INDEXED_ORDER'], lookalikeOrderIds: lookalikes.map((o) => o.orderId), leadOrderIds: leads };
  }
  run.rule('U-2', 'INFO', 'Not found among the saved orders; this does not show anything about the document');
  run.ev('RULE', { ruleId: 'U-2' }, null, 'rule.U-2');
  return { verdict: 'UNVERIFIED', reasonCodes: ['UNVERIFIED_NO_MATCHING_ORDER'], leadOrderIds: leads };
}

// ---------- comparison (C-1..C-6, T-1..T-3) ----------

interface Comparison {
  diffs: FieldDiff[];
  ambiguous: string[];
  notStated: string[];
  warnings: WarningCode[];
}

function compareAll(o: OfficialOrder, x: ExtractedDocument, run: Run): Comparison {
  const diffs: FieldDiff[] = [];
  const notStated: string[] = [];
  const diff = (field: DiffField, uf: ExtractedField<unknown>, officialValue: unknown, clauseId: string | null = null, i?: number) =>
    diffs.push({
      field,
      clauseId,
      uploadedValue: uf.value,
      officialValue,
      uploadedEvidenceId: run.uploadEv(field, uf, i),
      officialEvidenceId: run.officialEv(o, clauseId, field),
    });

  // C-1 identity; C-6 partial official number.
  const un = x.orderNumber;
  if (un.status !== 'FOUND') notStated.push('orderNumber');
  else if (o.orderNumberStatus === 'FULL') {
    if (normalizeOrderNumber(un.value!) !== normalizeOrderNumber(o.orderNumber!)) diff('orderNumber', un, o.orderNumber);
    else run.uploadEv('orderNumber', un);
  } else if (o.orderNumberStatus === 'PARTIAL') {
    const prefix = normalizeOrderNumber(o.orderNumberPartial ?? '');
    if (!normalizeOrderNumber(un.value!).startsWith(prefix)) {
      diff('orderNumber', un, { status: 'PARTIAL', knownPrefix: o.orderNumberPartial });
      run.rule('C-6', 'FAIL', 'Reference number differs from the known prefix of the saved order');
    } else run.rule('C-6', 'INFO', 'Known prefix of the reference number agrees; the rest of the saved number is not legible, so this is not a full number match');
  } else run.rule('C-1', 'SKIP', 'The saved order has no reference number');
  if (x.issueDate.value !== o.issueDate) diff('issueDate', x.issueDate, o.issueDate);
  if (x.issuerAuthority.value !== o.issuer.authorityId) diff('issuerAuthority', x.issuerAuthority, o.issuer.authorityId);
  run.rule('C-1', diffs.length ? 'FAIL' : 'PASS', 'Identity fields compared');

  const ins = compareInstructions(o, x, { run, diff });
  diffs.push(...ins.diffs);
  for (const f of ins.notStated) if (!notStated.includes(f)) notStated.push(f);
  return { diffs, ambiguous: ins.ambiguous, notStated, warnings: ins.warnings };
}

interface DiffSink {
  run: Run;
  diff: (field: DiffField, uf: ExtractedField<unknown>, officialValue: unknown, clauseId: string | null, i?: number) => void;
}

/** C-2..C-4 and T-1..T-3 over the upload's instructions. With `sink = null` it only reports (used by A-3). */
function compareInstructions(o: OfficialOrder, x: ExtractedDocument, sink: DiffSink | null): Comparison {
  const diffs: FieldDiff[] = [];
  const ambiguous: string[] = [];
  const notStated = new Set<string>();
  const paired = new Set<string>();
  const add = (field: DiffField, uf: ExtractedField<unknown>, officialValue: unknown, clauseId: string | null, i: number) => {
    if (sink) sink.diff(field, uf, officialValue, clauseId, i);
    else diffs.push({ field, clauseId, uploadedValue: uf.value, officialValue, uploadedEvidenceId: null, officialEvidenceId: null });
  };

  x.instructions.forEach((u: ExtractedInstruction, i) => {
    if (u.instructionType.status !== 'FOUND') return;
    const type = u.instructionType.value!;
    const range = u.classRange.status === 'FOUND' ? u.classRange.value! : null;
    const overlap = (c: Clause) => (range ? Math.max(0, Math.min(range.hi, c.classRange.hi) - Math.max(range.lo, c.classRange.lo) + 1) : 0);
    const sameType = o.clauses.filter((c) => c.instructionType === type);
    if (sameType.length === 0) {
      const near = range ? o.clauses.filter((c) => overlap(c) > 0) : o.clauses;
      add('instructionType', u.instructionType, [...new Set((near.length ? near : o.clauses).map((c) => c.instructionType))], null, i);
      sink?.run.rule('C-2', 'FAIL', `No clause of the saved order has instruction type ${type}`);
      return;
    }
    const c = [...sameType].sort((a, b) => overlap(b) - overlap(a))[0]!;
    paired.add(c.clauseId);
    sink?.run.rule('C-2', 'PASS', `Instruction ${i + 1} paired with clause ${c.clauseId}`);
    sink?.run.uploadEv('instructionType', u.instructionType, i);

    const check = (k: InstructionField, official: unknown, equal: boolean) => {
      const f = u[k] as ExtractedField<unknown>;
      if (f.status !== 'FOUND') {
        notStated.add(k);
        return;
      }
      if (!equal) add(k as DiffField, f, official, c.clauseId, i);
      else sink?.run.uploadEv(k, f, i);
    };
    check('classRange', c.classRange, range !== null && range.lo === c.classRange.lo && range.hi === c.classRange.hi);
    check('schoolCategories', c.schoolCategories, u.schoolCategories.value !== null && sameSet(u.schoolCategories.value, c.schoolCategories));
    // C-3: an order that states no date differs from an upload that states one.
    check('effectiveFrom', c.effectiveFromStatus === 'STATED' ? c.effectiveFrom : null, c.effectiveFromStatus === 'STATED' && u.effectiveFrom.value === c.effectiveFrom);
    check('effectiveTo', c.effectiveToStatus === 'STATED' ? c.effectiveTo : null, c.effectiveToStatus === 'STATED' && u.effectiveTo.value === c.effectiveTo);
    for (const k of ['schoolStart', 'schoolEnd'] as const) {
      const f = u[k];
      const off = c[k];
      if (f.status !== 'FOUND') {
        notStated.add(k);
        continue;
      }
      const v = f.value!;
      if (off === null) {
        add(k, f, null, c.clauseId, i); // T-3: the order states no such time
        sink?.run.rule('T-3', 'FAIL', `The saved order states no ${k === 'schoolEnd' ? 'closing' : 'starting'} time`);
      } else if (v.time !== off.time) {
        add(k, f, off, c.clauseId, i); // T-2: different time
        sink?.run.rule('T-2', 'FAIL', `${k}: ${fmtTime(v)} vs saved ${fmtTime(off)}`);
      } else if (v.op !== off.op) {
        ambiguous.push(`instructions[${i}].${k}`); // T-2: same time, different wording
        sink?.run.rule('T-2', 'INFO', `${k}: same time, wording ${v.op} vs saved ${off.op}`);
      } else {
        sink?.run.rule('T-1', 'PASS', `${k} equal (${fmtTime(off)})`);
        sink?.run.uploadEv(k, f, i);
      }
    }
  });

  const warnings: WarningCode[] = [];
  const unmentioned = o.clauses.filter((c) => !paired.has(c.clauseId));
  if (unmentioned.length && paired.size) {
    warnings.push('W_UPLOAD_COVERS_PART_OF_ORDER');
    sink?.run.rule('C-4', 'INFO', `The upload does not mention clauses ${unmentioned.map((c) => c.clauseId).join(', ')}`);
  }
  return { diffs, ambiguous, notStated: [...notStated], warnings };
}

// ---------- assembly ----------

function assemble(input: VerifyInput, cfg: EngineConfig, q: Query, run: Run, out: Outcome, governing: ClauseRef[]): VerificationResult {
  const now = input.now ?? `${input.today}T00:00:00.000+05:30`;
  const indexedMs = Date.parse(input.index.meta.indexedAt);
  if (!Number.isFinite(indexedMs) || Date.parse(now) - indexedMs > cfg.staleAfterHours * 3_600_000) run.warnings.add('W_INDEX_STALE');
  if (input.aiExpected && !input.aiUsed) run.warnings.add('W_AI_EXTRACTION_UNAVAILABLE');

  // Warnings about the governing set (R-6, R-8, standing warnings) and the matched clauses.
  const relevant: Clause[] = [...governing.map((g) => g.clause), ...(out.verdict === 'MATCH' || out.verdict === 'SUPERSEDED' ? (out.matchedClauses ?? []) : [])];
  for (const w of governingWarnings(governing)) run.warnings.add(w);
  for (const c of out.matchedClauses ?? []) {
    if (c.effectiveToStatus === 'NOT_STATED') run.warnings.add('W_OPEN_ENDED_NO_END_DATE');
    if (c.effectiveFromStatus === 'NOT_STATED') run.warnings.add('W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE');
    if (c.boards.coverage === 'SPECIFIED') run.warnings.add('W_BOARD_SCOPE_NOT_CHECKED');
  }

  // R-7: exceptions of clauses covering the queried class in the anchored and governing orders. Informational only.
  const notes: ExceptionNote[] = [];
  const noteFrom = (o: OfficialOrder) => {
    for (const c of o.clauses) {
      if (clauseApplicability(c, q) === 'NOT_CLASS') continue;
      for (const e of c.exceptions ?? []) {
        if (!notes.some((n) => n.orderId === o.orderId && n.exceptionId === e.exceptionId)) notes.push({ orderId: o.orderId, exceptionId: e.exceptionId, text: e.text });
      }
    }
  };
  if (out.anchor) noteFrom(out.anchor);
  for (const g of governing) noteFrom(g.order);
  if (notes.length) {
    run.warnings.add('W_SCHOOL_CATEGORY_EXCEPTION_NOTED');
    run.rule('R-7', 'INFO', `${notes.length} exception note(s) stated in the order (E-2 decides whether one needs review)`);
  }

  const anchorClause = out.anchor ? (out.matchedClauses?.[0] ?? out.anchor.clauses.find((c) => clauseApplicability(c, q) !== 'NOT_CLASS') ?? out.anchor.clauses[0]) : undefined;
  const boardCoverage = anchorClause?.boards.coverage ?? relevant[0]?.boards.coverage ?? null;
  if (anchorClause?.boards.coverage === 'SPECIFIED') run.warnings.add('W_BOARD_SCOPE_NOT_CHECKED');

  const applicableOrderIds = [...new Set(governing.map((g) => g.order.orderId))];
  run.rule('R-6', 'INFO', `${applicableOrderIds.length} saved order(s) govern this selection`, { orderIds: applicableOrderIds });

  return {
    verdict: out.verdict,
    reasonCodes: out.reasonCodes,
    warnings: [...run.warnings].sort(),
    matchedOrderId: out.matchedOrderId ?? null,
    successorOrderId: out.successorOrderId ?? null,
    applicableOrderIds,
    lookalikeOrderIds: out.lookalikeOrderIds ?? [],
    leadOrderIds: out.leadOrderIds ?? [],
    notStatedInUpload: out.notStatedInUpload ?? [],
    exceptionNotes: notes,
    boardCoverage,
    diffs: out.diffs ?? [],
    trace: run.trace,
    evidence: run.evidence,
    indexSnapshot: input.index.meta,
    generatedAt: now,
    engineVersion: ENGINE_VERSION,
  };
}

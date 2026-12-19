import { z } from 'zod';
import { AuthorityId } from './authorities.js';
import {
  BoardCoverage,
  DateStatus,
  DiffField,
  DistrictCode,
  DropReason,
  EVIDENCE_KINDS,
  EXCEPTION_EFFECTS,
  EXCEPTION_SUBJECTS,
  EXTRACTED_EXCEPTION_KINDS,
  EvidenceTier,
  FieldStatus,
  InstructionType,
  OcrProviderId,
  PageSource,
  OrderNumberStatus,
  OrderSchoolCategory,
  OrderStatus,
  ParsedBy,
  ProcessingStatus,
  RULE_OUTCOMES,
  ReasonCode,
  RelationBasis,
  RelationType,
  SourceKind,
  SourceVerificationMethod,
  TimeOp,
  UserSchoolCategory,
  Verdict,
  WarningCode,
  FailureCode,
} from './enums.js';

// ---------- value types (DATABASE_SCHEMA 3) ----------

export const DateOnly = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'YYYY-MM-DD');
export type DateOnly = z.infer<typeof DateOnly>;

export const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
export type TimeOfDay = z.infer<typeof TimeOfDay>;

export const ClassLevel = z.number().int().min(0).max(12);
export type ClassLevel = z.infer<typeof ClassLevel>;

export const ClassRange = z
  .object({ lo: ClassLevel, hi: ClassLevel })
  .refine((r) => r.lo <= r.hi, { message: 'classRange.lo must be <= classRange.hi' });
export type ClassRange = z.infer<typeof ClassRange>;

export const TimeConstraint = z.object({ op: TimeOp, time: TimeOfDay }).strict();
export type TimeConstraint = z.infer<typeof TimeConstraint>;

export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const SchoolCategoryList = z
  .array(OrderSchoolCategory)
  .min(1)
  .refine((l) => !l.includes('ALL') || l.length === 1, { message: 'ALL must be the only element' })
  .refine((l) => new Set(l).size === l.length, { message: 'duplicate school category' });
export type SchoolCategoryList = z.infer<typeof SchoolCategoryList>;

export const ORDER_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+){2,8}$/;
export const OrderId = z.string().regex(ORDER_ID_PATTERN);

export const Quote = z.object({ sourceId: z.string(), page: z.number().int().min(1), text: z.string().min(1) });

// ---------- official orders (DATABASE_SCHEMA 4.3) ----------

export const ClauseException = z.object({
  exceptionId: z.string(),
  subject: z.enum(EXCEPTION_SUBJECTS),
  effect: z.enum(EXCEPTION_EFFECTS),
  schoolLabel: z.string().nullable(),
  mappedCategories: z.array(OrderSchoolCategory),
  text: z.string().min(1),
});
export type ClauseException = z.infer<typeof ClauseException>;

export const Clause = z
  .object({
    clauseId: z.string().regex(/^c\d+$/),
    instructionType: InstructionType,
    classRange: ClassRange,
    schoolCategories: SchoolCategoryList,
    schoolScopeWording: z.string().nullable().optional(),
    boards: z.object({ coverage: BoardCoverage, list: z.array(z.string()) }),
    effectiveFrom: DateOnly.nullable(),
    effectiveFromStatus: DateStatus,
    effectiveTo: DateOnly.nullable(),
    effectiveToStatus: DateStatus,
    schoolStart: TimeConstraint.nullable(),
    schoolEnd: TimeConstraint.nullable(),
    statedReason: z.string().nullable().optional(),
    conditions: z.string().nullable().optional(),
    exceptions: z.array(ClauseException).optional(),
    sourceQuote: Quote.extend({ bbox: z.unknown().optional() }).nullable(),
  })
  .superRefine((c, ctx) => {
    for (const k of ['effectiveFrom', 'effectiveTo'] as const) {
      const status = c[`${k}Status`];
      const value = c[k];
      if (status === 'STATED' && value === null) ctx.addIssue({ code: 'custom', path: [k], message: `${k}Status STATED requires ${k}` });
      if (status === 'NOT_STATED' && value !== null) ctx.addIssue({ code: 'custom', path: [k], message: `${k}Status NOT_STATED requires ${k} = null` });
    }
    if (c.effectiveFrom && c.effectiveTo && c.effectiveFrom > c.effectiveTo) {
      ctx.addIssue({ code: 'custom', path: ['effectiveTo'], message: 'effectiveFrom must be <= effectiveTo' });
    }
    if (c.schoolStart?.op === 'AT' && c.schoolEnd?.op === 'AT' && c.schoolStart.time >= c.schoolEnd.time) {
      ctx.addIssue({ code: 'custom', path: ['schoolEnd'], message: 'schoolStart.time must be < schoolEnd.time when both are AT' });
    }
  });
export type Clause = z.infer<typeof Clause>;

export const Relation = z
  .object({
    relationId: z.string(),
    type: RelationType,
    targetOrderId: OrderId,
    scope: z
      .object({ classRange: ClassRange.optional(), from: DateOnly.optional(), to: DateOnly.optional() })
      .nullable()
      .optional(),
    basis: RelationBasis,
    evidenceQuote: Quote.nullable().optional(),
    rationale: z.string().nullable().optional(),
  })
  .superRefine((r, ctx) => {
    if (r.basis === 'STATED_IN_ORDER' && !r.evidenceQuote) {
      ctx.addIssue({ code: 'custom', path: ['evidenceQuote'], message: 'evidenceQuote is required when basis = STATED_IN_ORDER' });
    }
    if (r.basis === 'CURATOR_INFERENCE' && (!r.rationale || r.rationale.length < 30)) {
      ctx.addIssue({ code: 'custom', path: ['rationale'], message: 'rationale (>= 30 chars) is required when basis = CURATOR_INFERENCE' });
    }
  });
export type Relation = z.infer<typeof Relation>;

export const Source = z.object({
  sourceId: z.string(),
  kind: SourceKind,
  pageUrl: z.url(),
  fileUrl: z.url().nullable(),
  retrievedAt: z.string().nullable(),
  retrievedBy: z.string().nullable(),
  fileKey: z.string().nullable(),
  sha256: Sha256.nullable(),
  mimeType: z.string().nullable().optional(),
  pages: z.number().int().nullable().optional(),
  listingTitle: z.string().nullable().optional(),
  listingSection: z.string().nullable().optional(),
  lastObservedOnOfficialSiteAt: DateOnly.nullable().optional(),
  verification: z
    .object({ method: SourceVerificationMethod, by: z.string().min(1), at: z.string().nullable() })
    .nullable()
    .optional(),
  textLayer: z.boolean().nullable().optional(),
  language: z.enum(['hi', 'en', 'mixed']).nullable().optional(),
  signedOrStamped: z.boolean().nullable().optional(),
  publiclyAccessible: z.boolean(),
  observationNotes: z.string().optional(),
});
export type Source = z.infer<typeof Source>;

export const Provenance = z.object({
  field: z.string(),
  basis: z.enum(['OWNER_PREVERIFIED', 'OPERATOR', 'OCR']),
  ocrConfidence: z.number().min(0).max(100).nullable(),
  note: z.string().optional(),
});

/**
 * A provenance supplement (corpus/provenance/<orderId>.json) traces material fields that the fixture's own
 * provenance[] does not list, without editing the ground-truth fixture. Each citation names a committed file and
 * text that must appear in it verbatim. derivation PARSER: the engine's parser re-derives the recorded value from a
 * citation; READING: a human mapping, explained in `reading`. A field that cannot be traced is UNKNOWN with a
 * limitation; it is never given an invented source.
 */
export const ProvenanceCitation = z.object({ doc: z.string().min(1), quote: z.string().min(3), locator: z.string().optional() }).strict();
export const ProvenanceSupplementEntry = z
  .object({
    field: DiffField,
    basis: z.literal('OWNER_PREVERIFIED'),
    ocrConfidence: z.null(),
    status: z.enum(['TRACED_TO_OWNER_BRIEF', 'UNKNOWN']),
    derivation: z.enum(['PARSER', 'READING']).nullable(),
    citations: z.array(ProvenanceCitation),
    reading: z.string().nullable(),
    limitation: z.string().nullable(),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.status === 'TRACED_TO_OWNER_BRIEF') {
      if (e.citations.length === 0) ctx.addIssue({ code: 'custom', message: 'a traced field needs at least one citation' });
      if (!e.derivation) ctx.addIssue({ code: 'custom', message: 'a traced field needs a derivation' });
      if (e.derivation === 'READING' && (e.reading ?? '').length < 30) ctx.addIssue({ code: 'custom', message: 'READING needs an explanation of at least 30 characters' });
    } else {
      if (e.derivation !== null || e.citations.length) ctx.addIssue({ code: 'custom', message: 'an UNKNOWN field has no citation or derivation' });
      if ((e.limitation ?? '').length < 30) ctx.addIssue({ code: 'custom', message: 'an UNKNOWN field needs a documented limitation' });
    }
  });
export const ProvenanceSupplement = z
  .object({
    schemaVersion: z.literal('1'),
    orderId: OrderId,
    sourceDocumentChecked: z.boolean(),
    note: z.string(),
    entries: z.array(ProvenanceSupplementEntry),
    limitations: z.array(z.string().min(10)),
  })
  .strict();
export type ProvenanceSupplement = z.infer<typeof ProvenanceSupplement>;

export const Curation = z.object({
  enteredBy: z.string().min(1),
  enteredAt: z.string(),
  reviewedBy: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  method: z.enum(['TRANSCRIBED_FROM_ORIGINAL', 'FROM_LISTING_ONLY', 'FROM_NEWS_ONLY']),
});

export const OfficialOrder = z
  .object({
    orderId: OrderId,
    districtCode: DistrictCode,
    status: OrderStatus,
    evidenceTier: EvidenceTier,
    synthetic: z.boolean(),
    fixtureId: z.enum(['FIXTURE_A', 'FIXTURE_B']).nullable().optional(),
    titleEn: z.string().min(1).max(200),
    titleHi: z.string().max(200).nullable().optional(),
    issuer: z.object({ authorityId: AuthorityId, officerName: z.string().nullable().optional() }),
    approvingAuthorityId: AuthorityId.nullable().optional(),
    issuingOfficeText: z.string().nullable().optional(),
    orderNumber: z.string().max(60).nullable(),
    orderNumberStatus: OrderNumberStatus,
    orderNumberPartial: z.string().nullable().optional(),
    issueDate: DateOnly,
    portalPublishedOn: DateOnly.nullable().optional(),
    languages: z.array(z.enum(['hi', 'en'])),
    clauses: z.array(Clause).min(1).max(12),
    relations: z.array(Relation),
    sources: z.array(Source).min(1),
    newsReports: z.array(z.object({ outlet: z.string(), url: z.url(), publishedOn: DateOnly.nullable() })).optional(),
    provenance: z.array(Provenance).optional(),
    curation: Curation,
    notes: z.string().max(1000).optional(),
  })
  .superRefine((o, ctx) => {
    if (o.orderNumberStatus === 'PARTIAL') {
      if (o.orderNumber !== null) ctx.addIssue({ code: 'custom', path: ['orderNumber'], message: 'PARTIAL order number must have orderNumber = null' });
      if (!o.orderNumberPartial) ctx.addIssue({ code: 'custom', path: ['orderNumberPartial'], message: 'PARTIAL order number needs orderNumberPartial' });
    }
    if (o.orderNumberStatus === 'FULL' && !o.orderNumber) {
      ctx.addIssue({ code: 'custom', path: ['orderNumber'], message: 'FULL order number requires orderNumber' });
    }
    if (o.orderNumberStatus === 'NOT_PRESENT' && o.orderNumber !== null) {
      ctx.addIssue({ code: 'custom', path: ['orderNumber'], message: 'NOT_PRESENT requires orderNumber = null' });
    }
    const ids = o.clauses.map((c) => c.clauseId);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['clauses'], message: 'clauseId must be unique' });
    if (o.synthetic && !o.orderId.startsWith('syn-')) ctx.addIssue({ code: 'custom', path: ['orderId'], message: 'synthetic orders must use the syn- prefix' });
    if (!o.synthetic && o.orderId.startsWith('syn-')) ctx.addIssue({ code: 'custom', path: ['synthetic'], message: 'syn- prefix requires synthetic = true' });
  });
export type OfficialOrder = z.infer<typeof OfficialOrder>;

export const IndexMeta = z.object({
  indexedAt: z.string(),
  orderCount: z.number().int(),
  verdictEligibleCount: z.number().int(),
  corpusRevision: z.string(),
});
export type IndexMeta = z.infer<typeof IndexMeta>;

// ---------- extraction (DATABASE_SCHEMA 5.2) ----------

export function extractedField<T extends z.ZodType>(value: T) {
  return z
    .object({
      status: FieldStatus,
      value: value.nullable(),
      candidates: z.array(value),
      quote: z.string().nullable(),
      page: z.number().int().nullable(),
      lineIds: z.array(z.string()),
      parsedBy: ParsedBy,
      ocrConfidence: z.number().min(0).max(100).nullable(),
    })
    .superRefine((f, ctx) => {
      if (f.status === 'FOUND' && (f as unknown as { value: unknown }).value === null) ctx.addIssue({ code: 'custom', message: 'FOUND requires a value' });
      if (f.status === 'ABSENT' && (f as unknown as { value: unknown }).value !== null) ctx.addIssue({ code: 'custom', message: 'ABSENT requires value = null' });
      if (f.status === 'AMBIGUOUS' && f.candidates.length < 1) ctx.addIssue({ code: 'custom', message: 'AMBIGUOUS needs candidates' });
    });
}

export interface ExtractedField<T> {
  status: 'FOUND' | 'AMBIGUOUS' | 'ABSENT';
  value: T | null;
  candidates: T[];
  quote: string | null;
  page: number | null;
  lineIds: string[];
  parsedBy: 'RULES' | 'LLM_CONFIRMED_BY_RULES' | 'HUMAN_ENTERED';
  ocrConfidence: number | null;
}

export const ExtractedInstruction = z.object({
  instructionType: extractedField(InstructionType),
  classRange: extractedField(ClassRange),
  schoolCategories: extractedField(SchoolCategoryList),
  effectiveFrom: extractedField(DateOnly),
  effectiveTo: extractedField(DateOnly),
  schoolStart: extractedField(TimeConstraint),
  schoolEnd: extractedField(TimeConstraint),
});
export type ExtractedInstruction = z.infer<typeof ExtractedInstruction>;

/**
 * An exception stated in the uploaded order (contract C12, additive). Kept with its exact text and line evidence;
 * never an instruction. The engine uses it only to decide whether the parent's selection may be excepted (E-1).
 */
export const ExtractedException = z.object({
  exceptionId: z.string().regex(/^x\d+$/),
  kind: z.enum(EXTRACTED_EXCEPTION_KINDS),
  /** Display text of the whole sentence, as read. */
  text: z.string().min(1),
  page: z.number().int().nullable(),
  lineIds: z.array(z.string()),
  /** Found in the distribution (copy) list. */
  inDistributionList: z.boolean(),
  /** The named school or office as printed ("प्रधानाचार्य, … स्कूल"); never matched against a school list. */
  holder: extractedField(z.string()),
  /** The wording leaves the set of schools open ("अन्य", "आदि", "etc."), so the category cannot settle it. */
  openEndedScope: z.boolean(),
  scope: z.object({ classRange: extractedField(ClassRange), schoolCategories: extractedField(SchoolCategoryList) }),
  conditions: z.object({
    effectiveFrom: extractedField(DateOnly),
    effectiveTo: extractedField(DateOnly),
    schoolStart: extractedField(TimeConstraint),
    schoolEnd: extractedField(TimeConstraint),
  }),
});
export type ExtractedException = z.infer<typeof ExtractedException>;

export const ExtractedDocument = z.object({
  issuerAuthority: extractedField(AuthorityId),
  orderNumber: extractedField(z.string()),
  issueDate: extractedField(DateOnly),
  districtMentioned: extractedField(z.union([DistrictCode, z.literal('OTHER')])),
  instructions: z.array(ExtractedInstruction),
  supersessionReferences: z.array(
    z.object({ rawText: z.string(), referencedDate: DateOnly.nullable().optional(), referencedNumber: z.string().nullable().optional() }),
  ),
  /** Absent in extractions made before C12; [] when none was found. */
  exceptions: z.array(ExtractedException).optional(),
  signals: z.object({
    multipleOrderBlocksSuspected: z.boolean(),
    distinctIssueDatesFound: z.number().int().min(0),
    languageDetected: z.enum(['hi', 'en', 'mixed']),
  }),
});
export type ExtractedDocument = z.infer<typeof ExtractedDocument>;

export const DroppedField = z.object({ field: z.string(), reason: DropReason });
export type DroppedField = z.infer<typeof DroppedField>;

// ---------- OCR (DATABASE_SCHEMA 7) ----------

export const BBox = z.object({ left: z.number(), top: z.number(), width: z.number(), height: z.number() });

export const OcrLine = z.object({
  lineId: z.string().regex(/^p\d+-l\d+$/),
  text: z.string(),
  confidence: z.number().min(0).max(100).nullable(),
  bbox: BBox.nullable(),
});
export type OcrLine = z.infer<typeof OcrLine>;

export const OcrDocument = z.object({
  schemaVersion: z.string(),
  provider: OcrProviderId,
  providerVersion: z.string(),
  createdAt: z.string(),
  meanConfidence: z.number().min(0).max(100).nullable(),
  pages: z.array(
    z.object({
      page: z.number().int().min(1),
      widthPx: z.number().int().nullable(),
      heightPx: z.number().int().nullable(),
      lines: z.array(OcrLine),
      // Page-level evidence (M3-0 design C2), optional so earlier documents stay valid.
      source: PageSource.optional(),
      quality: z.object({ usable: z.boolean(), reasons: z.array(z.string()) }).optional(),
      renderSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    }),
  ),
});
export type OcrDocument = z.infer<typeof OcrDocument>;

// ---------- query and result (DATABASE_SCHEMA 5.3) ----------

export const Query = z
  .object({
    districtCode: DistrictCode,
    classLevel: ClassLevel,
    schoolCategory: UserSchoolCategory,
    targetDate: DateOnly,
  })
  .strict();
export type Query = z.infer<typeof Query>;

export const FieldDiffSchema = z.object({
  field: DiffField,
  clauseId: z.string().nullable(),
  uploadedValue: z.unknown(),
  officialValue: z.unknown(),
  uploadedEvidenceId: z.string().nullable(),
  officialEvidenceId: z.string().nullable(),
});
export type FieldDiff = z.infer<typeof FieldDiffSchema>;

export const RuleTrace = z.object({
  ruleId: z.string(),
  outcome: z.enum(RULE_OUTCOMES),
  detail: z.string(),
  inputs: z.record(z.string(), z.unknown()).optional(),
});
export type RuleTrace = z.infer<typeof RuleTrace>;

export const EvidenceItem = z.object({
  evidenceId: z.string(),
  kind: z.enum(EVIDENCE_KINDS),
  ref: z.record(z.string(), z.unknown()),
  quote: z.string().nullable(),
  labelKey: z.string(),
});
export type EvidenceItem = z.infer<typeof EvidenceItem>;

export const ExceptionNote = z.object({ orderId: z.string(), exceptionId: z.string(), text: z.string() });
export type ExceptionNote = z.infer<typeof ExceptionNote>;

export const VerificationResult = z.object({
  verdict: Verdict,
  reasonCodes: z.array(ReasonCode).min(1),
  warnings: z.array(WarningCode),
  matchedOrderId: z.string().nullable(),
  successorOrderId: z.string().nullable(),
  applicableOrderIds: z.array(z.string()),
  lookalikeOrderIds: z.array(z.string()),
  leadOrderIds: z.array(z.string()),
  notStatedInUpload: z.array(z.string()),
  exceptionNotes: z.array(ExceptionNote),
  boardCoverage: BoardCoverage.nullable(),
  diffs: z.array(FieldDiffSchema),
  trace: z.array(RuleTrace),
  evidence: z.array(EvidenceItem),
  indexSnapshot: IndexMeta,
  generatedAt: z.string(),
  engineVersion: z.string(),
});
export type VerificationResult = z.infer<typeof VerificationResult>;

export const Failure = z.object({ code: FailureCode, message: z.string(), retryable: z.boolean() });

export const Processing = z.object({
  region: z.string(),
  runtime: z.string(),
  ocrProvider: OcrProviderId,
  lambdaRequestId: z.string().optional(),
  ocrCacheHit: z.boolean().optional(),
  durationMs: z.number().int().optional(),
  attempts: z.array(z.object({ lambdaRequestId: z.string(), startedAt: z.string() })).optional(),
});
export type Processing = z.infer<typeof Processing>;

// ---------- assisted review (M4; DATABASE_SCHEMA 5.3 `review`) ----------

/** Fields a person may transcribe: the ones most often handwritten on real orders. */
export const CORRECTABLE_FIELDS = ['issueDate', 'orderNumber'] as const;
export const CorrectableField = z.enum(CORRECTABLE_FIELDS);
export type CorrectableField = z.infer<typeof CorrectableField>;

/** Where a value came from. Never merged: each is stored and shown on its own. */
export const VALUE_ORIGINS = ['OCR_EXTRACTED', 'USER_ENTERED', 'SOURCE_VERIFIED'] as const;
export const ValueOrigin = z.enum(VALUE_ORIGINS);

/** What the document showed for the field when the correction was made: kept, never overwritten. */
export const OcrSnapshot = z.object({
  status: z.enum(['FOUND', 'AMBIGUOUS', 'ABSENT']),
  value: z.string().nullable(),
  candidates: z.array(z.string()),
  quote: z.string().nullable(),
  page: z.number().int().nullable(),
  lineIds: z.array(z.string()),
});

/**
 * USED: no readable value, the entry fills the gap. SAME_AS_DOCUMENT: equals the readable value.
 * CONFLICTS_WITH_DOCUMENT: contradicts a readable value (or is not one of the ambiguous candidates); not used.
 */
export const CORRECTION_OUTCOMES = ['USED', 'SAME_AS_DOCUMENT', 'CONFLICTS_WITH_DOCUMENT'] as const;

export const Correction = z.object({
  correctionId: z.string().regex(/^cor_\d+$/),
  field: CorrectableField,
  value: z.string(),
  origin: z.literal('USER_ENTERED'),
  enteredBy: z.string().nullable(),
  note: z.string().nullable(),
  enteredAt: z.string(),
  ocr: OcrSnapshot,
  outcome: z.enum(CORRECTION_OUTCOMES),
  /** A later correction of the same field replaces this one for the assisted result; history is kept. */
  supersededBy: z.string().nullable(),
});
export type Correction = z.infer<typeof Correction>;

export const Review = z.object({
  corrections: z.array(Correction),
  /**
   * The engine's result with the active corrections as lookup anchors. Kept beside, never instead of, the OCR-only
   * `result`. Definite only when the document's own readable fields agree with a source-verified order.
   */
  assistedResult: VerificationResult.nullable(),
  updatedAt: z.string(),
});
export type Review = z.infer<typeof Review>;

export const VerificationRecord = z.object({
  verificationId: z.string().regex(/^ver_[A-Za-z0-9_-]{22}$/),
  uploadId: z.string().regex(/^upl_[A-Za-z0-9_-]{22}$/),
  status: ProcessingStatus,
  attempts: z.number().int().min(0),
  failure: Failure.nullable(),
  query: Query,
  uiLanguage: z.enum(['en', 'hi']),
  document: z.record(z.string(), z.unknown()),
  extraction: z
    .object({
      method: z.enum(['BEDROCK_PLUS_RULES', 'RULES_ONLY']),
      modelId: z.string().nullable(),
      fields: ExtractedDocument,
      dropped: z.array(DroppedField),
    })
    .nullable(),
  result: VerificationResult.nullable(),
  processing: Processing.nullable(),
  engineVersion: z.string(),
  schemaVersion: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  expiresAt: z.number().int(),
  /** Assisted review (M4, additive): absent until a person enters a correction. */
  review: Review.optional(),
});
export type VerificationRecord = z.infer<typeof VerificationRecord>;

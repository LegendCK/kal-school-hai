import { z } from 'zod';

// Closed lists. Each one mirrors an enum in docs/openapi/openapi.yaml (checked by test K-01).

export const DISTRICT_CODES = ['UP-LKO'] as const;
export const DistrictCode = z.enum(DISTRICT_CODES);
export type DistrictCode = z.infer<typeof DistrictCode>;

export const TIME_OPS = ['AFTER', 'AT_OR_AFTER', 'AT', 'BEFORE', 'AT_OR_BEFORE'] as const;
export const TimeOp = z.enum(TIME_OPS);
export type TimeOp = z.infer<typeof TimeOp>;

export const USER_SCHOOL_CATEGORIES = ['GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED', 'NOT_SURE'] as const;
export const UserSchoolCategory = z.enum(USER_SCHOOL_CATEGORIES);
export type UserSchoolCategory = z.infer<typeof UserSchoolCategory>;

export const ORDER_SCHOOL_CATEGORIES = ['ALL', 'GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED'] as const;
export const OrderSchoolCategory = z.enum(ORDER_SCHOOL_CATEGORIES);
export type OrderSchoolCategory = z.infer<typeof OrderSchoolCategory>;

export const VERDICTS = ['MATCH', 'CONFLICT', 'SUPERSEDED', 'UNVERIFIED', 'REVIEW_REQUIRED', 'NOT_APPLICABLE'] as const;
export const Verdict = z.enum(VERDICTS);
export type Verdict = z.infer<typeof Verdict>;

export const PROCESSING_STATUSES = ['QUEUED', 'OCR_RUNNING', 'EXTRACTING', 'VERIFYING', 'COMPLETE', 'FAILED'] as const;
export const ProcessingStatus = z.enum(PROCESSING_STATUSES);
export type ProcessingStatus = z.infer<typeof ProcessingStatus>;

export const REASON_CODES = [
  'MATCH_EXACT',
  'CONFLICT_FIELD_DIFFERS',
  'SUPERSEDED_BY_EXPLICIT_RELATION',
  'SUPERSEDED_BY_CURATOR_POLICY',
  'UNVERIFIED_NO_MATCHING_ORDER',
  'UNVERIFIED_LOOKALIKE_OF_INDEXED_ORDER',
  'UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE',
  'UNVERIFIED_INDEX_EMPTY',
  'REVIEW_OCR_LOW_CONFIDENCE',
  'REVIEW_MISSING_AUTHORITY',
  'REVIEW_MISSING_ISSUE_DATE',
  'REVIEW_MISSING_INSTRUCTION',
  'REVIEW_AMBIGUOUS_FIELD',
  'REVIEW_MULTIPLE_ORDERS_DETECTED',
  'REVIEW_EXTRACTION_INVALID',
  'REVIEW_UNGROUNDED_VALUE',
  'REVIEW_AMBIGUOUS_ANCHOR',
  'REVIEW_UNREADABLE_DOCUMENT',
  'REVIEW_UNSCORED_OCR_DISAGREEMENT',
  'REVIEW_SCHOOL_TYPE_NEEDED',
  'REVIEW_EXCEPTION_UNRESOLVED',
  'REVIEW_USER_ENTRY_CONFLICT',
  'REVIEW_USER_ENTRY_UNCONFIRMED',
  'NOT_APPLICABLE_DISTRICT',
  'NOT_APPLICABLE_CLASS',
  'NOT_APPLICABLE_SCHOOL_CATEGORY',
] as const;
export const ReasonCode = z.enum(REASON_CODES);
export type ReasonCode = z.infer<typeof ReasonCode>;

export const WARNING_CODES = [
  'W_CONTESTED_AUTHORITIES',
  'W_INDEX_STALE',
  'W_OPEN_ENDED_NO_END_DATE',
  'W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE',
  'W_SUPERSESSION_IS_CURATOR_READING',
  'W_SCHOOL_NOTICE_NOT_COVERED',
  'W_AI_EXTRACTION_UNAVAILABLE',
  'W_UPLOAD_COVERS_PART_OF_ORDER',
  'W_BOARD_SCOPE_NOT_CHECKED',
  'W_SCHOOL_CATEGORY_EXCEPTION_NOTED',
  'W_USER_ENTERED_VALUE_USED',
] as const;
export const WarningCode = z.enum(WARNING_CODES);
export type WarningCode = z.infer<typeof WarningCode>;

export const INSTRUCTION_TYPES = ['CLOSED', 'REVISED_TIMING', 'ONLINE_PERMITTED', 'OTHER'] as const;
export const InstructionType = z.enum(INSTRUCTION_TYPES);
export type InstructionType = z.infer<typeof InstructionType>;

// `pdf-text`: every page came from the PDF's embedded text (M3-0 design C1). It is a document source, not an OCR
// engine, so it is not a valid OCR_PROVIDER setting (config excludes it).
export const OCR_PROVIDERS = ['tesseract', 'pdf-text', 'fixture', 'textract', 'bedrock-vision'] as const;
export const OcrProviderId = z.enum(OCR_PROVIDERS);
/** How one page was read (M3-0 design C2). */
export const PAGE_SOURCES = ['TEXT_LAYER', 'OCR'] as const;
export const PageSource = z.enum(PAGE_SOURCES);
export type PageSource = z.infer<typeof PageSource>;
export type OcrProviderId = z.infer<typeof OcrProviderId>;

export const FAILURE_CODES = ['UNSUPPORTED_FILE', 'TOO_MANY_PAGES', 'OCR_UNAVAILABLE', 'STORAGE_ERROR', 'TIMEOUT', 'INTERNAL'] as const;
export const FailureCode = z.enum(FAILURE_CODES);

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'NOT_READY',
  'RATE_LIMITED',
  'DAILY_CAPACITY_REACHED',
  'FILE_TOO_LARGE',
  'UNSUPPORTED_FILE',
  'FORBIDDEN',
  'ALREADY_EXISTS',
  'REVISION_MISMATCH',
  /** Runtime flag `pause=true` (INFRA 11.3): new uploads, verifications and corrections are refused; reads continue. */
  'SERVICE_PAUSED',
  'INTERNAL',
] as const;
export const ErrorCode = z.enum(ERROR_CODES);

export const FIELD_STATUSES = ['FOUND', 'AMBIGUOUS', 'ABSENT'] as const;
export const FieldStatus = z.enum(FIELD_STATUSES);
export type FieldStatus = z.infer<typeof FieldStatus>;

/** HUMAN_ENTERED: a value typed by a person in assisted review (M4); never produced by extraction. */
export const PARSED_BY = ['RULES', 'LLM_CONFIRMED_BY_RULES', 'HUMAN_ENTERED'] as const;
export const ParsedBy = z.enum(PARSED_BY);

export const DATE_STATUSES = ['STATED', 'NOT_STATED', 'UNKNOWN'] as const;
export const DateStatus = z.enum(DATE_STATUSES);
export type DateStatus = z.infer<typeof DateStatus>;

export const BOARD_COVERAGES = ['ALL_BOARDS', 'SPECIFIED', 'NOT_STATED'] as const;
export const BoardCoverage = z.enum(BOARD_COVERAGES);

export const RELATION_TYPES = ['SUPERSEDES', 'AMENDS', 'EXTENDS', 'REVOKES'] as const;
export const RelationType = z.enum(RELATION_TYPES);
export type RelationType = z.infer<typeof RelationType>;

export const RELATION_BASES = ['STATED_IN_ORDER', 'CURATOR_INFERENCE'] as const;
export const RelationBasis = z.enum(RELATION_BASES);

export const EVIDENCE_TIERS = ['ORIGINAL_FILE', 'OFFICIAL_LISTING', 'NEWS_ONLY'] as const;
export const EvidenceTier = z.enum(EVIDENCE_TIERS);

export const ORDER_STATUSES = ['ACTIVE', 'WITHDRAWN'] as const;
export const OrderStatus = z.enum(ORDER_STATUSES);

export const ORDER_NUMBER_STATUSES = ['FULL', 'PARTIAL', 'NOT_PRESENT'] as const;
export const OrderNumberStatus = z.enum(ORDER_NUMBER_STATUSES);

export const SOURCE_KINDS = ['DISTRICT_PORTAL_DOCUMENT', 'DM_X_POST', 'OTHER_OFFICIAL'] as const;
export const SourceKind = z.enum(SOURCE_KINDS);

export const SOURCE_VERIFICATION_METHODS = ['OWNER_PREVERIFIED_FIXTURE', 'OPERATOR_OPENED_ORIGINAL'] as const;
export const SourceVerificationMethod = z.enum(SOURCE_VERIFICATION_METHODS);

export const EXCEPTION_SUBJECTS = ['WINTER_VACATION', 'TIMING', 'OTHER'] as const;
export const EXCEPTION_EFFECTS = ['UNCHANGED', 'NOT_COVERED_BY_THIS_CLAUSE'] as const;
/** Exceptions read from an uploaded order (contract C12): a one-school permission, a category left unchanged, or schools the order does not cover. */
export const EXTRACTED_EXCEPTION_KINDS = ['NAMED_SCHOOL_PERMISSION', 'CATEGORY_UNCHANGED', 'NOT_COVERED'] as const;

export const RULE_OUTCOMES = ['PASS', 'FAIL', 'SKIP', 'INFO'] as const;
export const EVIDENCE_KINDS = ['UPLOAD_FIELD', 'OCR_LINE', 'OFFICIAL_ORDER_FIELD', 'OFFICIAL_SOURCE', 'RELATION', 'RULE'] as const;

export const DIFF_FIELDS = [
  'issueDate',
  'orderNumber',
  'issuerAuthority',
  'instructionType',
  'classRange',
  'schoolCategories',
  'effectiveFrom',
  'effectiveTo',
  'schoolStart',
  'schoolEnd',
] as const;
export const DiffField = z.enum(DIFF_FIELDS);
export type DiffField = z.infer<typeof DiffField>;

export const DROP_REASONS = ['QUOTE_NOT_IN_OCR', 'VALUE_NOT_REPRODUCIBLE_FROM_QUOTE', 'SCHEMA_INVALID'] as const;
export const DropReason = z.enum(DROP_REASONS);

# DATABASE_SCHEMA.md — Kal School Hai?

> Database: **Amazon DynamoDB, on-demand, 3 tables** (TD-05) plus JSON documents in S3. Rules that read this data: [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md). API shapes that expose it: [API_SPECIFICATION.md](API_SPECIFICATION.md). All schemas are defined once as zod schemas in `packages/shared` and every field below maps 1:1 to them.

## 0. Labelling convention for example data

| Label | Meaning |
|---|---|
| **FIXTURE (REAL, pre-verified)** | Fixture A (17 Dec 2026 DM order) and Fixture B (1 Jan 2023 Basic Education Officer order), whose contents the project owner supplied after opening the original PDFs. Treated as ground truth. `fixtureId` is set. |
| **REAL LEAD** | A fact found only in an official listing or a news report and not confirmed against the original. **Not verdict-eligible.** Not used by any fixture now. |
| **SYNTHETIC** | Invented for tests/docs. `synthetic: true`, ID prefix `syn-`. The publish script refuses to write synthetic records to the `prod` stage. **Never a government record.** |

The two Lucknow originals were **pre-verified by the project owner** and are used verbatim as fixtures (§8.1, §8.1b). This documentation project did not re-fetch them. Everything else in §8 is `SYNTHETIC` and labelled.

## 1. Which conceptual entities are actually needed

| Suggested entity | Decision | Where it lives |
|---|---|---|
| District | Static configuration (one district) | `packages/shared/src/districts.ts`; field `districtCode` |
| Authority | Static registry of known issuing authorities | `packages/shared/src/authorities.ts` (`DM_LUCKNOW`, `BSA_LUCKNOW`, `DIOS_LUCKNOW`, `UP_BASIC_EDUCATION_DEPT`, `UP_GOVT`, …). **No precedence ranking is stored** (precedence only through explicit relations). |
| OfficialSource | Embedded list `sources[]` inside an order | `orders` table |
| SourceSnapshot | The saved original file + hash, embedded in the source | S3 `corpus` + `sources[].sha256/fileKey` |
| OfficialOrder | **Table item** `ORDER#id / CURRENT` | `orders` |
| OrderVersion | **Table items** `ORDER#id / REV#n` (immutable history) | `orders` |
| OrderApplicability | Embedded `clauses[]` (class range, school categories, dates, timings) | `orders` |
| (supersession) | Embedded `relations[]` on the acting order | `orders` |
| UploadedDocument | Embedded `document` in the verification item, plus a short-lived `UPL#` item | `verifications` |
| OCRExtraction | JSON in S3 (`ocr/{sha256}.json`), pointer in the verification | S3 `data` |
| ExtractedInstruction | Embedded `extraction` in the verification | `verifications` |
| VerificationRequest / VerificationResult | **One item** (request + state + result) | `verifications` |
| EvidenceReference | Embedded `result.evidence[]` and `result.trace[]` | `verifications` |
| ProcessingJob | Embedded `status`, `attempts`, `failure` | `verifications` |
| AuditRecord | **Table items** `AUDIT#yyyymm / ts#id` | `ops` |

Unneeded as separate tables: District, Authority, Source, Job, Evidence. Reason: the corpus has tens of orders, so embedding keeps every read to one `GetItem`/`Query`.

## 2. Entity relationship diagram

```mermaid
erDiagram
  DISTRICT ||--o{ OFFICIAL_ORDER : "has"
  AUTHORITY ||--o{ OFFICIAL_ORDER : "issues"
  OFFICIAL_ORDER ||--|{ ORDER_CLAUSE : "contains"
  OFFICIAL_ORDER ||--|{ OFFICIAL_SOURCE : "backed by"
  OFFICIAL_ORDER ||--o{ ORDER_RELATION : "acts on"
  ORDER_RELATION }o--|| OFFICIAL_ORDER : "target"
  OFFICIAL_ORDER ||--o{ ORDER_REVISION : "history"
  OFFICIAL_SOURCE ||--|| SOURCE_SNAPSHOT : "file + sha256"
  VERIFICATION ||--|| UPLOADED_DOCUMENT : "checks"
  UPLOADED_DOCUMENT ||--o| OCR_JSON : "read as"
  VERIFICATION ||--|| EXTRACTION : "produces"
  VERIFICATION ||--|| RESULT : "ends in"
  RESULT ||--|{ EVIDENCE_ITEM : "explained by"
  RESULT ||--|{ RULE_TRACE : "derived via"
  EVIDENCE_ITEM }o--o| OFFICIAL_ORDER : "cites"
  EVIDENCE_ITEM }o--o| OCR_JSON : "cites line"
  ADMIN_ACTION ||--o{ OFFICIAL_ORDER : "audited"
```

Solid boxes with their own storage: `OFFICIAL_ORDER` (+`ORDER_REVISION`), `VERIFICATION` (embedding upload, extraction, result, evidence, trace), `OCR_JSON` (S3), `SOURCE_SNAPSHOT` (S3), `ADMIN_ACTION` (audit item). Everything else is embedded.

## 3. Shared value types

| Type | Definition |
|---|---|
| `DistrictCode` | Enum. MVP: `"UP-LKO"` |
| `DateOnly` | String `YYYY-MM-DD`, interpreted as a calendar date in **Asia/Kolkata**. Never converted to UTC instants |
| `TimeOfDay` | String `HH:MM`, 24-hour, IST |
| `ClassLevel` | Integer 0–12. **0 = pre-primary group** (nursery, LKG, UKG, pre-primary). 1–12 = Class 1–12 |
| `ClassRange` | `{ lo: ClassLevel, hi: ClassLevel }`, `lo ≤ hi` |
| `SchoolCategory` (order side) | Array whose elements are `GOVERNMENT`, `AIDED`, `PRIVATE_RECOGNISED`, or the single value `["ALL"]` |
| `SchoolCategory` (user side) | `GOVERNMENT`, `AIDED`, `PRIVATE_RECOGNISED`, `NOT_SURE` |
| `AuthorityId` | Enum from the registry |
| `InstructionType` | `CLOSED`, `REVISED_TIMING`, `ONLINE_PERMITTED`, `OTHER` |
| `Verdict` | `MATCH`, `CONFLICT`, `SUPERSEDED`, `UNVERIFIED`, `REVIEW_REQUIRED`, `NOT_APPLICABLE` |
| `ReasonCode` | Closed list in [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md) §6.9 |
| `Sha256` | 64 lowercase hex characters |
| ID formats | `uploadId = upl_` + 22 base64url chars (128 random bits); `verificationId = ver_` + 22 base64url chars; `orderId` matches `^[a-z0-9]+(-[a-z0-9]+){2,8}$`, e.g. `lko-dm-20261217-timing-01` |

## 4. Table: `orders`

Official orders and their immutable revisions. **Billing:** on-demand. **PITR:** on. **Deletion protection:** on (`prod`).

### 4.1 Keys and indexes

| Item | `pk` | `sk` | `gsi1pk` | `gsi1sk` |
|---|---|---|---|---|
| Current order | `ORDER#<orderId>` | `CURRENT` | `DISTRICT#<districtCode>` | `ISSUE#<issueDate>#<orderId>` |
| Revision (immutable) | `ORDER#<orderId>` | `REV#<0001…>` | — (not indexed) | — |

* **GSI `gsi1`** (`gsi1pk` HASH, `gsi1sk` RANGE, projection ALL). Only `CURRENT` items carry the GSI keys, so a district query returns one row per order, ordered by issue date.
* Because the corpus is small (target ≤ 50 orders), `Query gsi1` fetches the whole district in one call; filtering and supersession graph building happen in memory in `@ksh/engine`.

### 4.2 Item attributes

| Field | Type | Req | Default / constraint | Purpose |
|---|---|---|---|---|
| `pk`, `sk` | string | ✔ | keys above | Primary key |
| `gsi1pk`, `gsi1sk` | string | CURRENT only | see §4.1 | District listing |
| `orderId` | string | ✔ | pattern in §3 | Public identifier |
| `districtCode` | `DistrictCode` | ✔ | enum | Scope |
| `status` | `ACTIVE` \| `WITHDRAWN` | ✔ | `ACTIVE` | `WITHDRAWN` orders are ignored by the engine and hidden from lists but kept for audit |
| `evidenceTier` | `ORIGINAL_FILE` \| `OFFICIAL_LISTING` \| `NEWS_ONLY` | ✔ | — | TD-15 |
| `verdictEligible` | boolean | ✔ | derived: `status=ACTIVE ∧ evidenceTier=ORIGINAL_FILE ∧ curation.reviewedBy≠null ∧ all clause date statuses ≠ UNKNOWN ∧ ¬synthetic-in-prod` | Engine input filter |
| `synthetic` | boolean | ✔ | `false` | Test fixtures |
| `revision` | int ≥ 1 | ✔ | 1 | Increments per change |
| `contentHash` | `Sha256` | ✔ | SHA-256 of canonical JSON of `order` | Duplicate/no-op detection |
| `updatedAt`, `createdAt` | ISO-8601 UTC string | ✔ | now | Audit |
| `order` | map `OfficialOrder` (§4.3) | ✔ | zod-validated | The record |

### 4.3 `OfficialOrder` object

| Field | Type | Req | Constraints | Purpose |
|---|---|---|---|---|
| `orderId` | string | ✔ | unique | — |
| `districtCode` | `DistrictCode` | ✔ | | |
| `titleEn`, `titleHi` | string | ✔ / opt | ≤ 200 chars | Display; copy of the document's own heading where possible |
| `issuer` | `{authorityId, officerName?}` | ✔ | `authorityId` in registry | Issuing authority |
| `approvingAuthorityId` | `AuthorityId` \| null | opt | | e.g. BSA order "after approval of the DM" |
| `orderNumber` | string \| null | opt | verbatim, ≤ 60 chars; **only when completely legible**; otherwise `null` | Anchor A-1 |
| `orderNumberStatus` | `FULL` \| `PARTIAL` \| `NOT_PRESENT` | ✔ | `PARTIAL` ⇒ `orderNumber = null` and a prefix in `orderNumberPartial`; a partial number is **never normalised or used as an anchor** |
| `orderNumberPartial` | string \| null | opt | e.g. `406` (Fixture A, handwritten) |
| `issuingOfficeText` | string \| null | opt | Office as written on the document |
| `fixtureId` | string \| null | opt | `FIXTURE_A`, `FIXTURE_B`, or null; marks known-ground-truth test fixtures |
| `provenance` | `{field, basis: OWNER_PREVERIFIED\|OPERATOR\|OCR, ocrConfidence: number\|null, note?}[]` | opt | Per-field traceability of how each fact was obtained and with what confidence |
| `orderNumberNormalized` | string \| null | derived | digits/letters only, lower-case | Compare |
| `issueDate` | `DateOnly` | ✔ | from the document itself | Anchor A-2. **Not** the upload date |
| `portalPublishedOn` | `DateOnly` \| null | opt | from the portal listing | Informational |
| `languages` | array of `hi`/`en` | ✔ | may be empty when not recorded (never guessed) | Display |
| `clauses` | `Clause[]` | ✔ | 1–12 items | What the order says |
| `relations` | `Relation[]` | ✔ | may be empty | Supersession graph |
| `sources` | `Source[]` | ✔ | ≥ 1; for `ORIGINAL_FILE` ≥ 1 with `fileKey` | Provenance |
| `newsReports` | `{outlet,url,publishedOn}[]` | opt | informational only; **never used by the engine** | "Known lead" display |
| `curation` | object | ✔ | below | Who entered/reviewed |
| `synthetic` | boolean | ✔ | | |
| `notes` | string | opt | ≤ 1,000 chars | Curator remarks (e.g. unresolved dates) |

`curation`: `{ enteredBy, enteredAt, reviewedBy: string|null, reviewedAt: string|null, method: "TRANSCRIBED_FROM_ORIGINAL" | "FROM_LISTING_ONLY" | "FROM_NEWS_ONLY" }`.

**Clause** (the applicability unit):

| Field | Type | Req | Constraints |
|---|---|---|---|
| `clauseId` | string | ✔ | `c1`, `c2`…; unique within the order |
| `instructionType` | `InstructionType` | ✔ | |
| `classRange` | `ClassRange` | ✔ | 0–12 |
| `schoolCategories` | array | ✔ | `["ALL"]` or non-empty subset of the three categories |
| `boards` | `{coverage: ALL_BOARDS\|SPECIFIED\|NOT_STATED, list: string[]}` | ✔ | Structured board coverage. **Not used to exclude** (the query has no board); `SPECIFIED` adds `W_BOARD_SCOPE_NOT_CHECKED` |
| `effectiveFrom` | `DateOnly` \| null | opt | `null` ⇒ effective from `issueDate` |
| `effectiveFromStatus` | `STATED` \| `NOT_STATED` \| `UNKNOWN` | ✔ | `UNKNOWN` makes the order verdict-ineligible |
| `effectiveTo` | `DateOnly` \| null | opt | `null` ⇒ no end stated (open-ended) |
| `effectiveToStatus` | `STATED` \| `NOT_STATED` \| `UNKNOWN` | ✔ | `STATED` requires `effectiveTo`; `NOT_STATED` requires `null`; `UNKNOWN` ⇒ ineligible |
| `schoolStart`, `schoolEnd` | `TimeConstraint` \| null | opt | `{op: AFTER\|AT_OR_AFTER\|AT\|BEFORE\|AT_OR_BEFORE, time}`. The document's wording is preserved: "after 09:30" is `{AFTER, 09:30}`, never rewritten to `AT_OR_AFTER`. `null` ⇒ not stated (e.g. no closing time). When both exist and are `AT`, `schoolStart.time < schoolEnd.time` |
| `statedReason` | string \| null | opt | Reason as written (e.g. cold wave); display only, never matched |
| `schoolScopeWording` | string \| null | opt | The order's own words for school coverage; shown to users next to the mapped `schoolCategories` |
| `exceptions` | `ClauseException[]` | opt | Informational carve-outs, below |
| `conditions` | string \| null | opt | e.g. "students must not sit outdoors" |
| `sourceQuote` | `{sourceId, page, text, bbox?}` | ✔ | Verbatim text from the original supporting this clause |

**Relation** (stored on the *acting/newer* order):

| Field | Type | Req | Constraints |
|---|---|---|---|
| `relationId` | string | ✔ | `r1`… |
| `type` | `SUPERSEDES` \| `AMENDS` \| `EXTENDS` \| `REVOKES` | ✔ | Semantics in [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md) §6.7 |
| `targetOrderId` | string | ✔ | must exist, same district, `target.issueDate ≤ acting.issueDate` |
| `scope` | `{classRange?, from?, to?}` | opt | narrows where the relation applies |
| `basis` | `STATED_IN_ORDER` \| `CURATOR_INFERENCE` | ✔ | |
| `evidenceQuote` | `{sourceId, page, text}` \| null | cond. | **Required** when `basis = STATED_IN_ORDER` |
| `rationale` | string | cond. | **Required** (≥ 30 chars) when `basis = CURATOR_INFERENCE`. The UI displays "treated as replaced by [order] (our reading)" |

**ClauseException** `{exceptionId, subject: WINTER_VACATION\|TIMING\|OTHER, effect: UNCHANGED\|NOT_COVERED_BY_THIS_CLAUSE, schoolLabel, mappedCategories, text}`: an informational carve-out stated in the order (Fixture B: "winter vacations in parishadiya schools remain unchanged"). It never alters a verdict, never implies a closure, and is surfaced as `exceptionNotes`.

**Source**:

| Field | Type | Req | Notes |
|---|---|---|---|
| `sourceId` | string | ✔ | `s1`… |
| `kind` | `DISTRICT_PORTAL_DOCUMENT` \| `DM_X_POST` \| `OTHER_OFFICIAL` | ✔ | |
| `pageUrl` | URL | ✔ | Official page that lists it |
| `fileUrl` | URL \| null | opt | Direct document URL |
| `retrievedAt` | ISO UTC | ✔ | When a person saved it |
| `retrievedBy` | string | ✔ | Operator name |
| `fileKey` | string \| null | cond. | S3 key in the corpus bucket; required for `ORIGINAL_FILE` |
| `sha256` | `Sha256` \| null | cond. | Required with `fileKey` |
| `mimeType` | string \| null | opt | |
| `pages` | int \| null | opt | |
| `listingTitle`, `listingSection` | string \| null | opt | Title and section exactly as shown on the official site (e.g. "Latest News") |
| `lastObservedOnOfficialSiteAt` | `DateOnly` \| null | opt | Date a human last saw it on the official site. **Distinct from** `issueDate`, `effectiveFrom/To` and `retrievedAt`. `null` = not recorded |
| `verification` | `{method: OWNER_PREVERIFIED_FIXTURE\|OPERATOR_OPENED_ORIGINAL, by, at}` \| null | opt | Who opened the original; replaces the saved-file requirement for fixtures |
| `textLayer` | boolean \| null | opt | `true` if selectable text exists (research question) |
| `language` | `hi` \| `en` \| `mixed` \| null | opt | |
| `signedOrStamped` | boolean \| null | opt | Observation, not an authenticity claim |
| `publiclyAccessible` | boolean | ✔ | Without login |
| `observationNotes` | string | opt | Scan quality, layout notes |

### 4.4 Validation constraints enforced on write (script and admin API)

1. zod schema passes. 2. `STATED` statuses have values; `NOT_STATED` have `null`. 3. For `ORIGINAL_FILE`: `source.verification` is present; **if** `fileKey` is set, the object exists in S3 and its SHA-256 equals `sha256`; `sourceQuote` is required unless `verification.method = OWNER_PREVERIFIED_FIXTURE`. 3a. `orderNumberStatus = PARTIAL` ⇒ `orderNumber = null`. 3b. `schoolEnd` may be `null` (not stated); `schoolStart.time < schoolEnd.time` only when both are `AT`. 4. `effectiveFrom ≤ effectiveTo` when both exist. 5. Relation targets exist, same district, no cycles; a relation between orders whose effective periods do not overlap is accepted with a **warning** (it can never shadow anything, R-3). 6. `reviewedBy ≠ enteredBy` for eligibility (two-person rule). 7. `issueDate` ≤ today IST + 1 day. 8. `synthetic` rejected when `STAGE=prod`.

## 5. Table: `verifications`

One item per request, holding state, extraction and result. **TTL attribute `expiresAt`** (epoch seconds) = `createdAt + 7 days`. **PITR off** (short-lived, privacy).

### 5.1 Keys

| Item | `pk` | `sk` | TTL |
|---|---|---|---|
| Verification | `VER#<verificationId>` | `V` | 7 days |
| Upload ticket | `UPL#<uploadId>` | `U` | 2 days |
| Idempotency record | `IDEM#<clientRequestId>` | `I` | 24 hours |

No GSI. Every access is by key (§7).

**Upload item** (M4, C5): `{uploadId, original: {contentType, sizeBytes, sha256, pageCount?}, renders: [{page, sizeBytes, sha256}], createdAt, ticketExpiresAt (epoch s, 10 min), expiresAt (epoch s, TTL), usedBy: verificationId | null}`. `usedBy` is set by a conditional update when the upload starts its verification (single use). The files themselves are in S3 (§7).

### 5.2 Verification item attributes

| Field | Type | Req | Notes |
|---|---|---|---|
| `verificationId`, `uploadId` | string | ✔ | formats §3 |
| `status` | `QUEUED` \| `OCR_RUNNING` \| `EXTRACTING` \| `VERIFYING` \| `COMPLETE` \| `FAILED` | ✔ | Transition by conditional update only |
| `attempts` | int | ✔ | Starts 0; worker increments |
| `failure` | `{code, message, retryable}` \| null | opt | Codes: `UNSUPPORTED_FILE`, `TOO_MANY_PAGES`, `OCR_UNAVAILABLE`, `STORAGE_ERROR`, `TIMEOUT`, `INTERNAL` |
| `query` | `{districtCode, classLevel, schoolCategory, targetDate}` | ✔ | `targetDate` within −30…+30 days of today IST |
| `uiLanguage` | `en` \| `hi` | ✔ | Result copy language |
| `document` | object | ✔ | `{sha256, mimeType, sizeBytes, pages, s3Key, ocrKey, ocrProvider, ocrMeanConfidence, ocrCacheHit}` filled by the worker. M4 adds `renderKeys: [{page, key}]` (C5 page images) and, after extraction, `textChars` and `alnumRatio` (gate G-1 inputs, kept so assisted review can re-run the engine) |
| `extraction` | object \| null | opt | `{method: "BEDROCK_PLUS_RULES" \| "RULES_ONLY", modelId, fields: ExtractedDocument, dropped: [{field, reason}]}`. `fields.exceptions` (C12, from `engine-1.3.0`) is optional: records written earlier lack it and need no migration; `schemaVersion` stays `"1"` |
| `result` | `VerificationResult` \| null | opt | §5.3. The OCR-only result; never changed by assisted review |
| `review` | object | opt | M4, additive. Absent until a person types a value. `{corrections: Correction[], assistedResult: VerificationResult \| null, updatedAt}`. `Correction = {correctionId: "cor_<n>", field: "issueDate" \| "orderNumber", value, origin: "USER_ENTERED", enteredBy: string \| null, note: string \| null, enteredAt, ocr: {status, value, candidates, quote, page, lineIds}, outcome: "USED" \| "SAME_AS_DOCUMENT" \| "CONFLICTS_WITH_DOCUMENT", supersededBy: string \| null}`. Written only when `status = COMPLETE` (conditional). Same TTL as the item (BACKEND 6.11) |
| `engineVersion`, `schemaVersion` | string | ✔ | e.g. `"engine-1.0.0"`, `"1"` |
| `createdAt`, `updatedAt`, `startedAt`, `completedAt` | ISO UTC | ✔/opt | |
| `expiresAt` | number | ✔ | TTL |

**`ExtractedDocument`** (what was read from the upload; each field is an `ExtractedField<T>`):

```
ExtractedField<T> = {
  status: "FOUND" | "AMBIGUOUS" | "ABSENT",
  value: T | null,
  candidates: T[],                 // when AMBIGUOUS
  quote: string | null,            // verbatim OCR text the value came from
  page: int | null, lineIds: string[],
  parsedBy: "RULES" | "LLM_CONFIRMED_BY_RULES" | "HUMAN_ENTERED",  // HUMAN_ENTERED: only inside an assisted re-run, never in the stored `extraction`
  ocrConfidence: number | null     // min confidence of the lines used (0–100), null for unscored provider
}
ExtractedDocument = {
  issuerAuthority: ExtractedField<AuthorityId>,
  orderNumber: ExtractedField<string>,
  issueDate: ExtractedField<DateOnly>,
  districtMentioned: ExtractedField<DistrictCode | "OTHER">,
  instructions: ExtractedInstruction[],
  supersessionReferences: { rawText, referencedDate?: DateOnly, referencedNumber?: string }[],
  signals: { multipleOrderBlocksSuspected: boolean, distinctIssueDatesFound: int,
             languageDetected: "hi" | "en" | "mixed" }
}
ExtractedInstruction = {
  instructionType: ExtractedField<InstructionType>,
  classRange: ExtractedField<ClassRange>,
  schoolCategories: ExtractedField<SchoolCategoryList>,
  effectiveFrom: ExtractedField<DateOnly>, effectiveTo: ExtractedField<DateOnly>,
  schoolStart: ExtractedField<TimeConstraint>, schoolEnd: ExtractedField<TimeConstraint>
}
```

### 5.3 `VerificationResult` (embedded)

| Field | Type | Notes |
|---|---|---|
| `verdict` | `Verdict` | |
| `reasonCodes` | `ReasonCode[]` | ≥ 1 |
| `warnings` | `WarningCode[]` | e.g. `W_CONTESTED_AUTHORITIES`, `W_INDEX_STALE` |
| `matchedOrderId` | string \| null | Anchored order |
| `successorOrderId` | string \| null | For `SUPERSEDED` |
| `applicableOrderIds` | string[] | All indexed orders that govern the query (never ranked) |
| `lookalikeOrderIds` | string[] | For `UNVERIFIED` hints |
| `leadOrderIds` | string[] | Non-eligible (listing/news) orders with the same issue date and authority; informational |
| `notStatedInUpload` | string[] | Fields of the matched order that the upload does not state (not diffs) |
| `diffs` | `FieldDiff[]` | `{field, clauseId?, uploadedValue, officialValue, uploadedEvidenceId, officialEvidenceId}` |
| `trace` | `RuleTrace[]` | `{ruleId, outcome: "PASS"\|"FAIL"\|"SKIP"\|"INFO", detail, inputs}` |
| `evidence` | `EvidenceItem[]` | below |
| `indexSnapshot` | `{indexedAt, orderCount, verdictEligibleCount, corpusRevision}` | Proves what was compared |
| `generatedAt` | ISO UTC | |

**`EvidenceItem`**: `{ evidenceId, kind: "UPLOAD_FIELD" | "OCR_LINE" | "OFFICIAL_ORDER_FIELD" | "OFFICIAL_SOURCE" | "RELATION" | "RULE", ref: {…}, quote: string|null, labelKey: string }`. `ref` examples: `{page:1, lineId:"p1-l07"}`, `{orderId, clauseId, field:"classRange"}`, `{orderId, sourceId, url, retrievedAt, sha256}`, `{relationId, from, to, basis}`, `{ruleId:"C-2"}`.

The schema has **no** `schoolOpen`, `isClosed`, `isFake` or "genuine" field (checked by a schema test).

## 6. Table: `ops`

| Item | `pk` | `sk` | Attributes | TTL |
|---|---|---|---|---|
| Hourly IP counter | `RL#<ipHash>#<route>#<yyyymmddhh>` (`route` = `uploads` \| `verifications` \| `corrections`; M4: one counter per write route, API 1.1) | `C` | `count` | 2 h |
| Daily capacity | `CAP#<yyyymmdd>` | `C` | `count` (verifications started) | 3 days |
| Audit record | `AUDIT#<yyyymm>` | `<ISO timestamp>#<id>` | `actorArn`, `action`, `targetType`, `targetId`, `beforeHash`, `afterHash`, `requestId`, `sourceIp` | none |
| Index metadata | `INDEX#<districtCode>` | `META` | `indexedAt`, `orderCount`, `verdictEligibleCount`, `corpusRevision` (git SHA), `publishedBy` | none |

`ipHash` = HMAC-SHA-256 of the IP with a stage secret, truncated to 16 hex characters. Raw IPs are never stored.

## 7. S3 object model (documents, not tables)

| Bucket | Key | Content | Lifecycle |
|---|---|---|---|
| `data` | `uploads/<uploadId>/original` | Parent's file (M4, C5; was `uploads/<uploadId>`) | Expire after **1 day** |
| `data` | `uploads/<uploadId>/p<N>.png` | Browser render of PDF page N without usable text (C5) | Expire after **1 day** |
| `data` | `ocr/<sha256>.json` | `OcrDocument` (below) | Expire after **7 days** |
| `corpus` | `orders/<orderId>/<sourceId>.<ext>` | Original official file | Versioned, no expiry |
| `corpus` | `manifest.json` | `{path, sha256, retrievedAt}[]` | Versioned |

`OcrDocument`: `{ schemaVersion, provider: "tesseract" | "pdf-text" | "fixture" | "textract" | "bedrock-vision", providerVersion, createdAt, meanConfidence: number|null, pages: [{ page, widthPx, heightPx, lines: [{ lineId: "p1-l07", text, confidence: number|null, bbox: {left, top, width, height} /* 0–1 fractions, null for bedrock-vision */ }], source?: "TEXT_LAYER" | "OCR", quality?: {usable, reasons[]}, renderSha256? }] }`. Multi-page reading ([M3_0_PDF_PAGE_DESIGN.md](M3_0_PDF_PAGE_DESIGN.md)): `provider` is `tesseract` if any page was OCR'd, else `pdf-text`; `meanConfidence` is the character-weighted mean over OCR lines only (`null` when none); text-layer lines have `confidence: null`. Raw Textract responses are **not** stored (smaller, less personal data).

## 8. Example records

### 8.1 FIXTURE A (REAL, pre-verified): DM order of 17 Dec 2026

Contents fixed by the project owner's brief (original one-page PDF opened and inspected on the official site). Treated as ground truth; **not re-verified by this documentation project**. Unknown or absent values stay `null`/`NOT_STATED`. `sourceQuote` is `null` because the verbatim text was not supplied; an operator may add it in M0 (optional).

```json
{
  "orderId": "lko-dm-20261217-timing-01",
  "districtCode": "UP-LKO",
  "status": "ACTIVE",
  "evidenceTier": "ORIGINAL_FILE",
  "synthetic": false,
  "fixtureId": "FIXTURE_A",
  "titleEn": "DM Order Regarding Schools time (17-12-2026)",
  "issuer": { "authorityId": "DM_LUCKNOW", "officerName": null },
  "issuingOfficeText": "Office of the District Magistrate, Lucknow",
  "orderNumber": null,
  "orderNumberStatus": "PARTIAL",
  "orderNumberPartial": "406",
  "issueDate": "2026-12-17",
  "portalPublishedOn": null,
  "languages": [],
  "clauses": [{
    "clauseId": "c1",
    "instructionType": "REVISED_TIMING",
    "classRange": { "lo": 0, "hi": 12 },
    "schoolCategories": ["ALL"],
    "schoolScopeWording": "All schools, all boards",
    "boards": { "coverage": "ALL_BOARDS", "list": [] },
    "effectiveFrom": null, "effectiveFromStatus": "NOT_STATED",
    "effectiveTo": null,   "effectiveToStatus": "NOT_STATED",
    "schoolStart": { "op": "AFTER", "time": "09:30" },
    "schoolEnd": null,
    "statedReason": "Cold wave, dense fog and the weather department's forecast",
    "conditions": "Strict compliance required",
    "exceptions": [],
    "sourceQuote": null
  }],
  "relations": [],
  "sources": [{
    "sourceId": "s1", "kind": "DISTRICT_PORTAL_DOCUMENT",
    "pageUrl": "https://lucknow.nic.in/",
    "fileUrl": "https://cdn.s3waas.gov.in/s3310dcbbf4cce62f762a2aaa148d556bd/uploads/2026/12/17975081113696.pdf",
    "listingTitle": "DM Order Regarding Schools time (17-12-2026)",
    "listingSection": "Latest News",
    "retrievedAt": null, "retrievedBy": null,
    "lastObservedOnOfficialSiteAt": null,
    "verification": { "method": "OWNER_PREVERIFIED_FIXTURE", "by": "project owner", "at": null },
    "fileKey": null, "sha256": null, "mimeType": "application/pdf", "pages": 1,
    "publiclyAccessible": true,
    "observationNotes": "One-page PDF. Handwritten reference number begins with 406; the suffix is unclear and deliberately not transcribed."
  }],
  "provenance": [
    { "field": "issueDate", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null },
    { "field": "classRange", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null },
    { "field": "schoolStart", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null, "note": "wording is 'after', not 'at or after'" },
    { "field": "orderNumber", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null, "note": "handwritten; only the prefix 406 is legible; suffix not recorded" },
    { "field": "effectiveTo", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null, "note": "explicitly not stated in the document" }
  ],
  "curation": { "enteredBy": "project owner (pre-verified brief)", "enteredAt": "2026-12-19T00:00:00Z",
                "reviewedBy": "project owner (pre-verified brief)", "reviewedAt": null, "method": "TRANSCRIBED_FROM_ORIGINAL" },
  "notes": "Timing restriction, NOT a closure order. No end date and no closing time are stated. Not related to FIXTURE_B by any relation."
}
```

Reading: a **timing restriction** ("classes must begin after 09:30"), with **no end date** and **no closing time** stated. It never says schools are closed, and `verdictEligible` is `true`, so `MATCH` is possible together with warnings `W_OPEN_ENDED_NO_END_DATE` and `W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE`.

### 8.1b FIXTURE B (REAL, pre-verified): Basic Education Officer order of 1 Jan 2023

```json
{
  "orderId": "lko-bsa-20230101-timing-01",
  "districtCode": "UP-LKO",
  "status": "ACTIVE",
  "evidenceTier": "ORIGINAL_FILE",
  "synthetic": false,
  "fixtureId": "FIXTURE_B",
  "titleEn": "Order regarding school timings, 01-01-2023",
  "issuer": { "authorityId": "BSA_LUCKNOW", "officerName": null },
  "issuingOfficeText": "Office of the Basic Education Officer, Lucknow",
  "orderNumber": "7544/2022-23",
  "orderNumberStatus": "FULL",
  "orderNumberPartial": null,
  "issueDate": "2023-01-01",
  "portalPublishedOn": null,
  "languages": [],
  "clauses": [{
    "clauseId": "c1",
    "instructionType": "REVISED_TIMING",
    "classRange": { "lo": 1, "hi": 8 },
    "schoolCategories": ["AIDED", "PRIVATE_RECOGNISED"],
    "schoolScopeWording": "Aided and recognised schools of all boards",
    "boards": { "coverage": "ALL_BOARDS", "list": [] },
    "effectiveFrom": "2023-01-02", "effectiveFromStatus": "STATED",
    "effectiveTo": "2023-01-10",   "effectiveToStatus": "STATED",
    "schoolStart": { "op": "AT", "time": "10:00" },
    "schoolEnd": { "op": "AT", "time": "14:00" },
    "statedReason": null,
    "conditions": null,
    "exceptions": [{
      "exceptionId": "e1", "subject": "WINTER_VACATION", "effect": "UNCHANGED",
      "schoolLabel": "PARISHADIYA", "mappedCategories": ["GOVERNMENT"],
      "text": "Winter vacations in parishadiya (council) schools remain unchanged."
    }],
    "sourceQuote": null
  }],
  "relations": [],
  "sources": [{
    "sourceId": "s1", "kind": "DISTRICT_PORTAL_DOCUMENT",
    "pageUrl": "https://lucknow.nic.in/document/dm-order-regarding-school-time/",
    "fileUrl": "https://cdn.s3waas.gov.in/s3310dcbbf4cce62f762a2aaa148d556bd/uploads/2023/01/2023010178.pdf",
    "listingTitle": null, "listingSection": null,
    "retrievedAt": null, "retrievedBy": null,
    "lastObservedOnOfficialSiteAt": null,
    "verification": { "method": "OWNER_PREVERIFIED_FIXTURE", "by": "project owner", "at": null },
    "fileKey": null, "sha256": null, "mimeType": "application/pdf", "pages": 1,
    "publiclyAccessible": true,
    "observationNotes": "One-page PDF. Effective range 2 to 10 Jan 2023 inclusive."
  }],
  "provenance": [
    { "field": "orderNumber", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null },
    { "field": "effectiveFrom", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null },
    { "field": "effectiveTo", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null, "note": "inclusive" },
    { "field": "schoolStart", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null },
    { "field": "schoolEnd", "basis": "OWNER_PREVERIFIED", "ocrConfidence": null }
  ],
  "curation": { "enteredBy": "project owner (pre-verified brief)", "enteredAt": "2026-12-19T00:00:00Z",
                "reviewedBy": "project owner (pre-verified brief)", "reviewedAt": null, "method": "TRANSCRIBED_FROM_ORIGINAL" },
  "notes": "Temporary timing change, NOT a general closure order. Historical (expired 2023-01-10). The mapping of 'aided and recognised' to AIDED + PRIVATE_RECOGNISED and of 'parishadiya' to GOVERNMENT is a curator reading; the order's own wording is stored in schoolScopeWording."
}
```

Reading: a **temporary timing change** for Classes 1 to 8 in aided and recognised schools, 2 to 10 Jan 2023 inclusive, 10:00 to 14:00. The parishadiya vacation note is an informational exception. It is not a closure and not a supersession target. Fixtures A and B concern different periods and have **no relation** between them.

### 8.2 SYNTHETIC: eligible order used by unit tests

```json
{
  "orderId": "syn-lko-dm-20261217-timing-01",
  "districtCode": "UP-LKO", "status": "ACTIVE",
  "evidenceTier": "ORIGINAL_FILE", "synthetic": true,
  "titleEn": "SYNTHETIC TEST ORDER - NOT A GOVERNMENT RECORD",
  "issuer": { "authorityId": "DM_LUCKNOW" },
  "orderNumber": "SYN/2026/001", "orderNumberStatus": "FULL", "issueDate": "2026-12-17",
  "languages": ["hi", "en"],
  "clauses": [{
    "clauseId": "c1", "instructionType": "REVISED_TIMING",
    "classRange": { "lo": 0, "hi": 12 }, "schoolCategories": ["ALL"],
    "effectiveFrom": "2026-12-18", "effectiveFromStatus": "STATED",
    "effectiveTo": null, "effectiveToStatus": "NOT_STATED",
    "schoolStart": { "op": "AFTER", "time": "09:30" }, "schoolEnd": null,
    "boards": { "coverage": "ALL_BOARDS", "list": [] },
    "sourceQuote": { "sourceId": "s1", "page": 1,
      "text": "सिंथेटिक परीक्षण पाठ: पूर्व-प्राथमिक से कक्षा 12 तक सभी विद्यालय प्रातः 9:30 बजे के बाद खुलेंगे" }
  }],
  "relations": [],
  "sources": [{ "sourceId": "s1", "kind": "OTHER_OFFICIAL", "pageUrl": "https://example.invalid/syn",
    "fileUrl": null, "retrievedAt": "2026-12-19T09:00:00Z", "retrievedBy": "test",
    "fileKey": "orders/syn-lko-dm-20261217-timing-01/s1.pdf",
    "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
    "publiclyAccessible": true }],
  "curation": { "enteredBy": "alice", "enteredAt": "2026-12-19T09:00:00Z",
                "reviewedBy": "bob", "reviewedAt": "2026-12-19T09:30:00Z",
                "method": "TRANSCRIBED_FROM_ORIGINAL" }
}
```

### 8.3 SYNTHETIC: relation expressing supersession of an older order

A relation recorded on the newer order. `CURATOR_INFERENCE` is used because no source we have states that the 2026 order cancels the 2025 one:

```json
{ "relationId": "r1", "type": "SUPERSEDES", "targetOrderId": "syn-lko-dm-20251217-timing-01",
  "scope": null, "basis": "CURATOR_INFERENCE", "evidenceQuote": null,
  "rationale": "Same authority, same instruction type (revised timing), overlapping scope (pre-primary to Class 12), both open-ended; the 2026 order belongs to the current winter season. Text of the 2026 order does not mention the 2025 order." }
```

### 8.4 SYNTHETIC: a completed verification (abridged)

```json
{
  "verificationId": "ver_SYNTHETICxxxxxxxxxxxx", "status": "COMPLETE",
  "query": { "districtCode": "UP-LKO", "classLevel": 3, "schoolCategory": "GOVERNMENT", "targetDate": "2026-12-19" },
  "result": {
    "verdict": "SUPERSEDED",
    "reasonCodes": ["SUPERSEDED_BY_CURATOR_POLICY"],
    "warnings": ["W_OPEN_ENDED_NO_END_DATE"],
    "matchedOrderId": "syn-lko-dm-20251217-timing-01",
    "successorOrderId": "syn-lko-dm-20261217-timing-01",
    "diffs": [],
    "trace": [
      { "ruleId": "A-2", "outcome": "PASS", "detail": "Same authority and issue date as indexed order" },
      { "ruleId": "C-1", "outcome": "PASS", "detail": "All compared fields equal" },
      { "ruleId": "R-3", "outcome": "PASS", "detail": "Clause shadowed by relation r1 from 2026-12-18" }
    ],
    "indexSnapshot": { "indexedAt": "2026-12-19T10:00:00Z", "orderCount": 3, "verdictEligibleCount": 2, "corpusRevision": "abc1234" }
  }
}
```

## 9. Access patterns

| # | Pattern | Operation | Key / index | Notes |
|---|---|---|---|---|
| P-1 | All orders for a district | `Query gsi1` where `gsi1pk = DISTRICT#UP-LKO` | gsi1 | Returns CURRENT items sorted by issue date |
| P-2 | Order lookup by date | P-1, then filter in code: `effectiveFrom ≤ date ≤ effectiveTo` per clause | in memory | Dataset ≤ ~50 orders |
| P-3 | Applicability filtering | P-1, then engine scope checks (class, category) | in memory | Pure function `findGoverningClauses` |
| P-4 | Supersession lookup | Build graph from `relations` of P-1 results | in memory | "Who supersedes X" = reverse edges |
| P-5 | Fetch one order | `GetItem ORDER#id / CURRENT` | primary | |
| P-6 | Order history | `Query pk = ORDER#id, sk begins_with REV#` | primary | |
| P-7 | Source retrieval | `sources[]` from P-5; presigned GET (5 min) on `corpus` key | S3 | Original file for side-by-side |
| P-8 | Create verification | `TransactWrite`: put `VER#`, put `IDEM#` (condition: not exists) | primary | Idempotent |
| P-9 | Poll status / fetch result | `GetItem VER#id / V` | primary | Eventually-consistent read is acceptable for status; **strongly consistent** for the final result read |
| P-10 | Verification history for a person | **Not supported** (no accounts). The browser keeps recent `verificationId`s in `localStorage` (convenience only) | — | Privacy by design |
| P-11 | Rate limit / daily cap | `UpdateItem ... ADD count :1` on `RL#`/`CAP#` | primary | Atomic counters |
| P-12 | Index freshness | `GetItem INDEX#UP-LKO / META` | primary | Shown as "last updated" |

## 10. Data lifecycle

| Topic | Rule |
|---|---|
| **Retention (user data)** | Upload file 1 day; OCR cache 7 days; verification item 7 days (TTL); idempotency 24 h; counters ≤ 3 days; upload ticket 2 days. DynamoDB TTL deletes lazily (up to ~48 h after expiry), so reads must check `expiresAt` and treat expired items as not found. |
| **Retention (official data)** | Orders and revisions are kept indefinitely; corpus bucket is versioned. |
| **Versioning** | Every change to an order writes a new immutable `REV#` item and updates `CURRENT` in a transaction. The old content is never overwritten. Results record `corpusRevision` and `indexedAt` so a past result is explainable even after the corpus changes. |
| **Updates** | Via `corpus:publish` or `admin-api` only; both validate (§4.4), compute `contentHash`, skip no-ops, write an audit record. |
| **Deletion** | Parents: `DELETE /v1/verifications/{id}` removes the item, the upload object and (if no other verification references it) nothing else, since the OCR cache is hash-keyed and expires in 7 days. Orders are **withdrawn**, not deleted (`status=WITHDRAWN`). Hard deletion of orders is manual with a recorded reason. |
| **Duplicate detection** | Uploads: SHA-256 of the file → OCR cache hit skips OCR (and any paid OCR call). Requests: `clientRequestId`. Orders: `contentHash` and the unique `orderId`; the validator also flags two orders with the same `(authority, issueDate, orderNumber)`. |
| **Historical records** | Expired orders stay `ACTIVE` with their `effectiveTo`; they are still matchable, so old forwards can be recognised as "in the index, but not in force on your date". |
| **Auditability** | `ops` audit items (actor IAM ARN, before/after hashes) + `REV#` items + git history of `corpus/`. |

## 11. Database security

| Principal | `orders` | `verifications` | `ops` | S3 `data` | S3 `corpus` |
|---|---|---|---|---|---|
| `public-api` role | `GetItem`, `Query` | `GetItem`, `PutItem`/`TransactWriteItems` (create), `DeleteItem` (own delete) | `UpdateItem` on counters; `GetItem` on `INDEX#` | `PutObject` not allowed (browser uses presigned POST signed by this role: needs `s3:PutObject` on `uploads/*` to sign), `GetObject`/`HeadObject`/`DeleteObject` on `uploads/*` | presigned `GetObject` (5 min) |
| `process` role | `GetItem`, `Query` | `GetItem`, `UpdateItem` | `GetItem` (`INDEX#`) | `Get/Delete uploads/*`, `Get/Put ocr/*` | none |
| `admin-api` role | `PutItem`, `TransactWriteItems`, `GetItem`, `Query` | `GetItem`, `UpdateItem` (reprocess) | `PutItem` (audit, `INDEX#`) | none | `PutObject`, `GetObject`, `HeadObject` |
| Operators (CLI/scripts) | via assumed role with same permissions as `admin-api` | — | audit write | — | write |
| Everyone else | no access | | | | |

Other controls: table encryption with AWS-owned keys (default), TLS-only access, no public endpoints, IAM conditions `dynamodb:LeadingKeys` restricting `public-api` to `VER#*`, `UPL#*`, `IDEM#*` on the verifications table and `ORDER#*`/`DISTRICT#*` read-only on the orders table. Administrative operations are **not routable** from the public edge (CloudFront blocks `/v1/admin/*`; API requires SigV4).

## 12. Migration path to PostgreSQL (only if triggered)

Triggers in [TECHNOLOGY_DECISIONS.md](TECHNOLOGY_DECISIONS.md) §8. Mapping: `orders` → `orders`, `order_clauses`, `order_relations`, `order_sources`, `order_revisions`; `verifications` → one table with JSONB result; `ops` → rate-limit table. The `OrderRepository` and `VerificationRepository` interfaces in `services/api/src/adapters` are the only code that would change; `@ksh/engine` consumes plain objects.

## Addendum: worker execution id on the verification item

`VER#<id>` carries `processing.lambdaRequestId`, set by **`ProcessFunction` itself from `context.awsRequestId`** in its first `UpdateItem` (status `QUEUED` → `PROCESSING`, condition `status = QUEUED`), so it is stored even if the run later times out or fails. The `public-api` function never writes this field. An asynchronous `Invoke` returns only an acknowledgement (HTTP 202 and its own request id); that value is **not stored and not shown**. A redelivered async event finds status ≠ `QUEUED`, does not overwrite the id, and exits (idempotent); if a later attempt does run, it appends to `processing.attempts[]` (`{lambdaRequestId, startedAt}`) instead of replacing the first.

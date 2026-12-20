# M3 review follow-ups: sample identity, human review, exceptions, district, calibration

> Status: written 19 Dec 2026 after the owner's M3 review; updated the same day after the owner's decisions. Section 1 records findings (the Fixture B question is resolved). Sections 3 and 4 are **implemented** (tests first; `engine-1.2.0` district, `engine-1.3.0` exceptions; the contract change is additive). Sections 2 and 5 remain **proposals**: nothing in them is implemented.

## 1. Real samples and corpus fixtures: identity

The owner supplied two images for local OCR testing. They are kept in `scripts/bench-ocr/samples/real/` (git-ignored, not redistributed). **No local PDF of either corpus fixture exists**: the corpus records only the official URLs, and `sources[].sha256` is `null` for both fixtures.

| | `circular1.png` | Fixture A (`lko-dm-20261217-timing-01`) |
|---|---|---|
| File | PNG 615 × 946, 144 dpi, SHA-256 `734d4a1e…b28ef4` | PDF at the recorded `fileUrl` (`…/uploads/2026/12/17975081113696.pdf`); no local copy, no hash recorded |
| Issuer | Letterhead and signature: जिलाधिकारी, लखनऊ | `DM_LUCKNOW`, "Office of the District Magistrate, Lucknow" |
| Reference | Handwritten, begins `406 /ओ0एस0डी0/…` | `PARTIAL`, `406` |
| Date | Handwritten `17-12-26` | `2026-12-17` |
| Instruction | प्री-प्राइमरी to 12, all schools of all boards, after 09:30 | Classes 0–12, `ALL`, `AFTER 09:30` |
| Conclusion | **Same order, by content.** The PNG is an image of the order (likely a screenshot or render), not the PDF, so its hash cannot be compared with the PDF. Byte-level identity is unproven. | |

| | `circular2.jpg` | Fixture B (`lko-bsa-20230101-timing-01`) |
|---|---|---|
| File | JPEG 700 × 1024, SHA-256 `c18d35e8…4817a` | PDF at the recorded `fileUrl` (`…/uploads/2023/01/2023010178.pdf`); no local copy, no hash recorded |
| Issuer | Letterhead and signature: जिलाधिकारी, लखनऊ (District Magistrate) | `BSA_LUCKNOW`, "Office of the Basic Education Officer, Lucknow" |
| Reference | Handwritten, `20 /ओ0एस0डी0/2024` | `7544/2022-23` (`FULL`) |
| Date | Handwritten `10-01-2024`; heading "(11 जनवरी से 13 जनवरी, 2024 तक)" | `2023-01-01` |
| Instructions | (1) holiday for classes up to 8 in government, non-government and private schools until 13.01.2024; (2) classes 9–12 only between 10:00 and 15:00; cold-weather arrangements; council-school vacation unchanged; one named school permitted to hold classes on 11.01.2024 (copy-list item 5) | Classes 1–8, aided and recognised, 2–10 Jan 2023, 10:00–14:00; council-school winter vacation unchanged |
| Official listing / file URL | **Not known.** No URL was supplied with the image. | Listing `…/document/dm-order-regarding-school-time/`, file above |
| Conclusion | **A different order.** It is in no corpus record and must not be compared with Fixture B. | |

What was and was not compared:

- Nothing in the repository ever equated `circular2.jpg` with Fixture B. The status file described it as "DM, 10-01-2024, not in corpus" from the first OCR run. The synthetic test images `tests/m3/assets/fixture-b.*.png` render Fixture B's *reconstructed text*. They are unrelated to `circular2.jpg`.
- The real-sample test ran every image through `verify()` with the test index (Fixtures A and B). For `circular2.jpg` that was a lookup against the whole index, not a deliberate comparison. As of this review it runs against an **empty index**, so it is never matched with Fixture B or any other saved order.
- No fixture fact was changed.

**Fixture B provenance question: resolved by the owner (19 Dec 2026).** The recorded listing URL slug is `dm-order-regarding-school-time`, but the fixture's issuer is the BSA. The owner inspected the original Fixture B PDF: its letterhead and signature confirm the issuer is the Basic Education Officer, Lucknow. Fixture B stays unchanged. A portal URL slug is never issuer evidence: the issuer comes from the order's letterhead and signature (official side: the curated `issuer`; upload side: the extractor, 5.3). The repository still holds no copy of the PDF, and `sourceDocumentChecked` stays as recorded; changing it is a curation step for the owner.

**If `circular2.jpg` is to become a corpus order:** the owner records its official listing and file URL, the hash of the original file, and the printed facts from the original, through the normal curation path. A reading of the JPEG by OCR is never a source for corpus facts.

## 2. Handwritten fields and the human-review workflow (implemented in M4)

**Status (19 Dec 2026):** implemented on `m4-backend` as BACKEND 6.11 (rules H-0..H-2), backend only; the correction UI is M6, with the evidence panel and order detail (owner decision, 19 Dec 2026; it was M5). Differences from the proposal below:
- the origin is not a property on each extracted field. The OCR `extraction` stays as read. Typed values live in `review.corrections` (`origin: USER_ENTERED`), and the review view shows the three origins side by side;
- there are new codes `REVIEW_USER_ENTRY_CONFLICT`, `REVIEW_USER_ENTRY_UNCONFIRMED` and `W_USER_ENTERED_VALUE_USED`; the verdict set is unchanged;
- entries go to `POST /v1/verifications/{id}/corrections`, not a re-verification request body.


Current behaviour, unchanged: handwritten reference numbers and dates are not read. A number with an unreadable part is `PARTIAL` (N-10). An unreadable date is `ABSENT`. The engine returns `REVIEW_REQUIRED` (`REVIEW_MISSING_ISSUE_DATE`). No handwriting model is proposed.

Proposed design for a later milestone:

1. **Three origins, never merged.** Every material field carries an `origin`:
   - `OCR_EXTRACTED`: read from the upload, with a quote and line evidence;
   - `USER_ENTERED`: typed by the person, with no document evidence;
   - `SOURCE_VERIFIED`: taken from an official order in the curated index, which has its own provenance.

   They are stored side by side. A user entry never overwrites an OCR value; the OCR value, even `ABSENT`, is kept.
2. **What a user entry may do.** It may *look up* a candidate official order, for example "find DM Lucknow orders dated 17.12.2026". It may not:
   - make a document authentic;
   - stand in for printed content;
   - turn an unreadable instruction into a readable one.
3. **When a definite verdict is allowed.** Only when the candidate official order is in the source-verified index **and** every material field that was *read from the upload* agrees with it. The user-entered anchor only selects which order to compare against.
4. **Conflicts.** If a user entry contradicts a readable OCR value (typed `18.12.2026`, printed `17.12.2026`), the result is `REVIEW_REQUIRED`, and the user entry is not used.
5. **Disclosure.** The result names every user-entered value used, in the response and on screen ("You entered the date 17.12.2026; we could not read it from your image"). It never says the notice was confirmed genuine on the strength of an entry.
6. **Audit.** User entries are stored in the verification record with `origin: USER_ENTERED` and are covered by the existing retention rules.

**Kept as a requirement (owner, 19 Dec 2026):** the three origins stay distinct in every later design. Nothing implemented so far merges them:
- extracted fields, including the new `exceptions`, are all `OCR_EXTRACTED` (`parsedBy: RULES`, with quote and `lineIds`);
- official facts come only from the curated index (`SOURCE_VERIFIED`);
- there is no user-entry path yet, so no value is `USER_ENTERED`.

Contract impact, if approved:
- a new optional request body for re-verification with user entries;
- an `origin` property on extracted fields (additive, default `OCR_EXTRACTED`);
- a new warning or reason code for user-supplied anchors.

Whether to add codes or reuse existing ones is the owner's call. The engine's verdict set stays unchanged.

## 3. Structured `exceptions` in `ExtractedDocument` (contract C12; implemented, `engine-1.3.0`)

**Before:** the extractor recognised a one-school permission (and any sentence in the distribution list) and kept it out of `instructions`, but `ExtractedDocument` had no field for it, so the recognised exception was silently discarded. **Now** it is returned and used.

### Shape (additive and optional)

```ts
ExtractedDocument.exceptions?: ExtractedException[]   // absent = extraction made before engine-1.3.0; [] = none found

ExtractedException = {
  exceptionId: string,                       // "x1", "x2", … in document order
  kind: 'NAMED_SCHOOL_PERMISSION'            // "प्राचार्य, X स्कूल को … अनुमति दी जाती है"
      | 'CATEGORY_UNCHANGED'                 // "परिषदीय विद्यालयों में … अवकाश यथावत रहेगा"
      | 'NOT_COVERED',                       // "यह आदेश सहायता प्राप्त विद्यालयों पर लागू नहीं होगा"
  text: string,                              // display text of the whole sentence, as read
  page: number | null,
  lineIds: string[],                         // every OCR line the sentence came from
  inDistributionList: boolean,               // found after the copy-list marker
  holder: ExtractedField<string>,            // the entity, as printed; never normalised to an id
  openEndedScope: boolean,                   // "अन्य", "आदि", "etc.": the set of schools is not closed
  scope: { classRange: ExtractedField<ClassRange>, schoolCategories: ExtractedField<SchoolCategoryList> },
  conditions: {
    effectiveFrom: ExtractedField<DateOnly>, effectiveTo: ExtractedField<DateOnly>,
    schoolStart: ExtractedField<TimeConstraint>, schoolEnd: ExtractedField<TimeConstraint>,
  },
}
```

Changes from the proposal:
- `OTHER` is not a kind: nothing emits it, and an enum value can be added later (additively) when something does;
- `relatesToInstruction` is dropped: it cannot be derived reliably, and E-1 does not need it;
- `openEndedScope` is added, because open wording must block resolution by category.

### Semantics (owner decision, 19 Dec 2026)

- **Never discarded.** Exceptions are extracted wherever they are, the distribution list included. They are in the shared zod schema, so G-4's re-parse keeps them. Grounding clones the rules output, so they pass through it unchanged.
- **A sentence is either an instruction or an exception**, never both. "शेष निर्देश यथावत रहेंगे" (no category) is neither.
- **The base document-match verdict is not changed by extraction alone.** Rule E-1 is consulted only when the outcome would be `MATCH`. `CONFLICT`, `SUPERSEDED`, `UNVERIFIED` and `NOT_APPLICABLE` are unaffected: the upload either differs from the saved order, or the saved order does not govern the selection anyway.
- **A material exception influences applicability.** An exception is *resolved* only when its own words exclude the parent's selection. Each word used must be read `FOUND`, with OCR confidence at or above the G-3 minimum. It excludes the selection when:
  - its dates exclude the target date;
  - its class range excludes the class;
  - for a category exception with closed wording and a known school type: its categories exclude the type.
- **A named school is never resolved by category**, because the parent's school is unknown.
- **If unresolved, review.** Any unresolved exception gives `REVIEW_REQUIRED` with the new reason code `REVIEW_EXCEPTION_UNRESOLVED`. The exception's OCR lines and text are evidence, and `matchedOrderId` is kept, so the parent sees which order matched and what may except them.
- **OCR never makes a definite applicability call.** An exception never produces `NOT_APPLICABLE` (or any other definite verdict) on the strength of OCR: the most it can do is ask for review.
- **Official side unchanged.** Curated `ClauseException`s remain informational notes (R-7). E-1 does not match upload exceptions to curated ones.

Representative cases (tests):
- `tests/m3/exceptions-engine.test.ts`, end to end:
  - a named-school permission covering the parent's date and class → review;
  - the same with no date or class → review;
  - on another date, or for other classes → MATCH unchanged;
  - a category word in the named school's sentence → still review;
  - a date read below the confidence minimum → review;
  - government schools unchanged: government parent → review; aided parent → MATCH;
  - open-ended wording → review;
  - a differing time stays CONFLICT.
- `packages/engine/src/extract-rules/exceptions.test.ts`: extraction evidence, the English forms, Fixture B's wording, dates, negatives, and the zod round trip with and without the field.

### Compatibility

| Layer | Effect |
|---|---|
| zod `ExtractedDocument` (shared) | `exceptions: z.array(ExtractedException).optional()`. Older extractions without it still parse, and the field stays absent |
| OpenAPI | New `ExtractedException` schema; optional `ExtractedDocument.exceptions`; new `ReasonCode` value `REVIEW_EXCEPTION_UNRESOLVED`. API_SPECIFICATION regenerated |
| Clients | Additive. A client that ignores unknown properties is unaffected by the field. A client that switches exhaustively on `reasonCodes` must handle the new code; every `REVIEW_*` code already means `REVIEW_REQUIRED`, and the verdict set is unchanged |
| DATABASE_SCHEMA `verifications.extraction` | Optional embedded key. No migration; `schemaVersion` stays `"1"` |
| Stored results | A result made before `engine-1.3.0` was computed without E-1. `engineVersion` on every result says which rules produced it |
| Fixtures and golden tests | No fixture changed. `parishadiya` was added to the government category words, so Fixture B's English text yields a `CATEGORY_UNCHANGED` exception for government schools. Fixture B's golden verdicts are unchanged: an aided query resolves the exception by category, and a government query was already `NOT_APPLICABLE_SCHOOL_CATEGORY` |
| Contract tests | K-01 covers `ExtractedException.kind`; K-02 covers the new reason code in BACKEND 6.9 |

## 4. District provenance (implemented, tests first)

The finding:
- `parseDistrict` read the whole OCR text, including web addresses and e-mails;
- on `circular2.jpg` the district evidence was `luckn` from `www.lucknow.nic.in` (the span was also truncated to five characters);
- a URL says where a copy is published, not which district the order governs;
- a Lucknow-only URL could have made another district's order look like Lucknow's (rule S-1), or made a Kanpur order AMBIGUOUS.

The fix:
- web-address and e-mail tokens are masked before district matching (same length, so evidence offsets stay valid);
- this includes the forms OCR made of them on the real orders (`hitpi//lucknow-nic-in`, `www. lucknow.nic.n`);
- the evidence span is the whole matched word.

Tests (`packages/engine/src/extract-rules/district.test.ts`): 7 failed before the fix and passed after; one guard passed before and after.

Separation of the two kinds of information:
- **Official side (unchanged; already separate):** a corpus order's jurisdiction is the curated `districtCode`; where it was published is `sources[].pageUrl` / `fileUrl`. Nothing derives one from the other.
- **Upload side:** `districtMentioned` comes only from the order's own words.

### Jurisdiction (owner decision, 19 Dec 2026; implemented, tests first, `engine-1.2.0`)

A district named only in the distribution (`प्रतिलिपि`) list must not establish the order's jurisdiction. The district is read from:
- the issuing-office heading (letterhead);
- the operative text, including an explicit jurisdiction statement ("जनपद लखनऊ के समस्त विद्यालयों");
- signature lines, including one after the distribution list.

Masked before matching (same length, so evidence offsets stay valid):
- every line from the distribution marker onwards, except signature lines;
- an office the order is addressed to, from the office title to `को`/`for` (`जिला विद्यालय निरीक्षक, कानपुर को सूचनार्थ`).

If two districts remain, the field is `AMBIGUOUS` and the engine returns `REVIEW_REQUIRED` (`REVIEW_AMBIGUOUS_FIELD`, S-2). The district is never guessed from which mention looks more prominent.

Tests: 9 extractor cases in `district.test.ts` (7 failed before the change; 2 guards passed before and after) and 2 end-to-end cases in `tests/m3/real-style-engine.test.ts` (Lucknow order with Kanpur offices in the copy list stays MATCH, failed before; two districts in the operative text give `REVIEW_AMBIGUOUS_FIELD`).

Remaining (not changed):
- a document whose only district mention is in the copy list now gives `ABSENT` (S-3, informational, as for any order that states no district). A definite verdict still needs the upload to match a corpus order, whose own `districtCode` is curated, so this cannot produce a MATCH for the wrong district;
- an addressee that is not one of the three known office titles (for example "प्रधानाचार्य, X, कानपुर को") is not recognised as addressed; a district in it still counts, which can only make the field `AMBIGUOUS` (review), never a different `FOUND`, when the heading names Lucknow.

## 5. Calibration plan

Goal: set `OCR_MEAN_MIN_TESSERACT` and `OCR_FIELD_MIN_TESSERACT`, and re-check the `eng+hin` order, on evidence. The thresholds stay provisional until this is done. Two samples are not calibration.

**Sample set** (collected by the owner from official portals and real circulation; stored git-ignored; never committed):

| Stratum | Minimum |
|---|---|
| Issuing office | DM Lucknow, BSA Lucknow, DIOS Lucknow, plus at least two other districts' DM/BSA orders (negative district cases) |
| Form | Digital PDFs with a text layer; scanned PDFs; phone photos (straight, angled, shadowed); WhatsApp-forwarded images (recompressed, low resolution) |
| Language | Hindi only; English only; mixed Hindi–English |
| Content | Closures, timing changes, online permission, a cancellation or supersession, an order with exceptions, an order with handwritten reference or date |
| Size | **At least 30 documents**, with at least 10 photos and 5 scans, before any threshold is frozen; a held-out third not used for tuning |

**Ground truth:**
- one `truth.json` per document, written by a person from the original (not from OCR);
- it covers issuer, reference (or `PARTIAL`), issue date (or unreadable), district, and each instruction's class range, categories, dates and times, plus exceptions;
- it records the source URL and the original file's SHA-256.

**Measured per document and per field:**
- printed-digit accuracy on material fields;
- the field status that results (FOUND, AMBIGUOUS or ABSENT);
- the engine verdict against the appropriate index (the matching corpus order, or an empty index).

**Acceptance rules:**
1. **Zero false definite verdicts** (a wrong MATCH, CONFLICT, SUPERSEDED or NOT_APPLICABLE) on the held-out set. This is the hard requirement.
2. Thresholds are the lowest values that keep rule 1 on the tuning set, and are then confirmed on the held-out set.
3. Report the REVIEW rate per stratum. A high REVIEW rate is acceptable; a wrong definite answer is not.
4. Compare `eng+hin` with `hin+eng` on the same set and keep the better order under rule 1.

**Tooling** (to build when approved, local only): `scripts/bench-ocr/run.ts` reads the samples and truth files, runs the existing pipeline, and writes a git-ignored report. The aggregated metrics, which contain no document text, go into IMPLEMENTATION_STATUS.

**Engine changes:** none planned. Another OCR engine or a handwriting model is considered only if this plan shows the current pipeline cannot meet rule 1 with a usable REVIEW rate. That decision goes back to the owner with the evidence.

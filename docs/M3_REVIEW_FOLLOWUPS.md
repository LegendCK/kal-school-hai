# M3 review follow-ups: sample identity, human review, exceptions, district, calibration

> Status: written 19 Dec 2026 after the owner's M3 review. Section 1 records findings. Section 4 describes a fix that is implemented (tests first). Sections 2, 3 and 5 are **proposals pending owner approval**: nothing in them is implemented, and no contract has changed.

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

**Open provenance question (Fixture B, not caused by M3):** the recorded listing URL slug is `dm-order-regarding-school-time`, but the fixture's issuer is the BSA. A portal often files a letter under a generic or DM-titled listing, so this may be harmless. It cannot be settled here: the original PDF is not held locally and `sourceDocumentChecked` is `false`. **Owner action:** open the recorded `fileUrl` and confirm the letterhead. The fixture stays unchanged until then.

**If `circular2.jpg` is to become a corpus order:** the owner records its official listing and file URL, the hash of the original file, and the printed facts from the original, through the normal curation path. A reading of the JPEG by OCR is never a source for corpus facts.

## 2. Handwritten fields and the human-review workflow (proposal)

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

Contract impact, if approved:
- a new optional request body for re-verification with user entries;
- an `origin` property on extracted fields (additive, default `OCR_EXTRACTED`);
- a new warning or reason code for user-supplied anchors.

Whether to add codes or reuse existing ones is the owner's call. The engine's verdict set stays unchanged.

## 3. Optional structured `exceptions` in `ExtractedDocument` (proposal, contract C12)

**Today:** the extractor recognises a one-school permission or exemption (and any sentence in the distribution list) and keeps it out of `instructions`. `ExtractedDocument` has no field for it, so **the recognised exception is not returned**. That is a silent discard. This proposal fixes it.

### Shape (additive and optional)

```ts
ExtractedDocument.exceptions?: ExtractedException[]   // absent = not extracted (older records); [] = none found

ExtractedException = {
  exceptionId: string,                       // "x1", "x2", … in document order
  kind: 'NAMED_SCHOOL_PERMISSION'            // "प्राचार्य, X स्कूल को … अनुमति दी जाती है"
      | 'CATEGORY_UNCHANGED'                 // "परिषदीय विद्यालयों में … अवकाश यथावत रहेगा"
      | 'NOT_COVERED'                        // "जिन विद्यालयों में … घोषित नहीं है"
      | 'OTHER',
  text: string,                              // display text of the whole sentence, unmodified
  page: number | null,
  lineIds: string[],                         // every OCR line the sentence came from
  inDistributionList: boolean,               // found after the copy-list marker
  holder: ExtractedField<string>,            // "प्राचार्य, लखनऊ पब्लिक स्कूल" as printed; never normalised to an id
  scope: {
    classRange: ExtractedField<ClassRange>,
    schoolCategories: ExtractedField<SchoolCategoryList>,
  },
  conditions: {
    effectiveFrom: ExtractedField<DateOnly>,
    effectiveTo: ExtractedField<DateOnly>,
    schoolStart: ExtractedField<TimeConstraint>,
    schoolEnd: ExtractedField<TimeConstraint>,
  },
  relatesToInstruction: number | null,       // index into instructions when the sentence names one, else null
}
```

Every sub-field uses the existing `ExtractedField<T>` (status, value, candidates, quote, page, lineIds, confidence). Evidence rules are therefore the same as for instructions.

### Rules

- Exceptions **never change the verdict** in the first version: the engine ignores them, and the result lists them as notes beside the official order's own `ClauseException`s. Mapping them to verdict logic is a separate, later decision.
- A sentence is either an instruction or an exception, never both. Anything the extractor recognises as an exception must appear in `exceptions`: nothing recognised is dropped.
- The quote is never rewritten. A holder name is shown as printed and is not matched against any school list.

### Compatibility

| Layer | Effect |
|---|---|
| zod `ExtractedDocument` (shared) | Add `exceptions: z.array(ExtractedException).optional()`. **Required:** `z.object` strips unknown keys and `verify()` re-parses the extraction at gate G-4, so the field has to be in the shared schema or it is silently dropped |
| OpenAPI `ExtractedDocument` | Add an optional property. The schema has no `additionalProperties: false`, so existing clients that ignore unknown properties are unaffected. API_SPECIFICATION is regenerated |
| DATABASE_SCHEMA `verifications.extraction` | Embedded JSON gains an optional key. No migration: old records simply lack it. `schemaVersion` stays `"1"` (additive) |
| Grounding (`engine/ground`) | Rules-only today. If the LLM locator is ever enabled, exception quotes must pass the same quote-in-OCR check as other fields |
| `engineVersion` | Minor bump when implemented (rule change), per BACKEND 6.1 |
| Contract tests | K-01-style enum checks for `kind`; a round-trip test that a parsed extraction keeps `exceptions` |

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

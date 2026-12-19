# M3-0: Multi-page PDF reading design

> Status: **direction approved by the owner (19 Dec 2026)**: every page is read, PDF.js runs in the browser, embedded text is used page by page where it passes deterministic quality checks, and Tesseract.js (`hin+eng`) reads the remaining pages. This document records the design and every contract it touches **before** implementation. Parts marked *M4* or *M5* are implemented in those milestones; M3 implements the local, contract-neutral reading modules and the additive OCR metadata (section 6).
>
> Unchanged: the M1 verification engine and verdict semantics, the deterministic engine as the only decider, the M1 exceptions. Not used: PaddleOCR, Textract, Bedrock, any custom OCR training.

## 1. Goals and non-goals

| Goal | Meaning |
|---|---|
| Every page | A multi-page notice is read completely; nothing is silently ignored. A page that cannot be read makes the whole document `REVIEW_REQUIRED` (section 5) |
| Embedded text first | A page whose PDF text layer passes the quality checks (section 3) is used as is; its lines carry no OCR confidence |
| OCR for the rest | Pages with unusable text (scans, legacy non-Unicode Hindi fonts, broken glyph mapping) are rendered and read with Tesseract.js `hin+eng` |
| Evidence | The original PDF and page-level evidence (source, quality report, render hash, line boxes) are kept for the life of the verification |
| Untrusted input | All extracted text is evidence for the engine, never an instruction and never a verdict |
| Limits | File size, page count, render size and pixel limits apply to the **whole document** before any OCR (section 4) |

Non-goals: layout analysis, tables, handwriting recognition, multi-document uploads, any server-side page rendering.

## 2. Flow

```mermaid
flowchart TB
  U[Parent picks a PDF or image] --> L{Browser: type, size, page count within limits?}
  L -- no --> X[Blocked in the browser with a plain message]
  L -- yes --> P[Browser: PDF.js reads every page]
  P --> Q{Per page: text layer passes the quality checks?}
  Q -- yes --> T[Page needs no render]
  Q -- no --> R[Render the page to PNG at a fixed scale]
  T --> UP[Upload: original PDF + PNG renders + manifest]
  R --> UP
  UP --> W[Worker: re-extracts every page's text from the original with the same PDF.js version and the same checks]
  W --> D{Per page}
  D -- text usable --> TL[Lines from the text layer, confidence null]
  D -- needs OCR, render present --> OC[Tesseract.js eng+hin on the render]
  D -- needs OCR, render missing --> M[Coverage gap]
  TL --> A[Assemble one OcrDocument with page-level evidence]
  OC --> A
  M --> RV[Whole document REVIEW_REQUIRED, REVIEW_UNREADABLE_DOCUMENT]
  A --> E[Existing extractor, grounding and M1 engine, unchanged]
```

* **The browser decides only what to render.** The worker repeats the text extraction and the quality checks on the original PDF and uses **its own** result, so text sent by a modified client is never trusted. Both sides use the same pure check code (`@ksh/shared`) and the same `pdfjs-dist` version.
* Images (JPEG/PNG) are a one-page document: always OCR, no text layer.
* The worker never renders PDFs (no canvas in Lambda); it only reads text, which `pdfjs-dist` does without rendering.

## 3. Text-layer quality checks (deterministic)

Implemented once in `packages/shared/src/text-quality.ts`, used by the browser (M5) and the worker. Input: the page's text joined from its lines. Output: `{usable, reasons[], stats}`. A page is usable only if **no** rule fires:

| Rule | Fires when | Why |
|---|---|---|
| `TOO_LITTLE_TEXT` | fewer than 40 non-space characters | Scanned page, or only a page number |
| `UNMAPPED_GLYPHS` | U+FFFD or private-use code points (U+E000–U+F8FF) are more than 1% of characters | Fonts without a Unicode mapping |
| `BROKEN_DEVANAGARI_ORDER` | more than 5% of Devanagari words start with a dependent vowel sign or virama | Visual-order glyph extraction ("ि" before its consonant) |
| `LIKELY_LEGACY_FONT` | Latin letters dominate **and** (fewer than 5% of words are common English/notice words, or "odd" symbols such as `{ } ~ \` | ^ ;` exceed 3% of characters) | Legacy Hindi fonts (e.g. Kruti Dev) store Hindi as Latin bytes, which look like gibberish such as `ftykf/kdkjh` |
| `NO_LETTERS` | no Devanagari or Latin letters | Symbols or digits only |

Thresholds are provisional and calibrated on the owner's real samples (M3-7). A false "usable" is the dangerous direction, so every rule is conservative: when in doubt the page goes to OCR.

## 4. Limits across the whole document

Checked in the browser before upload (fast feedback) and **again by the API and the worker** (authoritative), before any OCR call. All values are configuration; defaults are provisional until the M3-7 calibration and the M0.5b Lambda timing.

| Limit | Default | Applies to |
|---|---|---|
| Original file size | 8 MiB (`MAX_UPLOAD_BYTES`, unchanged) | PDF or image |
| Pages per document | **10** (`MAX_PAGES`; was 1) | Counted by PDF.js in the browser and recounted by the worker |
| Pages needing OCR | 10 (`MAX_OCR_PAGES`) | Bounds Tesseract time: about 1 s per page locally (synthetic run); Lambda time unmeasured |
| One render | ≤ 4 MiB PNG, ≤ 12 megapixels, shorter side ≥ 600 px, longer side ≤ 10,000 px | Each rendered page and each uploaded image |
| All renders together | ≤ 24 MiB (`MAX_RENDER_BYTES_TOTAL`) | Sum of PNGs in one upload |
| Render scale | `min(2.0, 2000 / longest side in PDF points)` | Deterministic, so browser and evidence agree |

A document over any limit is rejected before upload (browser) or fails with `TOO_MANY_PAGES` / `UNSUPPORTED_FILE` (server); existing codes, no new ones.

## 5. Coverage rule (pipeline, not engine)

Every page must end as `TEXT_LAYER` or `OCR`. If any page is missing (render absent, render unreadable, PDF.js error on that page), the worker does **not** call the engine on a partial document: it records the result as `REVIEW_REQUIRED` with the existing reason `REVIEW_UNREADABLE_DOCUMENT` and names the page. A cancellation on an unread page can therefore never be skipped silently. The engine and its gates are unchanged.

## 6. Contracts affected

| # | Contract | Change | Milestone | Kind |
|---|---|---|---|---|
| C1 | `OcrProviderId` enum (zod, OpenAPI, DATABASE §7) | Add `pdf-text` | M3 | Additive enum value |
| C2 | `OcrDocument.pages[]` | Optional `source: TEXT_LAYER \| OCR` and optional `quality: {usable, reasons[]}`; `renderSha256` optional | M3 | Additive, optional |
| C3 | `OcrDocument` document-level rules | `provider` = `tesseract` if **any** page was OCR'd, else `pdf-text`. `meanConfidence` = character-weighted mean over **OCR lines only**, `null` when there are none. Text-layer lines have `confidence: null` | M3 | Semantics of existing fields |
| C4 | Engine gates (no code change) | G-2 uses `meanConfidence` over OCR pages; G-3 skips fields whose lines include a text-layer line (null confidence), which the engine already does. `pdf-text` has no G-2/G-3 thresholds, so they report SKIP | — | None |
| C5 | `POST /v1/uploads` | From one object to a set: `{original: {mimeType, sizeBytes, sha256, pageCount}, renders: [{page, sizeBytes, sha256, widthPx, heightPx}]}` → one presigned POST per object; keys `uploads/<id>/original.<ext>` and `uploads/<id>/p<page>.png` | M4 | Breaking (API not built yet) |
| C6 | Config | `MAX_PAGES` default 1 → 10; new `MAX_OCR_PAGES`, `MAX_RENDER_BYTES_TOTAL`, `MAX_PAGE_PIXELS` | M4 | Defaults |
| C7 | TD-19 | Reversed in one respect: the worker **reads** PDF text with `pdfjs-dist` (no rendering, no font loading, no XFA, no worker fetches, size and time limits; pdf.js 6 no longer compiles fonts with eval, so the old `isEvalSupported` switch no longer exists). `pdf-lib` stays only for the optional Textract path | M3 (module), M4 (worker) | Decision |
| C8 | Frontend J-2 | Multi-page PDFs accepted up to the limits; per-page progress; "Please upload only the page with the order" removed | M5 | UX |
| C9 | CS-09 | "Page cap enforced before any provider call" now covers the whole document and the OCR page count | M3 (checker), M4 (wiring) | Test |
| C10 | Retention and cache | Original and renders live under `uploads/<id>/` and are deleted with the upload (existing 1-day lifecycle). OCR cache key = SHA-256 of the original + reader versions | M4 | Storage layout |
| C11 | Endpoint 9 `GET …/ocr` | Shows `source` and quality per page | M4/M5 | Additive |

## 7. What M3 implements (local only)

| Module | Where | Contract |
|---|---|---|
| Text-quality checks | `packages/shared/src/text-quality.ts` | none |
| PDF text items → ordered lines with boxes | `packages/shared/src/pdf-lines.ts` | none |
| Whole-document limits | `packages/shared/src/document-limits.ts` | none (values per C6, wired in M4) |
| Node PDF text reader (`pdfjs-dist` 6.5.438, legacy build) | `services/api/src/document/pdf-text.ts` | C7 |
| Image header reader (PNG/JPEG size) | `services/api/src/document/image-header.ts` | none |
| Tesseract page reader (`tesseract.js` 7.0.0, bundled `hin`/`eng`, no network) and `TesseractProvider` | `services/api/src/adapters/ocr/tesseract.ts` | none |
| Page assembly + coverage rule → `OcrDocument` | `services/api/src/document/assemble.ts` | C1–C3 |

## 8. Tests

| Area | Local test |
|---|---|
| Quality checks | Unicode Hindi, English, mixed pages pass; legacy-font gibberish, visual-order matras, replacement/private-use glyphs, short pages fail with the named reason; determinism (same input, same output) |
| Line building | Items on one baseline join in x order; lines ordered top to bottom; ids `p<page>-l<nn>`; boxes normalised to 0–1 |
| Limits | Each limit and its boundary; totals across pages; OCR page count; render scale |
| PDF reader | A generated multi-page PDF: per-page text and lines, page count, an empty page reported as needing OCR |
| Tesseract | Bundled `hin`/`eng` data loads from disk; synthetic English and Hindi pages are read with every digit exact; the engine gives the same verdict as for the reconstructed text, or fails safe to REVIEW (section 10) |
| Assembly | All-text → `pdf-text`, confidence null; mixed → `tesseract`, mean over OCR lines only; missing page → coverage gap; output validates against `OcrDocument`; the M1 engine gives the same verdict for the same text whether it came from the text layer or from fixture OCR |
| Safety | No live AWS (T1 preload) |

Real-document quality (Hindi photos, scans, the two Lucknow PDFs) needs the owner's samples: M3-7 calibration, not claimed before.

## 9. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Legacy-font text judged usable | Wrong text with no OCR confidence to gate it | Conservative rules; calibration on real PDFs; the engine still needs anchors and fields to match an official order |
| Browser and worker disagree on a page | Worker needs OCR but no render exists | Coverage rule → REVIEW; same pinned PDF.js and shared checks |
| Large documents | OCR time and Lambda cost | Whole-document limits; reserved concurrency; Lambda timing unmeasured (M0.5b) |
| PDF parsing in the worker | Untrusted bytes | Text only, no eval, no fonts, size and time limits; failure → REVIEW |
| Hindi OCR quality | More REVIEW results | By design; measured in M3-7 |
| Mixed-source fields | G-3 skips a field that spans text-layer and OCR lines | Documented; G-2 still gates the OCR pages |
| `pdf-text` lines have no confidence | G-2/G-3 report SKIP for all-text documents | Correct: there is no OCR uncertainty; the quality checks are the gate |
| Stuck OCR worker | Worker never returns | Start-up and per-page timeouts (60 s each, provisional); a timeout is `OCR_FAILED` → coverage gap → REVIEW |

## 10. Findings from the M3 implementation (19 Dec 2026)

Measured locally on synthetic images of the reconstructed fixture text (`tests/m3/assets`, clean renders, not scans):

| Order | Fixture B Hindi | Fixture A Hindi | Fixture B English |
|---|---|---|---|
| `hin+eng` (Hindi primary) | mean 83; `01.01.2023` → `0.07.2023`, `10.01.2023` → `70.07.2023`, class `1` → `।` | mean 90; `17.12.2026` → `7.2.2026`; **`कक्षा 12` → `कक्षा 2` at line confidence 67** | mean 87; dates and times lose their `1`s |
| `eng+hin` (English primary) | mean 92; every digit exact | mean 93; every digit exact | mean 95; every digit exact |

1. **Language order: `eng+hin`.** Both orders load the same `hin` and `eng` data; the first language is Tesseract's primary model, and the Hindi model misreads the Latin digits notices use for dates, times and classes. The class-12 misread at confidence 67 would pass the provisional field gate (`OCR_FIELD_MIN_TESSERACT` = 60), so this is a safety matter, not only accuracy. English primary was as good or better on Hindi text too. **Confirmed by the owner (19 Dec 2026)** as the default, configurable through `TESSERACT_LANGS`. This rests on two real circulars and three synthetic pages: it is not a claim that the order is better in general, and it is re-evaluated in the broader calibration (M3-7).
2. **tesseract.js 7.0.0 cannot take language data as bytes.** It loads `{code, data}` objects but then passes `data` as the language name at init, and the worker hangs. The reader instead copies the two bundled files into a private temporary folder (`mkdtemp`, removed on close) and passes it as a local `langPath`; nothing is downloaded and no cache is written.
3. **Roman numerals in sans-serif fonts.** "Classes I to VIII" is read as "Classes | to VIII" (capital I is a plain bar). Text is never rewritten (it is evidence), so the extractor finds no class range and the engine returns REVIEW_REQUIRED / `REVIEW_MISSING_INSTRUCTION`: safe, but a lost answer. Calibration will show whether real notices hit this; any fix belongs in a reviewed extractor change, not in OCR.
4. **Real circulars:** the owner's two official DM orders (kept out of git) confirm finding 1 and show three more gaps: handwritten reference numbers and dates are not read, OCR drops `:` and `.` inside times and dates, and the M1 rule extractor finds no instruction in the real wording. Both end in REVIEW_REQUIRED (safe, but no answer). The owner then approved extractor changes for real wording and issuer identification (BACKEND 5.2–5.3); after them, both circulars' printed instructions and issuer are recognised and only the handwritten date and number remain unknown. Details: IMPLEMENTATION_STATUS, M3.
5. **Speed:** about 0.3–0.8 s per 2300 × 800 page on the development laptop after a ~1 s worker start. Lambda timing is still unmeasured (M0.5b).

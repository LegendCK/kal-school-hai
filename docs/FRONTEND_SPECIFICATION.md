# FRONTEND_SPECIFICATION.md — Kal School Hai?

> Stack and versions: [TECHNOLOGY_DECISIONS.md](TECHNOLOGY_DECISIONS.md) TD-08/09/10. API: [API_SPECIFICATION.md](API_SPECIFICATION.md). Verdict semantics: [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md) §6. Component names below are the exact file names under `apps/web/src/components`.

## 1. Product feel and non-negotiables

The app should feel like **a careful public-information notice board**: calm, plain language, strong typography, no chatbot, no admin-dashboard widgets, no AI sparkle iconography.

| Rule | Detail |
|---|---|
| Not an official service | The site never uses the national emblem, "Government of …" wording, tricolour banding, `.gov`-style trust badges or any look-alike of `lucknow.nic.in`. A permanent line states: "Independent project. Not run by or affiliated with any government." (also avoids impersonation) |
| Honest verdict language | Only the labels in §7. Banned strings: *fake, forged, genuine, authentic (about the upload), school is open, no closure found ⇒ open*. A lint test enforces this on all locale files |
| Never green on OCR success | Green appears **only** for `MATCH`, which requires the engine rules R-1…R-6 |
| Never definitive when uncertain | `UNVERIFIED`, `REVIEW_REQUIRED` use neutral/violet styling, an "uncertain" icon and the words "does not mean it is false" |
| Mobile first | Designed at 360 × 640 first, one-handed, camera upload prominent |
| Bilingual | English and Hindi (Devanagari), switchable on every page, remembered in `localStorage` (try/catch), default from `navigator.language` |

## 2. Information architecture

```mermaid
flowchart TD
  H["/ Home"] --> C["/check Upload and choose"]
  H --> O["/orders Saved official orders"]
  H --> A["/about How it works and limits"]
  C --> R["/check/:verificationId Progress then Result"]
  R --> OD["/orders/:orderId Order and source details"]
  O --> OD
  A --> P["/privacy Privacy and disclaimer"]
  H --> P
```

| Route | Page | In nav? |
|---|---|---|
| `/` | Landing | logo |
| `/check` | Upload + selection | primary CTA |
| `/check/:verificationId` | Processing, then result (same URL; the URL is the source of truth) | — |
| `/orders` | Index of saved orders for Lucknow (timeline) and "known leads" | "Saved orders" |
| `/orders/:orderId` | One order: facts, clauses, relations, official source, saved copy | — |
| `/about` | Methodology and limits | "How it works" |
| `/privacy` | Privacy, retention, disclaimer | footer |
| `*` | Not found | — |

Header: logo (text mark "कल स्कूल है?" / "Kal School Hai?"), language toggle, and a thin **IndexStatusBadge** ("Saved orders last updated 19 Dec, 3:30 pm IST"). Footer: Privacy, About, disclaimer sentence, project/hackathon credit, AI-use disclosure link (`/about#ai`).

## 3. User journeys

| # | Journey | Steps |
|---|---|---|
| J-1 | **First-time visitor** | Landing → one-sentence promise "Upload the circular. Verify the order. Understand what actually applies." → 3-step explainer (Upload → We compare with saved official orders → See what applies and why) → limits panel ("Saved copies can be out of date. Not found does not mean false. This result does not determine the school's operating status.") → CTA "Check a circular" |
| J-2 | **Upload a circular** | `/check`: (1) choose photo/PDF (camera or gallery) → instant preview and client checks (type, ≤ 8 MB, PDF page count: 1 by default, 3 only when `config.maxPages` says the optional Textract provider is on); (2) select child's class (Pre-primary/Nursery, 1–12), school type (Government/Council, Aided, Private recognised, Not sure), date (default tomorrow, IST); (3) "Check this circular". No names, no phone, no school name fields exist |
| J-3 | **Waiting** | Navigates to `/check/:id`; ProcessingTimeline shows 4 steps (Uploading, Reading the document, Understanding the details, Comparing with saved orders) with the current step announced via `aria-live="polite"`. After 60 s: "Still working…". On `FAILED`: ErrorState with retry (re-POST using the same upload if still valid, else back to `/check`) **As built (M5 slice 5):** the timeline's first step ("Uploading") is shown as done, because the upload has finished before this page opens. The backend's `QUEUED` reads "Waiting to start". The steps come only from the backend `status`/`stageIndex`, with no percentage or time estimate. On `FAILED`, the only retry is a new check at `/check`, and the page says the file must be chosen again. "Re-POST using the same upload" cannot work under the M4 contract: uploads are single-use (API 3.3), a repeated `clientRequestId` returns the same failed verification, and the full resource does not expose `uploadId`. Owner decision pending; no contract change made. |
| J-4 | **MATCH** | Banner (green, check icon): "Matches an official order we have saved." Shows what that means and does not mean; field comparison (all rows equal); source card; "Orders that apply to your date" (list); warnings (open-ended, contested if any) |
| J-5 | **CONFLICT** | Banner (red-brown, split-arrow icon): "This circular differs from the official order on: [fields]". Comparison table highlights each differing row with "Your circular says X / Official order says Y" and quote chips; source card; guidance "Check with the school or the official page below. We cannot say why it differs." |
| J-6 | **SUPERSEDED** | Banner (amber, replace icon): "A newer official order applies to your class and date." Timeline: older (your circular) → newer (successor) with the relation basis; if basis is curator reading, show "our reading of how these orders relate" |
| J-7 | **UNVERIFIED** | Banner (slate, question icon): "We could not find this in our saved orders. This does not mean it is false." Shows "What our saved orders say for your date" (if any) with the explicit line "This result does not determine the school's operating status." Lookalike hint if present. Suggests: check the school and the district page |
| J-8 | **REVIEW_REQUIRED** | Banner (violet, eye icon): "We could not read this clearly enough." Lists the specific reason in plain words (blurry, date missing, several orders in one image, class unclear) + "Retake the photo" tips and a button to upload again |
| J-9 | **NOT_APPLICABLE** | Banner (blue-grey, map-pin icon): "This order is for [another district / other classes / another school type], not your selection." Shows what the order covers |
| J-10 | **Browse saved orders** | `/orders`: timeline of eligible orders with issuer and dates; separate "Reported, not yet verified by us" list for leads; each links to `/orders/:id` |

## 4. Page specifications

### 4.1 Landing `/`
Content: promise line; primary button; "How it works" in 3 cards; "What this tool will never do" (4 bullets); IndexStatusBadge; sample result card (**clearly labelled "Example, not a real order"**). States: loading index status (skeleton badge); error (the badge says "We could not check when saved orders were last updated", never a date; the page is not blocked). The badge is in the header, so the landing page shows it without a second copy. (M5 slice 3: the earlier "badge hidden on error" was changed so that a failed check is never mistaken for a fresh index.)

### 4.2 Check `/check`
Layout (mobile): stacked cards: **1 Document**, **2 About your child** ("for matching only; we do not ask for name or school"), **3 Date**, sticky bottom bar with the submit button.
Interactions: drag-and-drop on desktop, `<input type="file" accept="image/jpeg,image/png,application/pdf" capture="environment">` on mobile (two buttons: "Take a photo", "Choose a file"). SHA-256 computed with `crypto.subtle.digest` before requesting the upload ticket. Progress bar during S3 POST (XHR for progress events).
Validation (react-hook-form + shared zod): class required; school type required; date within −30…+30 days; file required. Error messages are inline and linked with `aria-describedby`.
States: idle; file-selected (preview); uploading (disabled form, progress); error (rate limited with `Retry-After`, capacity reached, file too large, network); success → navigate.
PDF handling: with the default free OCR provider, a **one-page** PDF is rasterised in the browser (`pdfjs-dist`, lazy `import()`, worker same-origin, the backend's safe options: no font loading, no XFA, no worker fetches; pdf.js 6 has no `isEvalSupported` switch) to a PNG at the shared `renderScale`. **As built (M5 slice 4, upload contract C5):** the original PDF *and* the page-1 PNG are declared and uploaded (`{original: {…, pageCount}, renders: [{page: 1, …}]}`); the worker re-reads the PDF's text layer itself and uses the PNG only for OCR. The render is checked against the shared document limits before upload. The browser limit stays at one page although the API accepts up to `DocumentLimits.maxPages` (10): multi-page upload is not decided; > 1 page: block with "Please upload only the page with the order" (the limit is 3 pages only when the optional Textract provider is enabled; the page reads `maxPages` from `/config.json`). Show a small "Try a sample" control that runs the pipeline on a labelled sample (never presented as a real notice). **As built (M5 slice 7):**
- Four samples sit in a "Try a sample" box on `/check` (the landing page links to it). Each one is a synthetic image of the team's reconstructed Fixture A or B text, visibly marked "SAMPLE: not a real circular" (`apps/web/public/samples`, made by `scripts/m5/make-sample-images.py`), with a fixed selection that the box shows.
- Running a sample uploads exactly those bytes, checked by SHA-256, through the normal ticket, upload and create calls. The verdict is not pre-computed or shown in advance.
- The result page recognises a sample only by the uploaded file's SHA-256, and shows a persistent "Sample" ribbon above the verdict.
- Locally the samples are read by the real Tesseract.js, not the `fixture` provider TESTING 4 names. Real OCR already reads them reliably (`tests/m5/samples-ocr.test.ts` pins each verdict), so no backend or dev-server change was needed. The deployed stack runs the same pipeline.

### 4.3 Result `/check/:verificationId`
Polling: `useQuery` on `/status`: 1.5 s interval for the first 20 s then 3 s; stops at `COMPLETE`/`FAILED`; also stops on 404 (expired or deleted), on a malformed or forbidden id, on unmount and after 5 failed requests in a row; it then offers "Check the status again", which re-requests only the status. Temporary errors (network, 5xx, 429, 503) back off by 3 s per failure up to 15 s, and a `Retry-After` is always honoured (M5 slice 5); then fetches the full resource (and lazily `/evidence`, `/ocr`). Result sections in this order:

1. **VerdictBanner** (icon + verdict label + one-sentence meaning + "what this does *not* mean").
2. **SelectionSummary** (class, school type, date; "Change" link re-runs with the same upload while the ticket/upload is valid).
3. **ReadSummary** ("What we read from your document"): field list with quote chips and confidence dots; fields we could not read marked "not found in your document".
4. **FieldComparisonTable** (when anchored): rows = field; columns = "Your circular" / "Official order" / status; differing rows highlighted by pattern **and** text, not colour only.
5. **OfficialSourceCard(s)**: issuer, order number (or "No order number printed"), issue date, validity ("No end date stated"), source page link (opens official site in a new tab with `rel="noopener noreferrer"`), "View our saved copy" (presigned), "Saved on [date]".
6. **ApplicableOrdersList** ("Orders in our saved set that apply to your class and date"): all governing orders, equal visual weight, with the sentence "We do not rank orders. If two apply, check both."
7. **WarningList** (from `warnings[]`): plain-language lines, always including the school-notice limitation.
8. **HowWeDecided** (accordion, collapsed): RuleTrace entries in plain language with rule IDs (for transparency).
9. **PrivacyActions**: "Delete my upload now" (calls DELETE), "Result is kept for 7 days", share-link not in MVP.

Skeletons per section while loading; on `404` (expired): EmptyState "This result has expired or was deleted".

**As built (M5 slice 6):**
- Order of sections: verdict banner; "Why" (reason codes in plain words, plus retake tips and "Upload again" for `REVIEW_REQUIRED`); selection; comparison table (`CONFLICT`); saved order cards by role; applicable orders; what we read; warnings with the index snapshot date. The four uncertain or non-confirming verdicts say that no read value is confirmed. Only `MATCH` drops that note.
- Order cards come from `GET /v1/districts/{d}/orders` (API 4.1), one request per district, and an order the list lacks is shown as "not available". The cards follow the 12 display rules: operator words for times; four distinct date labels; "not stated in the order" for a missing end date; exceptions shown as written; a "Synthetic test order" label for `synthetic` orders.
- The "Change" link (item 2) is not built: it would re-run with the same upload, and uploads are single-use (API 3.3). "Start a new check" is offered instead.
- Deferred to M6 with the evidence panel: quote-chip popovers, `HowWeDecided` (rule trace) and "View our saved copy" (presigned file). Confidence shows as text ("Reading confidence 78%"), not dots.
- The result, order, progress and privacy copy loads with the page (`locales/en/result.json`, merged into `common` by `lib/lazy-copy.ts`), to keep the initial JS budget.

**As built (M6 slice 2):** each differing cell in the comparison table has a native disclosure, "Where this comes from": the uploaded value shows the words as read and the page; the official value names the saved order and links to `/orders/:id`. Popovers and bottom sheets were not needed. After the warnings, "Sources we compared with" lists each `OFFICIAL_SOURCE` with the official page and original-file links (new tab, `noopener noreferrer`), says when this project holds no saved copy (true of every corpus order today, so "View our saved copy" is never offered), and links to the order detail page. "How we decided" is a collapsed list of every `trace` entry, in order, with the rule id, a plain-language rule name, the outcome, and the engine's own detail marked `lang="en"`. Everything comes from the stored result: `/evidence` is not fetched separately.

**Assisted review (BACKEND 6.11):** the correction UI (`POST …/corrections`, `GET …/review`) is **M6**, with the evidence panel and order detail (owner decision, 19 Dec 2026). The M5 result page shows `REVIEW_REQUIRED` from `result` only: the specific reasons in plain words, the fields actually read, unread fields as "not found in your document", and no value presented as confirmed. M5 never renders `review.assistedResult`.

**As built (M6 slice 3, assisted correction):** a REVIEW_REQUIRED result whose issue date or reference number was not read (absent, or readable in more than one way) shows "Can you read it on your copy?". The parent may type the value exactly as printed. The page says the value is used only to find the saved order, that the same fixed rules run again at once, that no one reviews or approves it, and that it does not show the order was issued; it asks them not to guess. No name, note or contact field exists, and only `{field, value}` is sent. The response shows, per field, what was read, what was typed (with the H-1 outcome in words) and the saved order's value, then a second, labelled verdict banner ("Result using what you typed") with its reasons, `W_USER_ENTERED_VALUE_USED` and the order cards, and the sentence that the result from the document alone is unchanged. The entry and assisted result reappear after a reload (`GET /review`). Not offered when both fields were read (for example a blurred photo with low confidence: there the advice is to retake the photo). The reason copy for `REVIEW_USER_ENTRY_*` and `W_USER_ENTERED_VALUE_USED` now says "you typed", not "entered by a person".

### 4.4 Orders `/orders` and `/orders/:orderId`
List: OrderCard per eligible order (issuer, issue date, "classes covered", "validity", "relations"), sorted newest first, with a **Timeline** component that also shows relation arrows ("replaces", "extends") labelled with basis. Leads in a separate collapsed section titled "Reported in the news or listed on the district site, not yet checked by us" with `Not used for verification` chip. Detail: facts table, clauses table (class range, school types, dates, times, quote), relations, source cards, revision history (P1). **As built (M5 slice 7, list only):**
- `/orders` lists the eligible orders from API 4.1, newest first, with the order card used on results.
- Past orders carry "Past order (ended …)". Relations are named with their basis.
- Leads sit in a collapsed list with the "Not used for verification" chip.
- The index freshness uses the badge's rules, with a stale caution.
- Empty, loading, malformed and network-error states are covered.
- The relation timeline graphic and the detail page (`/orders/:id`, provenance) are M6, so the cards do not link to the placeholder.

**As built (M6 slice 2, detail):** every order card title links to `/orders/:orderId`. The detail page shows the order's card, its relations both ways (outgoing from the order, incoming from `GET /orders/{id}/superseding`) with basis, scope and the order's own words when the basis is `STATED_IN_ORDER`, and a provenance card: issuing office as written, listing title and section, how it was checked ("checked by the project owner against the original"; "Synthetic demo record: no original document exists" for synthetic orders, which get no official link), the official links, "This project has not saved a copy of the original file", and the per-field provenance. Not found and error states are covered. Revision history (P1) and a relation timeline graphic are not built (cut order, ROADMAP 5.2).

### 4.5 About `/about`
Methodology in plain language: what is compared, what "saved copy" means, the six outcomes, why "not found" is not "fake", how AI is used (locating text only) and that code decides; known limits; the AI-tool use disclosure required by the hackathon (`#ai`). Link to the repo.

### 4.6 Privacy `/privacy`
What we store (file 1 day, OCR text 7 days, result 7 days), what we do not collect (names, phone numbers, school names), logs, deletion button, contact (repo issues).

**As built (M6 slice 4):** `/about` and `/privacy` are real pages (lazy routes, copy in `locales/en/result.json`). About: what is compared (Tesseract.js, fixed rules), what "saved copy" means, the six results with their titles, "not found" does not mean the circular is false, known limits (including the two standing sentences and the labelled synthetic samples and demo orders), and `#ai`: no AI model decides anything, free open-source OCR by default, and the AI-tool disclosure (code and documents written with the help of an AI coding assistant, Claude Code; the team reviewed and tested them), with the repository link. Privacy: what is kept, what is never asked for, 7-day results and the cloud design's 1-day file limit, the local version (memory of the local server, erased when it stops), deletion, logs (technical facts only), the disclaimer and a contact link (repository issues). `/about/aws` (section 13) needs a deployed stack and is deferred with M2-live.

## 5. Component inventory

All components are function components with TypeScript props; no class components. "Loading/Error" columns describe the component's own behaviour.

| Component | Responsibility | Props | State | Events | Loading / Error | Responsive |
|---|---|---|---|---|---|---|
| `AppShell` | Header, footer, language toggle, skip link, `<main id="main">` | `children` | none | `onLanguageChange` | — | Header collapses to logo + toggle at < 640 px |
| `LanguageToggle` | Switch en/hi | none | i18n language | `change` | — | Segmented 44 px targets |
| `IndexStatusBadge` | "Saved orders last updated …" with stale styling. States (OpenAPI `IndexStatus`): current; stale (`isStale`, or `indexedAt` over 24 h old by the client clock); empty (`orderCount = 0` or `indexedAt = null`); error (request failed or invalid response). Only *current* is unstyled; the others use the amber caution style | `districtCode` | query | — | Skeleton; on error says freshness is unknown | Wraps under logo on mobile |
| `DisclaimerBar` | Persistent not-official, not-live statement | `variant: 'compact'\|'full'` | none | — | — | Compact on result pages |
| `FileDropzone` | Choose/drop/camera, client checks | `value`, `onChange`, `maxBytes`, `maxPages` | drag-over, error | `onChange(file\|null)`, `onError` | Error text with `role="alert"` | Two stacked buttons on mobile; dropzone on ≥ 768 px |
| `DocumentPreview` | Image or PDF first-page preview, zoom, page switcher | `file` or `url`, `highlights?: Highlight[]` | zoom, page | `onPageChange` | Skeleton; "Preview unavailable" fallback | Full width; pinch-zoom container |
| `QueryForm` | Class, school type, date | `defaultValues`, `onSubmit` | RHF state | `submit` | Inline errors | Single column; two columns ≥ 768 px |
| `ClassPicker` | 13 options (Pre-primary…12), bilingual labels | `value`, `onChange` | — | `change` | — | Grid of 4 columns on mobile |
| `SchoolTypeRadio` | 4 options with helper text explaining each | `value`, `onChange` | — | `change` | — | Stacked |
| `DatePickerField` | Native `<input type="date">` with min/max, quick buttons "Today", "Tomorrow" | `value`, `min`, `max` | — | `change` | Inline error | Native picker on mobile |
| `SubmitBar` | Sticky submit with progress | `disabled`, `progress`, `onClick` | — | `click` | Progress state | Sticky bottom on mobile, inline ≥ 768 px |
| `ProcessingTimeline` | 4-step progress with `aria-live` | `status`, `stageIndex`, `elapsedMs` | none | — | "Still working" after 60 s | Vertical on mobile, horizontal ≥ 768 px |
| `VerdictBanner` | Verdict icon, label, meaning, non-meaning | `verdict`, `reasonCodes`, `summary` | — | — | — | Full-bleed on mobile |
| `VerdictBadge` | Small chip used in lists | `verdict` | — | — | — | — |
| `ReadSummary` | Fields read from the upload with quotes | `extraction`, `ocrLines` | expanded rows | `onHighlight(fieldId)` | Skeleton | Cards on mobile; table ≥ 768 px |
| `ConfidenceDots` | 3-level confidence indicator with text alternative | `value: number\|null` | — | — | "Not scored" for null | — |
| `FieldComparisonTable` | Uploaded vs official, per field | `diffs`, `rows` | — | `onEvidence(id)` | — | Stacked key/value cards on mobile |
| `QuoteChip` | Opens the evidence popover (quote, page, line) | `evidenceId` | open | `open` | — | Bottom sheet on mobile |
| `OfficialSourceCard` | Order facts and source links | `order`, `source` | — | `onViewSavedCopy` | Skeleton; presigned error → "Saved copy unavailable" | Full width |
| `ApplicableOrdersList` | Governing orders, equal weight | `orderIds`, `warnings` | — | — | Skeleton | Stacked |
| `OrderTimeline` | Orders over time with relation arrows | `orders` | — | `select(orderId)` | Skeleton | Vertical list |
| `OrderCard` | Summary of one order | `order`, `compact?` | — | `click` | — | — |
| `RelationNote` | Explains supersession and its basis | `relation` | — | — | — | — |
| `WarningList` | Warnings in plain language | `warnings` | — | — | — | — |
| `HowWeDecided` | Rule trace accordion | `trace` | open | — | Lazy fetch | — |
| `LeadNotice` | "Reported, not verified by us" chip and text | `order` | — | — | — | — |
| `ErrorState` | Failure with retry and explanation | `failure`, `onRetry` | — | `retry` | — | — |
| `EmptyState` | Expired / not found | `titleKey`, `actions` | — | — | — | — |
| `PrivacyActions` | Delete button, retention note | `verificationId` | confirm | `deleted` | Disabled while deleting | — |
| `ToastRegion` | Non-blocking messages | — | queue | — | — | — |

Shared hooks: `useVerificationStatus(id)`, `useVerification(id)`, `useEvidence(id)`, `useOrders(query)`, `useIndexStatus()`, `useUpload()` (hash → ticket → S3 POST → create). API client `apiFetch<T>()` validates responses with the shared zod schemas and throws typed errors mapped to localized messages.

## 6. Client state and data flow

| Concern | Approach |
|---|---|
| Server state | TanStack Query: keys `['index', district]`, `['orders', district, filters]`, `['order', id]`, `['verification', id]`, `['status', id]`, `['evidence', id]`; `staleTime` 60 s for orders, 0 for verifications |
| Polling | `refetchInterval` function based on `status` and elapsed time |
| Forms | react-hook-form + `zodResolver` with the shared schema |
| UI state | `useState`/`useReducer` in the owning component |
| Persistence | `localStorage` (guarded): language; list of the last 5 `verificationId`s with timestamps ("Recent checks", convenience only). Storage failures are ignored |
| Errors | Error boundary at route level; API errors → `ErrorState` with localized text by error code |
| Code splitting | `pdfjs-dist` and the `/orders` pages lazy-loaded; target initial JS ≤ 150 kB gzip (to be measured) |

## 7. Content: verdict labels and standing statements

English (**source of truth**) and Hindi (needs review by a native Hindi speaker before submission). Keys live in `apps/web/src/locales/{en,hi}/common.json`.

| Key | English | Hindi |
|---|---|---|
| `verdict.MATCH.title` | Matches an official order we have saved | हमारे सहेजे गए सरकारी आदेश से मेल खाता है |
| `verdict.CONFLICT.title` | Differs from the official order | सरकारी आदेश से अंतर मिला |
| `verdict.SUPERSEDED.title` | A newer official order applies | अब नया सरकारी आदेश लागू है |
| `verdict.UNVERIFIED.title` | Not found in our saved orders | हमारे सहेजे गए आदेशों में नहीं मिला |
| `verdict.REVIEW_REQUIRED.title` | We could not read this clearly enough | हम इसे साफ़ तौर पर पढ़ नहीं पाए |
| `verdict.NOT_APPLICABLE.title` | This order is not for your selection | यह आदेश आपके चयन के लिए नहीं है |
| `notice.unverified` | This does not mean the circular is false. An official order may exist that we have not saved yet. | इसका मतलब यह नहीं कि परिपत्र ग़लत है। हो सकता है कि कोई आदेश हो जो हमने अभी सहेजा न हो। |
| `notice.notLive` | We compare with saved copies of official orders, not with the government directly. Saved copies can be out of date. | हम सरकारी आदेशों की सहेजी हुई प्रतियों से मिलान करते हैं। यह सरकार द्वारा सीधा सत्यापन नहीं है। |
| `notice.schoolNotices` | Notices issued by your school itself are not covered. Please check with the school. | आपके स्कूल द्वारा जारी सूचनाएँ यहाँ शामिल नहीं हैं। कृपया स्कूल से पूछें। |
| `notice.independent` | Independent project. Not run by or affiliated with any government. | स्वतंत्र परियोजना। किसी सरकार द्वारा संचालित या उससे संबद्ध नहीं। |
| `notice.operatingStatus` | This result does not determine the school's operating status. | (Hindi: M6, native review) |
| `notice.outOfDate` | Saved copies can be out of date. | (Hindi: M6, native review) |
| `notice.noEndDate` | The order does not state an end date. It stays in force until a newer order says otherwise. (Our reading of the document.) | आदेश में समाप्ति तिथि नहीं दी गई है। यह नए आदेश तक लागू माना जाता है। (दस्तावेज़ की हमारी व्याख्या।) |

Wording note (owner decision, 19 Dec 2026): earlier drafts of J-1, J-7, `notice.notLive` and 10.4 used "school is open" and "live", which the forbidden-claims lint rejects. They were replaced by the two sentences above; the lint is unchanged and a test checks that the old wordings stay rejected. The Hindi `notice.notLive` text is revised with the M6 native review.

Reason-code copy: every `ReasonCode` and `WarningCode` has a plain-language key `reason.<CODE>` in both languages (completeness is a unit test: the key set equals the enum set). Copy must state *what we found*, never *what to conclude about school*.

## 8. Design system

### 8.1 Colour tokens (Tailwind v4 `@theme` variables)

| Token | Hex | Use | Checked contrast |
|---|---|---|---|
| `--color-ink` | `#14213D` | Body text, headings | 15.2:1 on paper |
| `--color-paper` | `#FBF9F4` | Page background | — |
| `--color-surface` | `#FFFFFF` | Cards | — |
| `--color-muted` | `#4A5568` | Secondary text | 7.2:1 on paper |
| `--color-primary` | `#1F4E79` | Buttons, links | white on it 8.7:1; link on paper 8.2:1 |
| `--color-border` | `#8A8576` | Input borders | 3.5:1 (non-text ≥ 3:1) |
| `--color-hairline` | `#D9D4C7` | Decorative dividers only | — |
| `--color-focus` | `#B45309` | 3 px focus ring + 2 px offset | 4.8:1 on paper |
| Verdict MATCH | text `#14532D` on `#E6F4EA`, border `#2F855A` | | 8.0:1 |
| Verdict CONFLICT | `#7F1D1D` on `#FDECEC`, border `#C53030` | | 8.8:1 |
| Verdict SUPERSEDED | `#7A4B00` on `#FFF4DB`, border `#B7791F` | | 6.8:1 |
| Verdict UNVERIFIED | `#1A202C` on `#EDF2F7`, border `#718096` | | 14.5:1 |
| Verdict REVIEW_REQUIRED | `#44337A` on `#F1ECFB`, border `#6B46C1` | | 9.1:1 |
| Verdict NOT_APPLICABLE | `#1A365D` on `#E8F1F8`, border `#2B6CB0` | | 10.6:1 |

Contrast values were computed with the WCAG 2.x relative-luminance formula (19 Dec 2026). Verdicts are always conveyed by **icon + text + border pattern**, never colour alone (CONFLICT = double border, SUPERSEDED = dashed border, UNVERIFIED/REVIEW = dotted border, MATCH = solid).

### 8.2 Typography

| Role | Font | Size / line height | Weight |
|---|---|---|---|
| Body | Noto Sans + Noto Sans Devanagari (self-hosted via `@fontsource`, `font-display: swap`, subsets `latin` and `devanagari` only) | 16/26 px (Devanagari line height 1.7) | 400 |
| Small | same | 14/22 | 400 |
| H1 | same | 28/36 mobile, 36/44 ≥ 768 px | 700 |
| H2 | same | 22/30 | 600 |
| H3 | same | 18/26 | 600 |
| Verdict title | same | 22/30 | 700 |
| Mono (rule IDs, hashes) | `ui-monospace` stack | 13/20 | 400 |

Minimum text size 14 px; the user can zoom to 200% without horizontal scrolling.

### 8.3 Spacing, layout, shape

4 px base unit (Tailwind spacing). Content column max 720 px (text) / 960 px (orders table); page padding 16 px mobile, 24 px ≥ 768 px. Breakpoints: 360 (design baseline), 640, 768, 1024. Radius: 8 px controls, 12 px cards, 999 px chips. Elevation: border-based, one subtle shadow for popovers. Touch targets ≥ 44 × 44 px.

### 8.4 Primitives

| Element | Spec |
|---|---|
| Buttons | Primary (filled `primary`), Secondary (outline), Ghost, Destructive (outline red, text confirm for deletion). Min height 48 px, visible focus ring, loading state with spinner **and** text |
| Cards | Surface white, 1 px hairline border, 12 px radius, 16 px padding |
| Alerts | 4 kinds (info, caution, error, neutral); left icon, title, text; `role="status"` or `role="alert"` as appropriate |
| Status indicators | `VerdictBadge` (icon + text), `ConfidenceDots` (3 dots + text alternative "high/medium/low/not scored") |
| Form elements | 48 px inputs, visible labels (never placeholder-only), helper text, error text with icon, radio cards for school type, native date input |
| Document preview | Neutral grey surround, page frame with shadow, zoom controls, highlight overlay rectangles from OCR boxes (dashed outline, not colour-only) |
| Icons | `lucide-react` 1.94.0, 20/24 px, always paired with text; decorative icons `aria-hidden` |

## 9. Accessibility (core requirement, WCAG 2.2 AA target)

* Landmarks (`header`, `nav`, `main`, `footer`), skip link, one `<h1>` per page, logical heading order.
* All interactive elements keyboard-operable; visible focus; no keyboard traps in the preview/zoom and bottom-sheet components (focus is trapped only inside modal dialogs and returned on close).
* Dynamic updates (`ProcessingTimeline`, errors) use `aria-live`; the verdict banner receives focus on first render of a completed result.
* Language attributes: `<html lang>` follows the toggle; Hindi text blocks inside English pages get `lang="hi"`.
* Images of the uploaded document have alt text "Your uploaded circular, page N"; highlights are described in the evidence popover text.
* Reduced motion respected; no auto-playing media.
* Testing: `@axe-core/playwright` on every route and every verdict variant (zero serious/critical violations is a merge gate), plus a manual screen-reader pass (TalkBack or NVDA) on the result page before submission.
* **As built (M6 slice 6):** `e2e/a11y.spec.ts` (`@axe-core/playwright` 4.14.1, dev dependency only; tags WCAG 2.0/2.1 A and AA, 2.2 AA) scans every route in English and Hindi at 360 × 640 and 1280 px, and a result page for each of MATCH, CONFLICT, UNVERIFIED, SUPERSEDED, NOT_APPLICABLE and REVIEW_REQUIRED (plus the assisted result) at 360 px with every disclosure open. Zero serious or critical violations, and no horizontal scrolling (`scrollWidth ≤ innerWidth`) on any of them. It found and fixed two issues: the logo link's `aria-label` did not contain its visible text (2.5.3), and exception notes sat inside a `<dl>`. The manual screen-reader pass (TalkBack or NVDA) is **not done**: it needs a person.

## 10. UX safeguards (checked by tests)

1. The word list in §1 never appears in any locale file.
2. Verdict banner colour map is exhaustive and `MATCH` is the only green.
3. `UNVERIFIED`/`REVIEW_REQUIRED` banners always include the "does not mean false" / "check the original" sentence.
4. Any page that shows applicable orders includes "This result does not determine the school's operating status." (`notice.operatingStatus`)
5. IndexStatusBadge shows an amber stale style when `isStale`.
6. No analytics or third-party scripts. No cookies set by the app.
7. Result pages contain no primary action that suggests acting on the verdict (for example no "Share as verified").

## 11. i18n

`i18next` 27.2.15 + `react-i18next` 18.0.3; namespaces `common`, `check`, `result`, `orders`, `about`. **As built (M6 slice 5):** English loads with the app; the Hindi copy (`locales/hi/common.json` and `result.json`, all pages) is one lazy chunk loaded when Hindi is chosen, so the initial bundle stays within 150 kB. The header has a two-button toggle (English / हिन्दी, `aria-pressed`, each label in its own language). The choice is kept in `localStorage` (`ksh.lang`, guarded); otherwise `navigator.language` decides, and a remembered Hindi loads before the first render. `<html lang>` follows the toggle; order titles, rule details and curator notes, which are English, carry `lang="en"`. Dates use `hi-IN-u-nu-latn` (Western digits) and office and district names use their Hindi names. **The Hindi text is a draft pending native review** (`locales/hi/REVIEW.md`); tests check equal key sets, kept placeholders, the section 7 Hindi verdict titles, and a Hindi forbidden-phrase list (`tests/lint/forbidden.hi.json`, also pending review). The e2e EN ⇄ HI run uses a sample. Dates formatted with `Intl.DateTimeFormat` in `en-IN`/`hi-IN` with `timeZone: 'Asia/Kolkata'`; digits remain Western Arabic numerals in both languages for consistency with the documents. Plural/gender rules avoided by sentence design. Missing-key test: `en` and `hi` have identical key sets.

## 12. Performance and offline

Budget: LCP ≤ 2.5 s on a mid-range Android over 4G for `/`; initial JS ≤ 150 kB gzip; images are the user's own uploads (never re-hosted). No service worker in the MVP.

## 12. Display rules driven by the fixtures (additions)

| Requirement | Rule |
|---|---|
| Time wording | Render a `TimeConstraint` with its operator words, in the active language: `AFTER 09:30` ⇒ "classes begin after 09:30" (HI: "9:30 बजे के बाद" with native review); `AT 10:00` to `AT 14:00` ⇒ "10:00 to 14:00". Never print "at 09:30" for `AFTER`. `schoolEnd = null` ⇒ show nothing (no "closing time not stated" alarm; it appears only in the details table as "not stated") |
| Missing end date | `effectiveToStatus = NOT_STATED` ⇒ details row "End date: not stated in the order" and the open-ended warning text. Never "valid until further notice" |
| Date labels (four distinct) | "Issued", "Takes effect" (or "not stated; taken from the issue date"), "Ends" (or "not stated"), "Last seen on the official site" (only when present). Never merged into one "date" |
| Order number | `PARTIAL` ⇒ "Reference number partly legible: starts 406" with no suffix and no "exact match" claim |
| Exceptions | Informational chip "Also stated in this order: Winter vacations in parishadiya schools remain unchanged" with the label "from the order's text; we do not interpret it". Never styled as a closure or opening |
| Scope wording | Show `schoolScopeWording` next to the mapped categories; for `SPECIFIED` boards show the list with "not checked by this tool" |
| Provenance card | Issuing office, listing title and section, official page link, original file link, "original not saved by this project" when `fileKey = null`, verification method ("checked by the project owner against the original") |
| Historical | An order whose `effectiveTo` is before today's date is labelled "Past order (ended 10 Jan 2023)" in `/orders` and never appears as governing |
| Samples | "Try a sample" runs a labelled sample through the real pipeline (default `fixture` OCR) and shows a persistent "Sample" ribbon on the result |
| Cost transparency | The About page states: "This prototype uses free, open-source OCR by default." No paid-service claims |

## 13. AWS evidence page `/about/aws` (Winter Hacks requirement; see AWS_COMPLIANCE_AUDIT §4, §7)

* Route `/about/aws`, linked from the footer. Calls `GET /v1/ready` through the same-origin `/v1` base and renders: region, runtime (`deployment.runtime`), adapters (`aws`), stage, request id, and the table/bucket reachability flags. Also shows the last verification's `processing` block when one exists in the session.
* Plain language: "This page ran on AWS Lambda in `<region>`. It is a prototype and not an official government service."
* **No mock mode in the production build.** `VITE_MOCK_API` is read only when `import.meta.env.DEV`; a build test fails if mock code is in `dist/`. `apiBase` comes from `/config.json`; if it is not `/v1`-relative the app refuses to start outside dev.
* The result page shows `processing.lambdaRequestId` (small, collapsed "Technical details") so the demo can match it to the CloudWatch log line.
* Tests: unit (renders fields from a fixture response), E2E against `dev` (AWS-02 values appear), build test above.

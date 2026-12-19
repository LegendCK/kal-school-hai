# SYSTEM_ARCHITECTURE.md — Kal School Hai?

> Decisions referenced as `TD-xx` live in [TECHNOLOGY_DECISIONS.md](TECHNOLOGY_DECISIONS.md). Data model: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md). Contracts: [API_SPECIFICATION.md](API_SPECIFICATION.md). Rules: [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md).

## 1. Purpose and boundaries

Kal School Hai? ("कल स्कूल है?") compares a **parent-uploaded circular** with a **small, hand-curated index of official Lucknow orders**, and explains the result with evidence. It is **not** a real-time government feed, **not** a forgery detector, and **never** says a school is open.

| In scope (MVP) | Out of scope |
|---|---|
| District: Lucknow (`UP-LKO`) only | Other districts, nationwide coverage |
| Upload JPG / PNG / PDF (≤ 3 pages, ≤ 8 MB) | Video, DOC, multi-document batches |
| Hindi and English printed text | Handwriting, signature authenticity |
| Six verdicts with evidence | Accusations of forgery; "school is open" answers |
| Curated corpus, seeded by script | Automatic scraping/monitoring of `lucknow.nic.in` (the portal blocked automated access for the research) |
| Anonymous use, 7-day result retention | Accounts, notifications, WhatsApp bot |

## 2. Architectural principles (binding)

1. **AI proposes, code decides.** Only `@ksh/engine` produces verdicts (TD-07).
2. **Provenance first.** Every claim links to an uploaded page/line, an official order field, a saved source file, and a rule ID.
3. **Absence is not evidence.** No match ⇒ `UNVERIFIED`, never "fake" and never "open".
4. **Original-file corpus only.** Only `ORIGINAL_FILE` orders may drive MATCH/CONFLICT/SUPERSEDED (TD-15).
5. **Degrade, don't fail.** Bedrock down ⇒ rule-based extraction. Low confidence ⇒ `REVIEW_REQUIRED`.
6. **Small and boring.** Three Lambdas, three tables, three buckets, one SAM template.

## 3. High-level architecture

```mermaid
flowchart LR
  P[Parent's phone browser] -->|HTTPS| CF[CloudFront]
  CF -->|static files| S3W[(S3 web)]
  CF -->|/v1/* no cache| APIGW[API Gateway HTTP API]
  P -->|presigned POST, direct| S3D[(S3 data)]
  APIGW --> PUB[Lambda public-api]
  APIGW -->|AWS_IAM only| ADM[Lambda admin-api]
  PUB -->|async invoke| PRC[Lambda process]
  PUB --> DDB[(DynamoDB: orders, verifications, ops)]
  ADM --> DDB
  ADM --> S3C[(S3 corpus originals)]
  PRC --> S3D
  PRC --> OCR[OcrProvider: tesseract default, fixture]
  PRC -.optional, off by default.-> TX[Amazon Textract]
  PRC -.optional, off by default.-> BR[Amazon Bedrock]
  PRC --> DDB
  OP[Operator CLI or awscurl] -->|SigV4| APIGW
  OP -->|corpus:publish script| S3C
  OP -->|corpus:publish script| DDB
```

## 4. Logical architecture

```mermaid
flowchart TB
  subgraph Web[apps/web - React SPA]
    UI[Pages and components]
    QC[API client + TanStack Query]
  end
  subgraph Shared[packages/shared]
    ZS[zod schemas, enums, reason codes]
  end
  subgraph Engine[packages/engine - pure TypeScript, no AWS]
    NORM[normalize: digits, dates, times, classes]
    RULEX[rule-based extractor]
    GROUND[grounding checks]
    VERIFY[verification rules and resolution]
  end
  subgraph Svc[services/api]
    PUBH[public-api handlers]
    ADMH[admin-api handlers]
    WORK[process worker]
    ADAPT[adapters: OcrProvider, Extractor, OrderRepo, VerificationRepo, FileStore]
  end
  subgraph Data[Persistence]
    T1[(orders)]
    T2[(verifications)]
    T3[(ops)]
    B1[(data bucket)]
    B2[(corpus bucket)]
  end
  UI --> QC --> PUBH
  PUBH --> ZS
  WORK --> ADAPT
  ADAPT --> T1 & T2 & T3 & B1 & B2
  WORK --> RULEX --> GROUND --> VERIFY
  VERIFY --> ZS
  UI --> ZS
```

**Dependency rule:** `engine` and `shared` import nothing from AWS or React. `services/api` imports `engine`. `apps/web` imports only `shared` types and schemas. This keeps the verification rules unit-testable in milliseconds with no cloud.

## 5. AWS deployment architecture

```mermaid
flowchart TB
  subgraph Edge[Global edge]
    CFD[CloudFront distribution]
    CFF[CloudFront Function: block /v1/admin/*]
  end
  subgraph Region[chosen Indian region - one SAM stack per stage]
    S3W[(web bucket - private, OAC)]
    HTTP[HTTP API: /v1/*, throttled]
    L1[public-api - arm64, nodejs26.x]
    L2[admin-api - arm64]
    L3[process - arm64, 180 s, reserved concurrency 5]
    D1[(orders table, PITR on)]
    D2[(verifications table, TTL 7 d)]
    D3[(ops table, TTL)]
    B1[(data bucket: uploads 1 d, ocr 7 d)]
    B2[(corpus bucket - versioned)]
    CW[CloudWatch logs, metrics, alarms]
    BUD[AWS Budgets]
  end
  CFD --> CFF
  CFD --> S3W
  CFD --> HTTP
  HTTP --> L1
  HTTP --> L2
  L1 --> D1 & D2 & D3 & B1
  L1 -.async.-> L3
  L2 --> D1 & D3 & B2
  L3 --> B1 & D1 & D2 & D3
  L3 --> OCRL[OcrProvider: tesseract.js]
  L3 -.optional.-> TXT[Textract]
  L3 -.optional.-> BRK[Bedrock India profile]
  L1 & L2 & L3 --> CW
```

Detailed resource inventory: [INFRASTRUCTURE_DEPLOYMENT.md](INFRASTRUCTURE_DEPLOYMENT.md).

## 6. Components and responsibilities

| Component | Responsibility | Does **not** do |
|---|---|---|
| `apps/web` | Capture file + query (class, school type, date); show progress, verdict, evidence; bilingual copy; disclaimers | Decide verdicts; call AWS services directly (except the S3 presigned POST) |
| `packages/shared` | Zod schemas and TypeScript types for API payloads, order records, extraction and result objects; enums; reason-code registry; i18n key registry | Business rules |
| `packages/engine` | Normalise text, rule-based extraction, grounding checks, verification rules, supersession resolution, evidence assembly | I/O of any kind |
| `public-api` Lambda | Presigned uploads, create/read verifications, read orders, health. Rate-limit checks. Read-only on `orders` | Write official orders |
| `admin-api` Lambda | Add/update orders, add sources and relations, reprocess. Every write creates an audit record and an order revision | Serve anonymous users |
| `process` Lambda | OCR → extraction → verification for one request; idempotent | Accept HTTP |
| DynamoDB `orders` | Official orders, revisions | User data |
| DynamoDB `verifications` | Request state, extraction, result, evidence (TTL) | Official data |
| DynamoDB `ops` | Rate counters, daily cap, audit log, index metadata | — |
| S3 `data` | Temporary uploads (1 day), OCR JSON cache keyed by SHA-256 (7 days) | Long-term storage |
| S3 `corpus` | Versioned originals of official documents + hash manifest | User files |
| `scripts/` | `corpus:validate`, `corpus:publish` (git-reviewed JSON → S3 + DynamoDB) | Runtime |

## 7. AWS service responsibilities

| Service | Why needed | Data it processes | Talks to | Alternative rejected | Cost / ops |
|---|---|---|---|---|---|
| **CloudFront** | HTTPS, single origin (no CORS), cache static assets, block admin paths | Public site files, API responses (uncached) | S3 web, HTTP API | Amplify Hosting (not in Mumbai Gen 3; framework mix) | Within free allowances at demo scale (verify) |
| **S3 (web)** | SPA hosting | Static build output | CloudFront (OAC) | Public S3 website (no HTTPS) | Negligible |
| **S3 (data)** | Parent uploads, OCR cache | Circular images/PDFs (may contain personal incidental data), OCR JSON | Browser (POST), Lambdas | EFS/Lambda payloads (6 MB cap) | Lifecycle deletes at 1 d / 7 d |
| **S3 (corpus)** | Immutable originals of official orders | Public government documents | admin-api, scripts | Git LFS only | Negligible; versioning on |
| **API Gateway HTTP API** | Routing, throttling, IAM auth for admin | JSON requests | CloudFront, Lambdas | REST API (cost), Function URLs (no per-route throttle) | ≈ $1 per million requests (verify) |
| **Lambda ×3** | Business logic, pipeline | JSON, bytes of one document at a time | DynamoDB, S3, Textract, Bedrock | Containers/ECS (always-on) | Within 1 M free requests/month |
| **DynamoDB ×3** | State and official index | Orders (small), results (7 d) | Lambdas | PostgreSQL (TD-05) | On-demand; pennies |
| **OcrProvider (`tesseract` default)** | Hindi + English OCR with per-word confidence, bundled traineddata | Page images (PDF pages rasterised in the browser) | `process` | Textract, Bedrock vision (both optional, off) | No per-call charge; Lambda duration and memory only |
| **Textract (optional adapter)** | Better OCR if enabled and eligible | Page images/PDF pages | `process` | Tesseract (default) | ≈ $1.50 per 1,000 pages in Mumbai (2020 post, verify); Free-plan blocker (TD-06). **Disabled by default** |
| **Bedrock (optional adapter)** | Locate and quote fields in OCR text | OCR text only | `process` | Rule-based extractor (default) | Per-token. **Disabled by default** |
| **CloudWatch** | Logs, metrics, alarms | Structured logs (no OCR text) | all Lambdas | Third-party APM | 14-day retention |
| **AWS Budgets** | Cost alarm | Billing | email | — | Free |
| **IAM** | Least privilege per Lambda; admin SigV4 | — | — | Shared role | — |

## 8. User document ingestion and verification flow

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant API as public-api
  participant S3 as S3 data
  participant W as process Lambda
  participant TX as OCR provider (tesseract default)
  participant BR as Bedrock (optional, off by default)
  participant DB as DynamoDB
  B->>API: POST /v1/uploads (contentType, sizeBytes, sha256)
  API->>DB: check per-IP counter + daily cap (ops)
  API-->>B: uploadId + presigned POST (size, type conditions)
  B->>S3: POST file (S3 enforces limits)
  B->>API: POST /v1/verifications (uploadId, class, schoolCategory, targetDate, clientRequestId)
  API->>S3: HEAD + 16-byte magic check
  API->>DB: put verification QUEUED (conditional on clientRequestId)
  API->>W: InvokeAsync (verificationId)
  API-->>B: 202 verificationId
  loop every 1.5 s then 3 s
    B->>API: GET /v1/verifications/{id}/status
  end
  W->>S3: get object, SHA-256, magic bytes, page count
  W->>S3: OCR cache hit by sha256?
  alt cache miss
    W->>TX: read(image) via the selected provider
    W->>S3: store ocr/{sha256}.json
  end
  opt BEDROCK_ENABLED=true
    W->>BR: extract fields as quoted JSON
  end
  W->>W: ground + rule extract + engine.verify (pure)
  W->>DB: put result, status COMPLETE
  B->>API: GET /v1/verifications/{id}
  API-->>B: verdict, evidence, source links
```

Status values: `QUEUED → OCR_RUNNING → EXTRACTING → VERIFYING → COMPLETE | FAILED`. Typical duration target: image ≤ 10 s, 3-page PDF ≤ 40 s (to be measured in M4; not a promise).

## 9. Official-order management pipeline

```mermaid
flowchart LR
  A[Operator opens original on official channel in a normal browser] --> B[Save original file + note URL, retrieval time]
  B --> C[Compute SHA-256; add file to corpus/sources/]
  C --> D[Hand-enter fields into corpus/orders/ORDER_ID.json with quotes from the original]
  D --> E[npm run corpus:validate: schema, hashes, relation targets, date logic]
  E --> F[Second person reviews JSON against the original]
  F --> G[npm run corpus:publish: S3 corpus + DynamoDB orders + index metadata]
  G --> H[Golden tests re-run in CI]
```

* **Source of truth is git**, not the database. Publishing is idempotent and each change writes an `OrderRevision` and an audit record.
* The admin API ([API_SPECIFICATION.md](API_SPECIFICATION.md) §4) offers the same writes for hot fixes. In the MVP only the script is built; the admin API is milestone P1.
* **Two-person review rule** for the first corpus: because a transcription error in an official order would produce wrong MATCH/CONFLICT results for parents.
* **No scraping.** The portal refused automated access during research; the product states "last updated" and "saved copies", never "live".

## 10. Verification engine (overview)

Detailed rules, IDs and pseudocode are in [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md) §6. Shape:

```mermaid
flowchart TD
  I[Grounded extraction + Query + indexed orders] --> G{Quality gate G-1..G-8}
  G -- fail --> RR[REVIEW_REQUIRED]
  G -- pass --> S{Scope S-1..S-3}
  S -- other district / class / school type --> NA[NOT_APPLICABLE]
  S -- in scope --> A{Anchor A-1..A-3: same order number, or same authority + issue date}
  A -- none --> U[UNVERIFIED + lookalike hints]
  A -- ambiguous --> RR
  A -- one order --> C{Compare C-1..C-4}
  C -- material field differs --> CF[CONFLICT + field diff]
  C -- identical --> R{Resolve R-1..R-6 for class, school type, date}
  R -- uploaded order is in force --> M[MATCH]
  R -- explicit relation shadows it --> SU[SUPERSEDED + successor]
  R -- not in force on that date, no successor --> U2[UNVERIFIED: not in force for date]
```

Output always includes: verdict, reason codes, field-level diff, matched/related order IDs, **rule trace**, warnings, index timestamp, and the standing disclaimer. There is deliberately **no** field named `schoolOpen`, `isClosed` or `isFake` anywhere in the schema.

## 11. Evidence and source traceability

A result stores `evidence[]`, each item linking the chain:

```
UploadedDocument(sha256, page) → OcrLine(page, lineId, text, confidence, bbox)
  → ExtractedField(name, value, quote, parsedBy, grounded)
  → OfficialOrderField(orderId, clauseId, field, value, sourceQuote)
  → OfficialSource(url, retrievedAt, sha256, file key)
  → RuleTrace(ruleId, outcome, inputs)  → Verdict reason
```

UI rule: any sentence that states a conclusion must show at least one evidence chip that opens its chain (field → quote → source). Specification of the object: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) §5 and [API_SPECIFICATION.md](API_SPECIFICATION.md) §3.

## 12. Error handling and recovery architecture

| Failure | Detection | Behaviour | User sees |
|---|---|---|---|
| Presigned upload rejected (size/type) | S3 403/400 | Client shows the specific limit | "File is too large (max 8 MB)" |
| Magic bytes ≠ declared type | `public-api` / `process` | Mark `FAILED` with code `UNSUPPORTED_FILE` | "We could not read this file type" |
| OCR provider failure (tesseract error or timeout; or textract throttling/5xx when enabled) | exception / SDK error | Retry per provider rules; a paid provider falls back to `tesseract`; otherwise `FAILED(OCR_UNAVAILABLE)` (retryable) | "Reading the document failed. Try again" (retryable) |
| Textract blocked by account plan (only when enabled) | `AccessDenied`/`SubscriptionRequired` | Alarm; automatic fallback to `tesseract`; set `ENABLE_TEXTRACT=false` | Same |
| Bedrock timeout/throttle/invalid JSON | 20 s timeout, schema parse | One repair retry; then rule-based extraction only | Possibly `REVIEW_REQUIRED`; never a wrong verdict |
| DynamoDB error | SDK error | Retry; on persistent failure `FAILED(STORAGE_ERROR)` | Generic error + retry |
| Worker invoked twice | `process` start uses a conditional update `QUEUED→OCR_RUNNING` | Second invocation exits | Nothing |
| Worker crashes mid-way | Item stuck in a stage > 5 min | `GET` computes `FAILED(TIMEOUT)` lazily; reprocess endpoint available | "Taking too long. Try again" |
| Daily cap reached | `ops` counter | 503 `DAILY_CAPACITY_REACHED` | Honest message and "come back tomorrow" |
| Index empty/stale | `ops` index metadata | Warning `W_INDEX_STALE` when `indexedAt` > 24 h | Banner |

Idempotency: `clientRequestId` (UUID from the browser) makes `POST /v1/verifications` safe to retry; uploads by SHA-256 reuse OCR results. Retries use exponential backoff with jitter; the worker never retries a *successful* Textract call (cache check first).

## 13. Coverage of the essential user journeys

| Journey | Supported by |
|---|---|
| First visit | Landing page, methodology, index status ([FRONTEND_SPECIFICATION.md](FRONTEND_SPECIFICATION.md) §3) |
| Upload | `POST /v1/uploads`, S3 POST, `POST /v1/verifications` |
| Waiting | `GET …/status` polling |
| MATCH / CONFLICT / SUPERSEDED / UNVERIFIED / REVIEW_REQUIRED / NOT_APPLICABLE | Engine rules + result page variants |
| "What applies to my child tomorrow?" without upload | `GET /v1/districts/UP-LKO/orders?date&classLevel&schoolCategory` (reads only; shows "no indexed order found", never "open") |

## 14. Assumptions, blockers and open questions

| # | Item | Impact | Resolution owner / when |
|---|---|---|---|
| A-1 | The two fixtures' contents are as supplied by the project owner (pre-verified) | If wrong, fixture tests encode wrong facts | Owner (given) |
| A-2 | `tesseract.js` runs on the chosen Lambda runtime; Hindi accuracy on real photos is unmeasured | Falls back to local OCR + fixture samples for the demo | Team, M0 / M3 |
| A-3 | Fixture A states no end date and no explicit effective-from date | Modelled as `NOT_STATED`; result carries warnings, never an invented expiry | Resolved (given) |
| A-4 | `nodejs26.x` runtime is deploys and runs in Mumbai (documented as supported; deployment pending M0.5) | Parameter `LambdaRuntime=nodejs24.x` | M0 |
| A-5 | Bedrock and Textract are optional; their account eligibility and prices are unverified | Core journey does not depend on them | M0 (only if enabling) |
| A-6 | Fixtures A (2026) and B (2023) concern different periods; **no relation** exists or is recorded between them. No real 2025 order is in the corpus | Any future relation between real orders needs an explicit curator-recorded relation with a visible label | Operator |
| A-7 | `lucknow.nic.in` terms of use for archiving government documents | Likely fine for public documents; cite source and date | Team |
| A-8 | Deadline interpretation "midnight IST, 20 Dec" taken as the end of 20 Dec (23:59 IST) | Schedule | Team |

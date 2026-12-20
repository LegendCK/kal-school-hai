# API_SPECIFICATION.md — Kal School Hai?

> Machine-readable contract: [openapi/openapi.yaml](openapi/openapi.yaml) (OpenAPI **3.1.0**, validated with `openapi-spec-validator`; the same YAML is appended in §9). Data shapes: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md). Rules behind verdicts: [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md). UI consumers: [FRONTEND_SPECIFICATION.md](FRONTEND_SPECIFICATION.md).

## 1. Style and conventions

| Topic | Decision |
|---|---|
| Style | REST over HTTPS, JSON, versioned prefix `/v1` (REST chosen because resources are few and the browser needs simple polling; GraphQL adds nothing, see TD-04) |
| Base URL (public) | The CloudFront domain; `/v1/*` is proxied to API Gateway (no CORS needed) |
| Base URL (admin) | The direct `execute-api` endpoint, SigV4. `/v1/admin/*` is blocked at the CloudFront edge |
| Auth | Public endpoints anonymous. Admin endpoints `AWS_IAM` (`execute-api:Invoke` on `/v1/admin/*`) |
| Content type | `application/json; charset=utf-8` (request and response), except the S3 upload which is `multipart/form-data` straight to S3 |
| Dates | `DateOnly` = `YYYY-MM-DD` (IST calendar date); instants = ISO-8601 UTC with `Z` |
| IDs | `upl_…`, `ver_…` (22 random base64url chars), `orderId` kebab-case (see DATABASE_SCHEMA §3) |
| Request id | Every response carries `X-Request-Id`; errors repeat it in `error.requestId` |
| Unknown JSON keys | Rejected with 400 (`additionalProperties: false`) on public write endpoints |
| Caching | `Cache-Control: no-store` on verification endpoints; `public, max-age=60` on order reads |
| Error body | `{ "error": { "code", "message", "requestId", "details?": [{path, issue}] } }`. Messages are safe for users; no stack traces, ARNs or bucket names |
| Language | API payloads are language-neutral (codes, keys). Display copy is rendered by the frontend from `reasonCodes` and `labelKey` |

### 1.1 Rate limits and capacity (enforced in Lambda plus API Gateway throttling)

| Scope | Limit | Mechanism | On breach |
|---|---|---|---|
| `POST /v1/uploads` | 10 / hour / client | `ops` counter per route: `RL#<ipHash>#uploads#<hour>` | 429 `RATE_LIMITED` + `Retry-After` |
| `POST /v1/verifications` | 10 / hour / client | same, its own counter (`…#verifications#…`) | 429 |
| `POST /v1/verifications/{id}/corrections` | 10 / hour / client | same, its own counter (`…#corrections#…`) | 429 |
| Any public route | 20 req/s steady, burst 40 (stage default); read routes 10 req/s each | API Gateway route throttling | 429 (gateway) |
| Daily global verifications | `DAILY_VERIFICATION_CAP` (default 300) | `ops` counter `CAP#<yyyymmdd>`, counting **created verifications** (IST date). An upload ticket only checks it, so the 301st verification of the day and any later upload are refused | 503 `DAILY_CAPACITY_REACHED` |
| Kill switch | runtime flag `pause=true` (INFRASTRUCTURE 11.3) | flags source (SSM when deployed; in-process locally) | 503 `SERVICE_PAUSED` on uploads, verifications and corrections; every read, and delete, keeps working; jobs already queued finish |
| Admin | 5 req/s | gateway throttling | 429 |

The cap is a **cost control**, not an access policy: it protects Lambda time and, if enabled, Textract/Bedrock spend ([COST_AND_SECURITY.md](COST_AND_SECURITY.md) §3).

## 2. Endpoint index

| # | Method + path | Purpose | Auth | Section |
|---|---|---|---|---|
| 1 | `GET /v1/health` | Liveness | none | 3.1 |
| 2 | `GET /v1/ready` | Readiness | none | 3.1 |
| 3 | `GET /v1/districts/{districtCode}/index-status` | Index freshness | none | 3.1 |
| 4 | `POST /v1/uploads` | Request presigned POST | none | 3.2 |
| 5 | `POST /v1/verifications` | Start verification | none | 3.3 |
| 6 | `GET /v1/verifications/{id}/status` | Poll processing status | none | 3.4 |
| 7 | `GET /v1/verifications/{id}` | Full result | none | 3.5 |
| 8 | `DELETE /v1/verifications/{id}` | Delete now | none (capability id) | 3.6 |
| 9 | `GET /v1/verifications/{id}/ocr` | OCR lines | none | 3.7 |
| 10 | `GET /v1/verifications/{id}/evidence` | Evidence + trace | none | 3.8 |
| 11 | `GET /v1/districts/{districtCode}/orders` | List / govern | none | 4.1 |
| 12 | `GET /v1/orders/{orderId}` | One order | none | 4.2 |
| 13 | `GET /v1/orders/{orderId}/history` | Revisions | none | 4.3 |
| 14 | `GET /v1/orders/{orderId}/superseding` | Successors | none | 4.4 |
| 15 | `GET /v1/orders/{orderId}/sources/{sourceId}/file` | Saved original (presigned) | none | 4.5 |
| 15a | `POST /v1/verifications/{id}/corrections` | Type an unreadable critical field (assisted review, M4) | none (capability id) | 3.9 |
| 15b | `GET /v1/verifications/{id}/review` | OCR / typed / saved-order values and history (M4) | none (capability id) | 3.9 |
| 16 | `POST /v1/admin/orders` | Add order | IAM | 5.1 |
| 17 | `PATCH /v1/admin/orders/{orderId}` | Update (new revision) | IAM | 5.2 |
| 18 | `POST /v1/admin/orders/{orderId}/sources` | Add source | IAM | 5.3 |
| 19 | `POST /v1/admin/orders/{orderId}/relations` | Mark superseded/extended | IAM | 5.4 |
| 20 | `POST /v1/admin/verifications/{id}/reprocess` | Re-run | IAM | 5.5 |

MVP (P0) implements #1–#10 and #11–#12, #15. P1: #13–#14 and admin #16–#20 (until then the `corpus:publish` script performs the equivalent writes and is the only writer).

## 3. Verification APIs

### 3.1 System

Every JSON sample marked `K-04` below is validated against its OpenAPI response schema by `tests/contract/k04-examples.test.ts` (TESTING_STRATEGY 6); an unmarked or invalid sample fails the build.

**`GET /v1/health`** → `200`. No dependency calls. `deployment` is read from Lambda environment variables and proves the code runs on Lambda in the configured region (on the local dev server: `region: null`, `adapters: "memory"`).

<!-- K-04: getHealth 200 -->
```json
{ "status": "ok", "engineVersion": "engine-1.5.0",
  "deployment": { "region": "ap-south-1", "runtime": "AWS_Lambda_nodejs26.x", "adapters": "aws", "stage": "prod",
                  "requestId": "8f0d6c1e-2b7a-4c55-9e1f-3a6b2d4c8e90" } }
```

**`GET /v1/ready`** → `200`, or `503` with `status: "degraded"` and the failing check `false`. Performs one `GetItem` per table and an S3 `HeadBucket`.

<!-- K-04: getReady 200 -->
```json
{ "status": "ready", "checks": { "orders": true, "verifications": true, "dataBucket": true, "index": true },
  "deployment": { "region": "ap-south-1", "runtime": "AWS_Lambda_nodejs26.x", "adapters": "aws", "stage": "prod",
                  "requestId": "1c2b3a4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d" } }
```

**`GET /v1/districts/UP-LKO/index-status`** → `200`:

<!-- K-04: getIndexStatus 200 -->
```json
{ "districtCode": "UP-LKO", "indexedAt": "2026-12-19T10:00:00Z", "orderCount": 3,
  "verdictEligibleCount": 2, "isStale": false,
  "notice": "Results compare your notice with saved copies of official orders. Saved copies can be out of date; check the index status before relying on a result." }
```
Errors: `404 NOT_FOUND` for an unsupported district code.

### 3.2 `POST /v1/uploads`

| Item | Value |
|---|---|
| Purpose | Get a one-time presigned **POST** so the browser uploads directly to S3 |
| Headers | `Content-Type: application/json` |
| Body | M4 (C5): `{ "original": { "contentType": "image/jpeg" \| "image/png" \| "application/pdf", "sizeBytes": 1…8388608, "sha256": "<64 hex>", "pageCount"?: int }, "renders": [{ "page", "sizeBytes", "sha256" }] }`, renders only for a PDF, each page once. The M1 form `{ "contentType", "sizeBytes", "sha256" }` is still accepted (no renders) |
| Validation | `contentType` in the allow-list; `sizeBytes ≤ 8 MiB`; `sha256` 64 lowercase hex. The server never trusts the file name (not accepted) |
| Success | `201 {uploadId, url, fields, method, expiresAt (10 min), maxBytes, renders: [{page, url, fields, method, maxBytes}]}` |
| Errors | 400 `VALIDATION_ERROR`; 413 `FILE_TOO_LARGE`; 429 `RATE_LIMITED`; 503 `DAILY_CAPACITY_REACHED` |

Presigned policy conditions: bucket, key `uploads/<uploadId>/original` (renders: `uploads/<uploadId>/p<N>.png`), `Content-Type` exact, `content-length-range [1, sizeBytes]`, `x-amz-server-side-encryption: AES256`, expiry 10 min. The client then POSTs `multipart/form-data` to `url` with `fields` first and `file` last; S3 replies `204`.

<!-- K-04: requestUpload 201 -->
```http
POST /v1/uploads
{"contentType":"image/jpeg","sizeBytes":482113,"sha256":"3b2c0f9d6a1e4c5b8f7a6d5e4c3b2a190f8e7d6c5b4a39281706f5e4d3c2b1a0"}

201 Created
{"uploadId":"upl_Q3h7mA2xT9kLpVwB4nR8cE","url":"https://ksh-prod-data.s3.ap-south-1.amazonaws.com/",
 "fields":{"key":"uploads/upl_Q3h7mA2xT9kLpVwB4nR8cE/original","Content-Type":"image/jpeg","x-amz-algorithm":"AWS4-HMAC-SHA256","policy":"(base64 policy)","x-amz-signature":"(signature)"},
 "method":"POST","expiresAt":"2026-12-19T10:10:00Z","maxBytes":482113,"renders":[]}
```

### 3.3 `POST /v1/verifications`

| Item | Value |
|---|---|
| Purpose | Create the verification and start the worker |
| Body | `{ uploadId, clientRequestId (uuid), uiLanguage?: "en"\|"hi", query: { districtCode: "UP-LKO", classLevel: 0–12, schoolCategory: GOVERNMENT\|AIDED\|PRIVATE_RECOGNISED\|NOT_SURE, targetDate: DateOnly } }` |
| Validation | Upload ticket exists, unused (an upload starts one verification; a repeat with the same `clientRequestId` returns that one, any other request gets 404) and not expired; S3 object exists; size equals declared size; first bytes match type (`FF D8 FF`, `89 50 4E 47 0D 0A 1A 0A`, `%PDF-`); `targetDate` within −30…+30 days of today IST; unknown keys rejected |
| Success | `202 {verificationId, status: "QUEUED", statusUrl}`; `200` with the same body when `clientRequestId` was already used (idempotent) |
| Errors | 400 `VALIDATION_ERROR`; 404 `NOT_FOUND` (upload ticket/object missing); 415 `UNSUPPORTED_FILE` (magic bytes mismatch); 429; 503 |

<!-- K-04: createVerification 202 -->
```http
POST /v1/verifications
{"uploadId":"upl_Q3h7mA2xT9kLpVwB4nR8cE","clientRequestId":"6f1c1b0e-8d3a-4f6e-9a55-3d3a0c2f7b11","uiLanguage":"hi",
 "query":{"districtCode":"UP-LKO","classLevel":3,"schoolCategory":"GOVERNMENT","targetDate":"2026-12-21"}}

202 Accepted
{"verificationId":"ver_k9TqE2mZ7xWcB1nVdA4rHs","status":"QUEUED","statusUrl":"/v1/verifications/ver_k9TqE2mZ7xWcB1nVdA4rHs/status"}
```

### 3.4 `GET /v1/verifications/{id}/status`

`200 {verificationId, status, stageIndex (0–4), failure|null, updatedAt}`. Stage index: `QUEUED 0`, `OCR_RUNNING 1`, `EXTRACTING 2`, `VERIFYING 3`, `COMPLETE 4`. Items stuck in a non-terminal state for > 5 minutes are reported as `FAILED` with `TIMEOUT` (computed on read). `404` after expiry or deletion.

### 3.5 `GET /v1/verifications/{id}`

Returns the `Verification` resource: query echo, `document` summary, `extraction` (what we read, with quotes), `result` when `COMPLETE`, `engineVersion`, timestamps. While not complete, `result` is `null`. Uses a strongly consistent read.

Example (**SYNTHETIC** result for a document whose class range was altered):

<!-- K-04: getVerification 200 -->
```json
{
  "verificationId": "ver_k9TqE2mZ7xWcB1nVdA4rHs",
  "status": "COMPLETE",
  "query": { "districtCode": "UP-LKO", "classLevel": 3, "schoolCategory": "GOVERNMENT", "targetDate": "2026-12-21" },
  "document": { "mimeType": "image/jpeg", "sizeBytes": 482113, "pages": 1, "ocrProvider": "tesseract", "ocrMeanConfidence": 78.2 },
  "result": {
    "verdict": "CONFLICT",
    "reasonCodes": ["CONFLICT_FIELD_DIFFERS"],
    "warnings": [],
    "matchedOrderId": "syn-lko-dm-20261217-timing-01",
    "successorOrderId": null,
    "applicableOrderIds": ["syn-lko-dm-20261217-timing-01"],
    "lookalikeOrderIds": [],
    "diffs": [{
      "field": "classRange", "clauseId": "c1",
      "uploadedValue": { "lo": 1, "hi": 8 }, "officialValue": { "lo": 0, "hi": 12 },
      "uploadedEvidenceId": "ev-u-3", "officialEvidenceId": "ev-o-2"
    }],
    "indexSnapshot": { "indexedAt": "2026-12-19T10:00:00Z", "orderCount": 3, "verdictEligibleCount": 2, "corpusRevision": "abc1234" },
    "generatedAt": "2026-12-19T10:03:12Z"
  },
  "engineVersion": "engine-1.0.0",
  "createdAt": "2026-12-19T10:03:02Z", "completedAt": "2026-12-19T10:03:12Z", "expiresAt": "2026-12-26T10:03:02Z"
}
```

### 3.6 `DELETE /v1/verifications/{id}`

`204` always when the id is well-formed (deleted or never existed). Deletes the item and the uploaded object. The OCR cache entry (hash-keyed, 7 days) is left to lifecycle expiry because other identical uploads may share it.

### 3.7 `GET /v1/verifications/{id}/ocr`

`200` OCR document `{provider, meanConfidence, pages:[{page, widthPx, heightPx, lines:[{lineId, text, confidence, bbox|null}]}]}`. `409 NOT_READY` before OCR finishes. Used for highlighting quotes. `bbox` values are 0–1 fractions of the page; `null` for the `bedrock-vision` provider.

### 3.8 `GET /v1/verifications/{id}/evidence`

`200 {verificationId, evidence: EvidenceItem[], trace: RuleTrace[], officialSources: [...]}`. `409 NOT_READY` unless `COMPLETE`. The `evidence[]` and `trace[]` equal what is stored in `result` (same objects), exposed separately so the UI can lazy-load them.

### 3.9 Assisted review (M4): `POST /v1/verifications/{id}/corrections`, `GET /v1/verifications/{id}/review`

| Item | Value |
|---|---|
| Purpose | Let a person type `issueDate` or `orderNumber` that the document shows but OCR could not read |
| Body | `{"field": "issueDate" \| "orderNumber", "value": "…", "enteredBy": string \| null, "note": string \| null}`; unknown keys refused; `issueDate` as `YYYY-MM-DD` |
| Success | `201` with the review view: per field the `OCR_EXTRACTED`, `USER_ENTERED` and `SOURCE_VERIFIED` values, the correction history, the OCR-only `result` and the `assistedResult` |
| Errors | 400 `VALIDATION_ERROR`; 404; 409 `NOT_READY` until `COMPLETE` with an extraction (an unreadable document has none); 429; 503 `SERVICE_PAUSED` |

Rules H-0..H-2 (BACKEND 6.11): an entry contradicting a readable value is not used (`REVIEW_USER_ENTRY_CONFLICT`); a used entry only selects the saved order to compare against (`W_USER_ENTERED_VALUE_USED`); a definite assisted result needs the document's own instruction to agree with that order, otherwise `REVIEW_USER_ENTRY_UNCONFIRMED`. `result` never changes.

**Local upload target (dev server only).** With in-memory adapters the ticket's `url` (and each render's) is `PUT http://127.0.0.1:<port>/local-uploads/<uploadId>/{original|p<N>.png}` with the raw bytes; it accepts at most the declared size and answers `204`. It does not exist when deployed.

## 4. Official-order APIs

### 4.1 `GET /v1/districts/{districtCode}/orders`

| Query param | Type | Notes |
|---|---|---|
| `date` | `DateOnly` | optional |
| `classLevel` | 0–12 | optional |
| `schoolCategory` | `GOVERNMENT\|AIDED\|PRIVATE_RECOGNISED\|NOT_SURE` | optional |

Behaviour: always returns `orders` (verdict-eligible, `ACTIVE`) and `knownLeads` (everything else, informational). When **all three** filter parameters are given, also returns `governing: [{orderId, clauseId}]` computed by the same engine function used in verification (`findGoverningClauses`) and `governingWarnings`. **An empty `governing` means "no indexed order found"**; the response contains no statement about school being open.
Errors: 400 for partial filters (e.g. `classLevel` without `date`) or invalid values; 404 for unknown district.

### 4.2 `GET /v1/orders/{orderId}` → `OrderPublic`

Contains clauses, relations (with `basis`), sources (`SourcePublic`: URLs, `retrievedAt`, `sha256`, `hasSavedCopy`), `evidenceTier`, `verdictEligible`, `reviewed` boolean (reviewer names are not exposed), and `inForceToday` (added 20 Dec 2026 for TESTING FX-H02; additive): a derived display flag, true when the order is ACTIVE and at least one clause's stated validity (or the issue date when no start is stated) includes today in IST. It ignores supersession (see `relations`) and is never stored. `404` if not found.

### 4.3 `GET /v1/orders/{orderId}/history` → `{orderId, revisions: [{revision, updatedAt, contentHash, changeSummary}]}` newest first.

### 4.4 `GET /v1/orders/{orderId}/superseding` → `{orderId, successors: [{orderId, relationType, basis, scope, issueDate}]}`. Derived only from curator-recorded relations whose `targetOrderId` equals this order. **Never inferred from dates.**

### 4.5 `GET /v1/orders/{orderId}/sources/{sourceId}/file`

`200 {url (presigned GET, 5 min), expiresAt, sha256, officialPageUrl, officialFileUrl, retrievedAt}`; `404` when the source has no saved copy. Lets the UI show "our saved copy" next to the official page link so users can check for themselves.

## 5. Administrative APIs (SigV4, direct endpoint only)

All admin writes: validate the whole order ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) §4.4), create a new immutable revision, recompute `verdictEligible`, update `INDEX#UP-LKO`, and write an audit record (`auditId` returned). Failure returns the full list of validation issues.

### 5.1 `POST /v1/admin/orders`
Body `OrderInput`. `201 AdminOrderResult {orderId, revision:1, verdictEligible, ineligibleReasons[], contentHash, auditId}`. Errors: 400, 403, 409 `ALREADY_EXISTS`. Rejects `synthetic: true` when `STAGE=prod`.

### 5.2 `PATCH /v1/admin/orders/{orderId}`
Header `If-Match: <current revision>` (optimistic concurrency). Body `OrderPatch` (+ `changeSummary` ≥ 5 chars). Rejects changes to `orderId`/`districtCode`. `200 AdminOrderResult`; 412 `REVISION_MISMATCH`.

### 5.3 `POST /v1/admin/orders/{orderId}/sources`
Body `SourceInput`. Precondition: the operator has already uploaded the original into `s3://<corpus>/orders/<orderId>/<sourceId>.<ext>`. The API recomputes SHA-256 of that object and rejects when it differs from `sha256`. `201`.

### 5.4 `POST /v1/admin/orders/{orderId}/relations`
Body `Relation`. The path order is the **acting** (newer) order. Rules: target exists, same district, `target.issueDate ≤ acting.issueDate`, no cycles; `basis=STATED_IN_ORDER` ⇒ `evidenceQuote` required; `basis=CURATOR_INFERENCE` ⇒ `rationale ≥ 30 chars`. This is the only way an order becomes "superseded". `201`.

### 5.5 `POST /v1/admin/verifications/{id}/reprocess`
Resets a non-expired verification to `QUEUED`, invokes `process`, reuses cached OCR. `202`. Used after a corpus correction to re-evaluate a shared result (previous `result` is overwritten; audit written).

## 6. Status code summary

| Code | Used for |
|---|---|
| 200 | Reads; idempotent repeat of create; admin patch |
| 201 | Upload ticket; admin creates |
| 202 | Verification queued; reprocess |
| 204 | Delete |
| 400 | `VALIDATION_ERROR` (with `details`) |
| 403 | `FORBIDDEN` (admin without IAM permission; edge-blocked admin paths) |
| 404 | `NOT_FOUND` (also used for expired/deleted verifications; never reveals which) |
| 409 | `NOT_READY`, `ALREADY_EXISTS` |
| 412 | `REVISION_MISMATCH` |
| 413 | `FILE_TOO_LARGE` |
| 415 | `UNSUPPORTED_FILE` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL` (generic) |
| 503 | `DAILY_CAPACITY_REACHED`, `SERVICE_PAUSED` (`pause` flag), degraded readiness |

## 7. Contract-to-model consistency

| API object | Source of truth | Check |
|---|---|---|
| `Verdict`, `ReasonCode`, `WarningCode` enums | `packages/shared/src/enums.ts` | A test asserts that the enum values in `openapi.yaml` equal the zod enums |
| `OrderPublic`, `Clause`, `Relation` | zod `OfficialOrder` ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) §4.3) | Contract test serialises fixtures and validates against both zod and OpenAPI schemas |
| `Verification`, `VerificationResult`, `ExtractedDocument` | zod `Verification` ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) §5) | same |
| Error codes | `packages/shared/src/errors.ts` | same |
| No forbidden fields | OpenAPI + zod | Test greps both for `schoolOpen\|isClosed\|isFake\|genuine\|forged` and fails if present |

## 8. Security notes specific to the API

* Public routes carry no secrets and no PII requirements; `verificationId` entropy is 128 bits.
* Admin routes are unreachable from the public origin (CloudFront Function returns 403) and need SigV4.
* All inputs are validated with zod before use; the API never echoes unvalidated user input in errors.
* `OPTIONS`/CORS: not required for `/v1/*` (same origin). The S3 bucket CORS allows only the CloudFront origin for `POST`.
* Full threat model: [COST_AND_SECURITY.md](COST_AND_SECURITY.md) §4.

## 9. OpenAPI 3.1 document (generated copy of `openapi/openapi.yaml`)

The copy below is generated by `docs/append-openapi.sh` from the YAML file; if they ever differ, the YAML file wins.

```yaml
openapi: 3.1.0
info:
  title: Kal School Hai? API
  version: 1.0.0
  summary: Compare an uploaded school circular with a curated index of official Lucknow orders.
  description: |
    Public, anonymous endpoints for parents plus IAM-protected administrative endpoints.

    **Safety contract.** No response contains a field named `schoolOpen`, `isClosed`, `isFake` or
    `genuine`. `UNVERIFIED` never means "false". Results compare against saved copies of official
    orders and are **not** real-time government verification.

    Companion documents: DATABASE_SCHEMA.md (data model), BACKEND_SPECIFICATION.md (rules).
  license:
    name: Hackathon project, licence to be chosen by the team
    identifier: MIT
servers:
  - url: https://{cloudfrontDomain}
    description: Public site; /v1/* is proxied to API Gateway. /v1/admin/* is blocked at this origin.
    variables:
      cloudfrontDomain:
        default: dxxxxxxxxxxxxx.cloudfront.net
  - url: https://{apiId}.execute-api.{region}.amazonaws.com
    description: Direct API endpoint. Required for /v1/admin/* (SigV4).
    variables:
      apiId:
        default: abcdef1234
      region:
        default: ap-south-1
        description: The Indian region chosen at deployment (ap-south-1 or ap-south-2).
tags:
  - name: System
  - name: Uploads
  - name: Verifications
  - name: Review
  - name: Orders
  - name: Admin
security: []
paths:
  /v1/health:
    get:
      tags: [System]
      operationId: getHealth
      summary: Liveness check (no dependencies touched)
      responses:
        '200':
          description: Process is alive
          content:
            application/json:
              schema:
                type: object
                required: [status, engineVersion, deployment]
                properties:
                  status: { type: string, const: ok }
                  engineVersion: { type: string, examples: ['engine-1.0.0'] }
                  deployment: { $ref: '#/components/schemas/DeploymentInfo' }
  /v1/ready:
    get:
      tags: [System]
      operationId: getReady
      summary: Readiness check (DynamoDB, S3 and index reachable)
      responses:
        '200':
          description: Ready
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Readiness' }
        '503':
          description: A dependency is unavailable
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Readiness' }
  /v1/districts/{districtCode}/index-status:
    get:
      tags: [System, Orders]
      operationId: getIndexStatus
      summary: How fresh is the saved-order index?
      description: Drives the "Last updated" banner. Never implies live monitoring.
      parameters:
        - $ref: '#/components/parameters/DistrictCode'
      responses:
        '200':
          description: Index metadata
          content:
            application/json:
              schema: { $ref: '#/components/schemas/IndexStatus' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/uploads:
    post:
      tags: [Uploads]
      operationId: requestUpload
      summary: Request upload targets for one circular and its page images
      description: |
        Rate limit: 10 requests per hour per client (hashed IP) and a global daily cap
        (`DAILY_CAPACITY_REACHED`). The returned POST policy makes S3 itself enforce the size and
        content type. The server re-checks size, SHA-256 and magic bytes when the verification is created.

        Contract C5 (M3-0, built in M4): the request declares the original and, for a PDF, a PNG render
        of each page that has no usable text layer. Each gets its own target. The M1 single-object form
        (`{contentType, sizeBytes, sha256}`) is still accepted and means an original without renders.
        On the local dev server the targets are `PUT` URLs on the server itself (`/local-uploads/...`)
        that stand in for S3; deployed, they are presigned S3 POSTs.
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/UploadRequest' }
            example:
              original:
                contentType: application/pdf
                sizeBytes: 482113
                sha256: 3b2c0f9d6a1e4c5b8f7a6d5e4c3b2a190f8e7d6c5b4a39281706f5e4d3c2b1a0
                pageCount: 1
              renders:
                - page: 1
                  sizeBytes: 912004
                  sha256: 0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9
      responses:
        '201':
          description: Upload ticket
          content:
            application/json:
              schema: { $ref: '#/components/schemas/UploadTicket' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '413': { $ref: '#/components/responses/FileTooLarge' }
        '429': { $ref: '#/components/responses/RateLimited' }
        '503': { $ref: '#/components/responses/CapacityReached' }
  /v1/verifications:
    post:
      tags: [Verifications]
      operationId: createVerification
      summary: Start verification of an uploaded circular
      description: |
        Idempotent on `clientRequestId` (24 h): a repeat returns the original `verificationId` with
        200 instead of 202. Rate limit: 10 per hour per client.
        Preconditions checked synchronously: the S3 object exists, size matches, magic bytes match
        the declared type.
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/CreateVerificationRequest' }
            example:
              uploadId: upl_Q3h7mA2xT9kLpVwB4nR8cE
              clientRequestId: 6f1c1b0e-8d3a-4f6e-9a55-3d3a0c2f7b11
              uiLanguage: hi
              query:
                districtCode: UP-LKO
                classLevel: 3
                schoolCategory: GOVERNMENT
                targetDate: '2026-12-21'
      responses:
        '202':
          description: Accepted and queued
          content:
            application/json:
              schema: { $ref: '#/components/schemas/VerificationAccepted' }
        '200':
          description: Duplicate request (same clientRequestId)
          content:
            application/json:
              schema: { $ref: '#/components/schemas/VerificationAccepted' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
        '415': { $ref: '#/components/responses/UnsupportedFile' }
        '429': { $ref: '#/components/responses/RateLimited' }
        '503': { $ref: '#/components/responses/CapacityReached' }
  /v1/verifications/{verificationId}/status:
    get:
      tags: [Verifications]
      operationId: getVerificationStatus
      summary: Cheap processing-status poll
      description: Poll every 1.5 s for the first 20 s, then every 3 s. Stop on COMPLETE or FAILED.
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      responses:
        '200':
          description: Current status
          content:
            application/json:
              schema: { $ref: '#/components/schemas/VerificationStatus' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/verifications/{verificationId}:
    get:
      tags: [Verifications]
      operationId: getVerification
      summary: Full verification resource, including the result when COMPLETE
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      responses:
        '200':
          description: Verification
          content:
            application/json:
              schema: { $ref: '#/components/schemas/Verification' }
        '404': { $ref: '#/components/responses/NotFound' }
    delete:
      tags: [Verifications]
      operationId: deleteVerification
      summary: Delete a verification and its uploaded file now
      description: The unguessable id acts as the capability. Idempotent.
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      responses:
        '204':
          description: Deleted (or did not exist)
  /v1/verifications/{verificationId}/ocr:
    get:
      tags: [Verifications]
      operationId: getVerificationOcr
      summary: OCR lines with page, confidence and bounding boxes
      description: Used to highlight the quoted text on the page preview. 409 until OCR has finished.
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      responses:
        '200':
          description: OCR document
          content:
            application/json:
              schema: { $ref: '#/components/schemas/OcrDocument' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/NotReady' }
  /v1/verifications/{verificationId}/evidence:
    get:
      tags: [Verifications]
      operationId: getVerificationEvidence
      summary: Evidence chain and rule trace behind the verdict
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      responses:
        '200':
          description: Evidence
          content:
            application/json:
              schema: { $ref: '#/components/schemas/EvidenceBundle' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/NotReady' }
  /v1/verifications/{verificationId}/corrections:
    post:
      tags: [Review]
      operationId: addCorrection
      summary: Type a critical field the document shows but OCR could not read (assisted review)
      description: |
        Stored as `USER_ENTERED` beside the unchanged OCR value and its evidence, with who typed it and
        when. A later entry for the same field supersedes the earlier one; both stay in the history.
        The entry is used only to find the saved official order to compare against. It is not used when
        it contradicts a readable value (`REVIEW_USER_ENTRY_CONFLICT`, rule H-1). A definite assisted
        result needs the document's own readable instruction to agree with that order (rule H-2);
        otherwise `REVIEW_USER_ENTRY_UNCONFIRMED`. The OCR-only `result` never changes. Accepted once
        the verification is `COMPLETE` with an extraction (409 before; also 409 for an unreadable
        document). Rate-limited like uploads.
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/CorrectionRequest' }
            example: { field: issueDate, value: '2026-12-17', enteredBy: Parent, note: Date is handwritten }
      responses:
        '201':
          description: The review after this entry
          content:
            application/json:
              schema: { $ref: '#/components/schemas/ReviewView' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/NotReady' }
        '429': { $ref: '#/components/responses/RateLimited' }
        '503': { $ref: '#/components/responses/CapacityReached' }
  /v1/verifications/{verificationId}/review:
    get:
      tags: [Review]
      operationId: getReview
      summary: OCR, typed and source-verified values side by side, with the correction history
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      responses:
        '200':
          description: Review
          content:
            application/json:
              schema: { $ref: '#/components/schemas/ReviewView' }
        '404': { $ref: '#/components/responses/NotFound' }
        '409': { $ref: '#/components/responses/NotReady' }
  /v1/districts/{districtCode}/orders:
    get:
      tags: [Orders]
      operationId: listOrders
      summary: List indexed orders, optionally those that govern a class, school type and date
      description: |
        With `date`, `classLevel` and `schoolCategory` all given, returns `governing` orders computed by
        the same engine function as verification. An empty `governing` list means
        **"no indexed order found"**, which says nothing about whether school is open.
        Orders that are not verdict-eligible are returned in `knownLeads`.
      parameters:
        - $ref: '#/components/parameters/DistrictCode'
        - name: date
          in: query
          schema: { $ref: '#/components/schemas/DateOnly' }
        - name: classLevel
          in: query
          schema: { $ref: '#/components/schemas/ClassLevel' }
        - name: schoolCategory
          in: query
          schema: { $ref: '#/components/schemas/UserSchoolCategory' }
      responses:
        '200':
          description: Orders
          content:
            application/json:
              schema: { $ref: '#/components/schemas/OrderList' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/orders/{orderId}:
    get:
      tags: [Orders]
      operationId: getOrder
      summary: One official order (public view)
      parameters:
        - $ref: '#/components/parameters/OrderId'
      responses:
        '200':
          description: Order
          content:
            application/json:
              schema: { $ref: '#/components/schemas/OrderPublic' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/orders/{orderId}/history:
    get:
      tags: [Orders]
      operationId: getOrderHistory
      summary: Immutable revision history of an order record
      parameters:
        - $ref: '#/components/parameters/OrderId'
      responses:
        '200':
          description: Revisions, newest first
          content:
            application/json:
              schema:
                type: object
                required: [orderId, revisions]
                properties:
                  orderId: { type: string }
                  revisions:
                    type: array
                    items: { $ref: '#/components/schemas/OrderRevisionSummary' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/orders/{orderId}/superseding:
    get:
      tags: [Orders]
      operationId: getSupersedingOrders
      summary: Orders that explicitly supersede, amend, extend or revoke this one
      description: Derived from relations recorded by curators. Never derived from publication dates alone.
      parameters:
        - $ref: '#/components/parameters/OrderId'
      responses:
        '200':
          description: Related orders
          content:
            application/json:
              schema:
                type: object
                required: [orderId, successors]
                properties:
                  orderId: { type: string }
                  successors:
                    type: array
                    items: { $ref: '#/components/schemas/SuccessorLink' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/orders/{orderId}/sources/{sourceId}/file:
    get:
      tags: [Orders]
      operationId: getOrderSourceFile
      summary: Short-lived link to our saved copy of the official file
      parameters:
        - $ref: '#/components/parameters/OrderId'
        - name: sourceId
          in: path
          required: true
          schema: { type: string, pattern: '^s[0-9]{1,2}$' }
      responses:
        '200':
          description: Presigned GET URL valid for 5 minutes
          content:
            application/json:
              schema:
                type: object
                required: [url, expiresAt, sha256, officialPageUrl, retrievedAt]
                properties:
                  url: { type: string, format: uri }
                  expiresAt: { type: string, format: date-time }
                  sha256: { $ref: '#/components/schemas/Sha256' }
                  officialPageUrl: { type: string, format: uri }
                  officialFileUrl: { type: [string, 'null'], format: uri }
                  retrievedAt: { type: string, format: date-time }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/admin/orders:
    post:
      tags: [Admin]
      operationId: adminCreateOrder
      summary: Add an official order
      description: |
        Requires SigV4 (`execute-api:Invoke`). Validates the full order (DATABASE_SCHEMA.md §4.4),
        writes `CURRENT` and `REV#0001`, an audit record, and updates the index metadata.
        Calls through CloudFront are rejected at the edge (403).
      security: [{ sigv4: [] }]
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/OrderInput' }
      responses:
        '201':
          description: Created
          content:
            application/json:
              schema: { $ref: '#/components/schemas/AdminOrderResult' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '409': { $ref: '#/components/responses/AlreadyExists' }
  /v1/admin/orders/{orderId}:
    patch:
      tags: [Admin]
      operationId: adminUpdateOrder
      summary: Update order metadata and clauses (creates a new revision)
      security: [{ sigv4: [] }]
      parameters:
        - $ref: '#/components/parameters/OrderId'
        - name: If-Match
          in: header
          required: true
          description: Current `revision` as a string. Mismatch returns 412.
          schema: { type: string, pattern: '^[0-9]+$' }
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/OrderPatch' }
      responses:
        '200':
          description: Updated
          content:
            application/json:
              schema: { $ref: '#/components/schemas/AdminOrderResult' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
        '412': { $ref: '#/components/responses/PreconditionFailed' }
  /v1/admin/orders/{orderId}/sources:
    post:
      tags: [Admin]
      operationId: adminAddSource
      summary: Add an official source (and its saved file) to an order
      description: |
        The file is uploaded beforehand to the corpus bucket by the operator script; this call records
        `fileKey` and verifies the stored object's SHA-256 equals `sha256`.
      security: [{ sigv4: [] }]
      parameters:
        - $ref: '#/components/parameters/OrderId'
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/SourceInput' }
      responses:
        '201':
          description: Added
          content:
            application/json:
              schema: { $ref: '#/components/schemas/AdminOrderResult' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/admin/orders/{orderId}/relations:
    post:
      tags: [Admin]
      operationId: adminAddRelation
      summary: Record that this order supersedes, amends, extends or revokes another
      description: |
        The only way supersession enters the system. `basis = STATED_IN_ORDER` needs an evidence quote;
        `basis = CURATOR_INFERENCE` needs a written rationale and is labelled as such to parents.
      security: [{ sigv4: [] }]
      parameters:
        - $ref: '#/components/parameters/OrderId'
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/Relation' }
      responses:
        '201':
          description: Added
          content:
            application/json:
              schema: { $ref: '#/components/schemas/AdminOrderResult' }
        '400': { $ref: '#/components/responses/ValidationError' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
  /v1/admin/verifications/{verificationId}/reprocess:
    post:
      tags: [Admin]
      operationId: adminReprocessVerification
      summary: Re-run extraction and verification (for example after a corpus fix)
      description: Reuses the cached OCR if present. Resets status to QUEUED. Allowed only before the record's TTL.
      security: [{ sigv4: [] }]
      parameters:
        - $ref: '#/components/parameters/VerificationId'
      responses:
        '202':
          description: Re-queued
          content:
            application/json:
              schema: { $ref: '#/components/schemas/VerificationAccepted' }
        '403': { $ref: '#/components/responses/Forbidden' }
        '404': { $ref: '#/components/responses/NotFound' }
components:
  securitySchemes:
    sigv4:
      type: apiKey
      in: header
      name: Authorization
      description: AWS Signature Version 4 (service `execute-api`, the deployment region). API Gateway `AWS_IAM` authorizer.
  parameters:
    DistrictCode:
      name: districtCode
      in: path
      required: true
      schema: { $ref: '#/components/schemas/DistrictCode' }
    OrderId:
      name: orderId
      in: path
      required: true
      schema: { type: string, pattern: '^[a-z0-9]+(-[a-z0-9]+){2,8}$', examples: ['lko-dm-20261217-timing-01'] }
    VerificationId:
      name: verificationId
      in: path
      required: true
      schema: { $ref: '#/components/schemas/VerificationId' }
  responses:
    ValidationError:
      description: Request failed validation (`VALIDATION_ERROR`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    NotFound:
      description: Not found or expired (`NOT_FOUND`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    NotReady:
      description: Processing has not reached the required stage (`NOT_READY`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    RateLimited:
      description: Too many requests (`RATE_LIMITED`). Honour `Retry-After`.
      headers:
        Retry-After:
          schema: { type: integer }
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    CapacityReached:
      description: |
        New work refused: the daily verification cap is reached (`DAILY_CAPACITY_REACHED`), or new
        uploads, verifications and corrections are paused by the runtime flag `pause=true`
        (`SERVICE_PAUSED`). Reads keep working in both cases.
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    FileTooLarge:
      description: Declared size above 8 MB (`FILE_TOO_LARGE`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    UnsupportedFile:
      description: Type not allowed or bytes do not match the declared type (`UNSUPPORTED_FILE`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    Forbidden:
      description: Not authorised (`FORBIDDEN`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    AlreadyExists:
      description: Order id already exists (`ALREADY_EXISTS`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
    PreconditionFailed:
      description: Revision mismatch (`REVISION_MISMATCH`)
      content:
        application/json:
          schema: { $ref: '#/components/schemas/Error' }
  schemas:
    Error:
      type: object
      required: [error]
      properties:
        error:
          type: object
          required: [code, message, requestId]
          properties:
            code:
              type: string
              enum:
                - VALIDATION_ERROR
                - NOT_FOUND
                - NOT_READY
                - RATE_LIMITED
                - DAILY_CAPACITY_REACHED
                - FILE_TOO_LARGE
                - UNSUPPORTED_FILE
                - FORBIDDEN
                - ALREADY_EXISTS
                - REVISION_MISMATCH
                - SERVICE_PAUSED
                - INTERNAL
            message: { type: string, description: Safe, human-readable. No stack traces or internal ids. }
            requestId: { type: string }
            details:
              type: array
              items:
                type: object
                required: [path, issue]
                properties:
                  path: { type: string }
                  issue: { type: string }
    DeploymentInfo:
      type: object
      description: Non-sensitive facts that prove the request ran on AWS Lambda against AWS data stores. No account IDs, ARNs or secrets.
      required: [region, runtime, adapters, stage, requestId]
      properties:
        region: { type: [string, 'null'], description: 'From AWS_REGION. null on the local dev server (no region literal is ever substituted).', examples: [ap-south-1] }
        runtime: { type: string, description: From AWS_EXECUTION_ENV, examples: [AWS_Lambda_nodejs26.x] }
        adapters: { type: string, enum: [aws, sam-aws-data, memory], description: '`aws` when deployed (the deployed stack never runs in-memory adapters); `sam-aws-data` when the functions run under SAM Local with the real S3, DynamoDB and SSM (Mode B, never deployed); `memory` only on the local dev server.' }
        stage: { type: string, enum: [dev, prod] }
        requestId: { type: string, description: The Lambda awsRequestId; also returned as header x-ksh-request-id. }
    Readiness:
      type: object
      required: [status, checks, deployment]
      properties:
        status: { type: string, enum: [ready, degraded] }
        deployment: { $ref: '#/components/schemas/DeploymentInfo' }
        checks:
          type: object
          required: [orders, verifications, dataBucket, index]
          properties:
            orders: { type: boolean }
            verifications: { type: boolean }
            dataBucket: { type: boolean }
            index: { type: boolean }
    DistrictCode: { type: string, enum: [UP-LKO] }
    DateOnly: { type: string, pattern: '^\d{4}-\d{2}-\d{2}$', examples: ['2026-12-21'] }
    TimeConstraint:
      type: object
      description: A stated time rule. `op` preserves the document's wording; AFTER (strictly later than) is never converted to AT_OR_AFTER.
      required: [op, time]
      additionalProperties: false
      properties:
        op: { type: string, enum: [AFTER, AT_OR_AFTER, AT, BEFORE, AT_OR_BEFORE] }
        time: { $ref: '#/components/schemas/TimeOfDay' }
    TimeOfDay: { type: string, pattern: '^([01]\d|2[0-3]):[0-5]\d$', examples: ['09:30'] }
    ClassLevel: { type: integer, minimum: 0, maximum: 12, description: '0 = pre-primary group, 1 to 12 = Class 1 to 12' }
    ClassRange:
      type: object
      required: [lo, hi]
      properties:
        lo: { $ref: '#/components/schemas/ClassLevel' }
        hi: { $ref: '#/components/schemas/ClassLevel' }
    UserSchoolCategory: { type: string, enum: [GOVERNMENT, AIDED, PRIVATE_RECOGNISED, NOT_SURE] }
    OrderSchoolCategory: { type: string, enum: [ALL, GOVERNMENT, AIDED, PRIVATE_RECOGNISED] }
    Sha256: { type: string, pattern: '^[0-9a-f]{64}$' }
    VerificationId: { type: string, pattern: '^ver_[A-Za-z0-9_-]{22}$' }
    UploadId: { type: string, pattern: '^upl_[A-Za-z0-9_-]{22}$' }
    Verdict:
      type: string
      enum: [MATCH, CONFLICT, SUPERSEDED, UNVERIFIED, REVIEW_REQUIRED, NOT_APPLICABLE]
    ProcessingStatus:
      type: string
      enum: [QUEUED, OCR_RUNNING, EXTRACTING, VERIFYING, COMPLETE, FAILED]
    ReasonCode:
      type: string
      enum:
        - MATCH_EXACT
        - CONFLICT_FIELD_DIFFERS
        - SUPERSEDED_BY_EXPLICIT_RELATION
        - SUPERSEDED_BY_CURATOR_POLICY
        - UNVERIFIED_NO_MATCHING_ORDER
        - UNVERIFIED_LOOKALIKE_OF_INDEXED_ORDER
        - UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE
        - UNVERIFIED_INDEX_EMPTY
        - REVIEW_OCR_LOW_CONFIDENCE
        - REVIEW_MISSING_AUTHORITY
        - REVIEW_MISSING_ISSUE_DATE
        - REVIEW_MISSING_INSTRUCTION
        - REVIEW_AMBIGUOUS_FIELD
        - REVIEW_MULTIPLE_ORDERS_DETECTED
        - REVIEW_EXTRACTION_INVALID
        - REVIEW_UNGROUNDED_VALUE
        - REVIEW_AMBIGUOUS_ANCHOR
        - REVIEW_UNREADABLE_DOCUMENT
        - REVIEW_UNSCORED_OCR_DISAGREEMENT
        - REVIEW_SCHOOL_TYPE_NEEDED
        - REVIEW_EXCEPTION_UNRESOLVED
        - REVIEW_USER_ENTRY_CONFLICT
        - REVIEW_USER_ENTRY_UNCONFIRMED
        - NOT_APPLICABLE_DISTRICT
        - NOT_APPLICABLE_CLASS
        - NOT_APPLICABLE_SCHOOL_CATEGORY
    WarningCode:
      type: string
      enum:
        - W_CONTESTED_AUTHORITIES
        - W_INDEX_STALE
        - W_OPEN_ENDED_NO_END_DATE
        - W_EFFECTIVE_DATE_ASSUMED_FROM_ISSUE
        - W_SUPERSESSION_IS_CURATOR_READING
        - W_SCHOOL_NOTICE_NOT_COVERED
        - W_AI_EXTRACTION_UNAVAILABLE
        - W_UPLOAD_COVERS_PART_OF_ORDER
        - W_BOARD_SCOPE_NOT_CHECKED
        - W_SCHOOL_CATEGORY_EXCEPTION_NOTED
        - W_USER_ENTERED_VALUE_USED
    UploadOriginal:
      type: object
      required: [contentType, sizeBytes, sha256]
      additionalProperties: false
      properties:
        contentType: { type: string, enum: [image/jpeg, image/png, application/pdf] }
        sizeBytes: { type: integer, minimum: 1, maximum: 8388608 }
        sha256: { $ref: '#/components/schemas/Sha256' }
        pageCount: { type: integer, minimum: 1, description: PDF only, as counted by the browser; the worker recounts. }
    UploadRender:
      type: object
      required: [page, sizeBytes, sha256]
      additionalProperties: false
      properties:
        page: { type: integer, minimum: 1 }
        sizeBytes: { type: integer, minimum: 1 }
        sha256: { $ref: '#/components/schemas/Sha256' }
    UploadRequest:
      description: The set form (C5), or the M1 single-object form, which means an original with no renders.
      oneOf:
        - type: object
          required: [original]
          additionalProperties: false
          properties:
            original: { $ref: '#/components/schemas/UploadOriginal' }
            renders:
              type: array
              default: []
              description: PNG renders of PDF pages without usable text; each page at most once; none for an image.
              items: { $ref: '#/components/schemas/UploadRender' }
        - $ref: '#/components/schemas/UploadOriginal'
    UploadTarget:
      type: object
      required: [url, fields, method, maxBytes]
      properties:
        url: { type: string, format: uri }
        fields:
          type: object
          additionalProperties: { type: string }
          description: Form fields to send before the `file` part, in order (empty for a local PUT target).
        method: { type: string, enum: [POST, PUT], description: 'POST: presigned S3 form. PUT: local dev server only.' }
        maxBytes: { type: integer }
    UploadTicket:
      type: object
      required: [uploadId, url, fields, expiresAt, maxBytes]
      properties:
        uploadId: { $ref: '#/components/schemas/UploadId' }
        url: { type: string, format: uri }
        fields:
          type: object
          additionalProperties: { type: string }
          description: Form fields to send before the `file` part, in order.
        method: { type: string, enum: [POST, PUT] }
        expiresAt: { type: string, format: date-time, description: Ticket valid for 10 minutes. }
        maxBytes: { type: integer }
        renders:
          type: array
          items:
            allOf:
              - $ref: '#/components/schemas/UploadTarget'
              - type: object
                required: [page]
                properties:
                  page: { type: integer, minimum: 1 }
    VerificationQuery:
      type: object
      required: [districtCode, classLevel, schoolCategory, targetDate]
      additionalProperties: false
      properties:
        districtCode: { $ref: '#/components/schemas/DistrictCode' }
        classLevel: { $ref: '#/components/schemas/ClassLevel' }
        schoolCategory: { $ref: '#/components/schemas/UserSchoolCategory' }
        targetDate: { $ref: '#/components/schemas/DateOnly' }
    CreateVerificationRequest:
      type: object
      required: [uploadId, clientRequestId, query]
      additionalProperties: false
      properties:
        uploadId: { $ref: '#/components/schemas/UploadId' }
        clientRequestId: { type: string, format: uuid }
        uiLanguage: { type: string, enum: [en, hi], default: en }
        query: { $ref: '#/components/schemas/VerificationQuery' }
    VerificationAccepted:
      type: object
      required: [verificationId, status, statusUrl]
      properties:
        verificationId: { $ref: '#/components/schemas/VerificationId' }
        status: { $ref: '#/components/schemas/ProcessingStatus' }
        statusUrl: { type: string, examples: ['/v1/verifications/ver_Q3h7mA2xT9kLpVwB4nR8cE/status'] }
    Failure:
      type: object
      required: [code, message, retryable]
      properties:
        code:
          type: string
          enum: [UNSUPPORTED_FILE, TOO_MANY_PAGES, OCR_UNAVAILABLE, STORAGE_ERROR, TIMEOUT, INTERNAL]
        message: { type: string }
        retryable: { type: boolean }
    VerificationStatus:
      type: object
      required: [verificationId, status, updatedAt]
      properties:
        verificationId: { $ref: '#/components/schemas/VerificationId' }
        status: { $ref: '#/components/schemas/ProcessingStatus' }
        stageIndex: { type: integer, minimum: 0, maximum: 4, description: 'QUEUED=0 ... COMPLETE=4' }
        failure: { oneOf: [{ $ref: '#/components/schemas/Failure' }, { type: 'null' }] }
        updatedAt: { type: string, format: date-time }
    DocumentInfo:
      type: object
      required: [mimeType, sizeBytes]
      properties:
        mimeType: { type: string }
        sizeBytes: { type: integer }
        pages: { type: [integer, 'null'] }
        sha256: { $ref: '#/components/schemas/Sha256' }
        ocrProvider: { type: [string, 'null'], enum: [tesseract, pdf-text, fixture, textract, bedrock-vision, null] }
        ocrMeanConfidence: { type: [number, 'null'], minimum: 0, maximum: 100 }
    ExtractedField:
      type: object
      required: [status, value, quote, parsedBy]
      properties:
        status: { type: string, enum: [FOUND, AMBIGUOUS, ABSENT] }
        value: { description: Parsed, normalised value or null. }
        candidates: { type: array, items: {} }
        quote: { type: [string, 'null'], description: Verbatim OCR text. }
        page: { type: [integer, 'null'] }
        lineIds: { type: array, items: { type: string } }
        parsedBy: { type: string, enum: [RULES, LLM_CONFIRMED_BY_RULES, HUMAN_ENTERED] }
        ocrConfidence: { type: [number, 'null'] }
    ExtractedInstruction:
      type: object
      properties:
        instructionType: { $ref: '#/components/schemas/ExtractedField' }
        classRange: { $ref: '#/components/schemas/ExtractedField' }
        schoolCategories: { $ref: '#/components/schemas/ExtractedField' }
        effectiveFrom: { $ref: '#/components/schemas/ExtractedField' }
        effectiveTo: { $ref: '#/components/schemas/ExtractedField' }
        schoolStart: { $ref: '#/components/schemas/ExtractedField' }
        schoolEnd: { $ref: '#/components/schemas/ExtractedField' }
    ExtractedDocument:
      type: object
      properties:
        issuerAuthority: { $ref: '#/components/schemas/ExtractedField' }
        orderNumber: { $ref: '#/components/schemas/ExtractedField' }
        issueDate: { $ref: '#/components/schemas/ExtractedField' }
        districtMentioned: { $ref: '#/components/schemas/ExtractedField' }
        instructions:
          type: array
          items: { $ref: '#/components/schemas/ExtractedInstruction' }
        supersessionReferences:
          type: array
          items:
            type: object
            properties:
              rawText: { type: string }
              referencedDate: { type: [string, 'null'] }
              referencedNumber: { type: [string, 'null'] }
        exceptions:
          type: array
          description: Exceptions stated in the uploaded order (C12, additive). Absent in extractions made before engine-1.3.0; empty when none was found.
          items: { $ref: '#/components/schemas/ExtractedException' }
        signals:
          type: object
          properties:
            multipleOrderBlocksSuspected: { type: boolean }
            distinctIssueDatesFound: { type: integer }
            languageDetected: { type: string, enum: [hi, en, mixed] }
    ExtractedException:
      type: object
      required: [exceptionId, kind, text, page, lineIds, inDistributionList, holder, openEndedScope, scope, conditions]
      properties:
        exceptionId: { type: string, pattern: '^x[0-9]+$', examples: [x1] }
        kind: { type: string, enum: [NAMED_SCHOOL_PERMISSION, CATEGORY_UNCHANGED, NOT_COVERED] }
        text: { type: string, description: Display text of the whole sentence as read. }
        page: { type: [integer, 'null'] }
        lineIds: { type: array, items: { type: string } }
        inDistributionList: { type: boolean }
        holder: { $ref: '#/components/schemas/ExtractedField' }
        openEndedScope: { type: boolean, description: 'The wording leaves the set of schools open ("अन्य", "आदि", "etc.").' }
        scope:
          type: object
          properties:
            classRange: { $ref: '#/components/schemas/ExtractedField' }
            schoolCategories: { $ref: '#/components/schemas/ExtractedField' }
        conditions:
          type: object
          properties:
            effectiveFrom: { $ref: '#/components/schemas/ExtractedField' }
            effectiveTo: { $ref: '#/components/schemas/ExtractedField' }
            schoolStart: { $ref: '#/components/schemas/ExtractedField' }
            schoolEnd: { $ref: '#/components/schemas/ExtractedField' }
    Extraction:
      type: object
      required: [method, fields]
      properties:
        method: { type: string, enum: [BEDROCK_PLUS_RULES, RULES_ONLY] }
        fields: { $ref: '#/components/schemas/ExtractedDocument' }
        dropped:
          type: array
          items:
            type: object
            properties:
              field: { type: string }
              reason: { type: string, enum: [QUOTE_NOT_IN_OCR, VALUE_NOT_REPRODUCIBLE_FROM_QUOTE, SCHEMA_INVALID] }
    FieldDiff:
      type: object
      required: [field, uploadedValue, officialValue]
      properties:
        field:
          type: string
          enum: [issueDate, orderNumber, issuerAuthority, instructionType, classRange, schoolCategories, effectiveFrom, effectiveTo, schoolStart, schoolEnd]
        clauseId: { type: [string, 'null'] }
        uploadedValue: {}
        officialValue: {}
        uploadedEvidenceId: { type: [string, 'null'] }
        officialEvidenceId: { type: [string, 'null'] }
    RuleTrace:
      type: object
      required: [ruleId, outcome, detail]
      properties:
        ruleId: { type: string, examples: ['A-2'] }
        outcome: { type: string, enum: [PASS, FAIL, SKIP, INFO] }
        detail: { type: string }
        inputs: { type: object, additionalProperties: true }
    EvidenceItem:
      type: object
      required: [evidenceId, kind, labelKey]
      properties:
        evidenceId: { type: string }
        kind: { type: string, enum: [UPLOAD_FIELD, OCR_LINE, OFFICIAL_ORDER_FIELD, OFFICIAL_SOURCE, RELATION, RULE] }
        labelKey: { type: string }
        quote: { type: [string, 'null'] }
        ref:
          type: object
          additionalProperties: true
    IndexSnapshot:
      type: object
      required: [indexedAt, orderCount, verdictEligibleCount, corpusRevision]
      properties:
        indexedAt: { type: string, format: date-time }
        orderCount: { type: integer }
        verdictEligibleCount: { type: integer }
        corpusRevision: { type: string }
    VerificationResult:
      type: object
      required: [verdict, reasonCodes, warnings, applicableOrderIds, diffs, indexSnapshot, generatedAt]
      properties:
        verdict: { $ref: '#/components/schemas/Verdict' }
        reasonCodes:
          type: array
          minItems: 1
          items: { $ref: '#/components/schemas/ReasonCode' }
        warnings:
          type: array
          items: { $ref: '#/components/schemas/WarningCode' }
        matchedOrderId: { type: [string, 'null'] }
        successorOrderId: { type: [string, 'null'] }
        applicableOrderIds: { type: array, items: { type: string } }
        lookalikeOrderIds: { type: array, items: { type: string } }
        leadOrderIds:
          type: array
          description: Known leads (not verdict-eligible) with the same issue date and authority. Informational only.
          items: { type: string }
        notStatedInUpload:
          type: array
          items: { type: string }
        exceptionNotes:
          type: array
          description: Carve-outs stated in the matched or inspected order that relate to the query. Informational; never a verdict input.
          items:
            type: object
            properties:
              orderId: { type: string }
              exceptionId: { type: string }
              text: { type: string }
        boardCoverage: { type: [string, 'null'], enum: [ALL_BOARDS, SPECIFIED, NOT_STATED, null] }
        diffs:
          type: array
          items: { $ref: '#/components/schemas/FieldDiff' }
        indexSnapshot: { $ref: '#/components/schemas/IndexSnapshot' }
        generatedAt: { type: string, format: date-time }
    Verification:
      type: object
      required: [verificationId, status, query, createdAt, expiresAt, engineVersion]
      properties:
        verificationId: { $ref: '#/components/schemas/VerificationId' }
        status: { $ref: '#/components/schemas/ProcessingStatus' }
        failure: { oneOf: [{ $ref: '#/components/schemas/Failure' }, { type: 'null' }] }
        query: { $ref: '#/components/schemas/VerificationQuery' }
        document: { $ref: '#/components/schemas/DocumentInfo' }
        extraction: { oneOf: [{ $ref: '#/components/schemas/Extraction' }, { type: 'null' }] }
        result: { oneOf: [{ $ref: '#/components/schemas/VerificationResult' }, { type: 'null' }] }
        review: { oneOf: [{ $ref: '#/components/schemas/Review' }, { type: 'null' }], description: Assisted review; null until a correction is made. `result` stays the OCR-only result. }
        engineVersion: { type: string }
        processing:
          oneOf:
            - type: 'null'
            - type: object
              description: Where this verification actually ran. Used as demo evidence.
              required: [region, runtime, ocrProvider]
              properties:
                region: { type: string }
                runtime: { type: string }
                ocrProvider: { type: string, enum: [tesseract, pdf-text, fixture, textract, bedrock-vision] }
                lambdaRequestId: { type: string, description: The processing worker's own context.awsRequestId, persisted by the worker when it starts. Not the asynchronous-invoke acknowledgement id and not the public API request id. }
                ocrCacheHit: { type: boolean }
                durationMs: { type: integer }
        createdAt: { type: string, format: date-time }
        completedAt: { type: [string, 'null'], format: date-time }
        expiresAt: { type: string, format: date-time }
    CorrectionRequest:
      type: object
      required: [field, value]
      additionalProperties: false
      properties:
        field: { type: string, enum: [issueDate, orderNumber] }
        value: { type: string, minLength: 1, maxLength: 60, description: 'issueDate: YYYY-MM-DD. orderNumber: as printed.' }
        enteredBy: { type: [string, 'null'], maxLength: 80, description: Who typed it, as they describe themselves. }
        note: { type: [string, 'null'], maxLength: 280 }
    OcrSnapshot:
      type: object
      description: What the document showed for the field when the entry was made; never overwritten.
      required: [status, value, candidates, quote, page, lineIds]
      properties:
        status: { type: string, enum: [FOUND, AMBIGUOUS, ABSENT] }
        value: { type: [string, 'null'] }
        candidates: { type: array, items: { type: string } }
        quote: { type: [string, 'null'] }
        page: { type: [integer, 'null'] }
        lineIds: { type: array, items: { type: string } }
    Correction:
      type: object
      required: [correctionId, field, value, origin, enteredBy, note, enteredAt, ocr, outcome, supersededBy]
      properties:
        correctionId: { type: string, pattern: '^cor_[0-9]+$' }
        field: { type: string, enum: [issueDate, orderNumber] }
        value: { type: string }
        origin: { type: string, enum: [USER_ENTERED] }
        enteredBy: { type: [string, 'null'] }
        note: { type: [string, 'null'] }
        enteredAt: { type: string, format: date-time }
        ocr: { $ref: '#/components/schemas/OcrSnapshot' }
        outcome:
          type: string
          enum: [USED, SAME_AS_DOCUMENT, CONFLICTS_WITH_DOCUMENT]
          description: 'USED: fills a value OCR could not read. SAME_AS_DOCUMENT: equals the readable value. CONFLICTS_WITH_DOCUMENT: contradicts it (not used).'
        supersededBy: { type: [string, 'null'], description: A later entry for the same field; history is kept. }
    Review:
      type: object
      required: [corrections, assistedResult, updatedAt]
      properties:
        corrections: { type: array, items: { $ref: '#/components/schemas/Correction' } }
        assistedResult:
          oneOf: [{ $ref: '#/components/schemas/VerificationResult' }, { type: 'null' }]
          description: The result with the active entries as lookup anchors (warning W_USER_ENTERED_VALUE_USED; trace H-0..H-2). Null when no entry is used.
        updatedAt: { type: string, format: date-time }
    ValueOrigin:
      type: string
      enum: [OCR_EXTRACTED, USER_ENTERED, SOURCE_VERIFIED]
    ReviewView:
      type: object
      required: [verificationId, fields, corrections, result, assistedResult]
      properties:
        verificationId: { $ref: '#/components/schemas/VerificationId' }
        fields:
          type: array
          items:
            type: object
            required: [field, ocr, userEntered, official]
            properties:
              field: { type: string, enum: [issueDate, orderNumber] }
              ocr:
                oneOf:
                  - type: 'null'
                  - allOf:
                      - $ref: '#/components/schemas/OcrSnapshot'
                      - type: object
                        properties: { origin: { type: string, enum: [OCR_EXTRACTED] } }
              userEntered:
                oneOf:
                  - type: 'null'
                  - type: object
                    required: [origin, correctionId, value, enteredBy, enteredAt, outcome]
                    properties:
                      origin: { type: string, enum: [USER_ENTERED] }
                      correctionId: { type: string }
                      value: { type: string }
                      enteredBy: { type: [string, 'null'] }
                      enteredAt: { type: string, format: date-time }
                      outcome: { type: string, enum: [USED, SAME_AS_DOCUMENT, CONFLICTS_WITH_DOCUMENT] }
              official:
                oneOf:
                  - type: 'null'
                  - type: object
                    description: From the matched saved order (assisted result first, else the OCR-only result).
                    required: [origin, orderId, value, partial]
                    properties:
                      origin: { type: string, enum: [SOURCE_VERIFIED] }
                      orderId: { type: string }
                      value: { type: string }
                      partial: { type: boolean }
        corrections: { type: array, items: { $ref: '#/components/schemas/Correction' } }
        result: { $ref: '#/components/schemas/VerificationResult' }
        assistedResult: { oneOf: [{ $ref: '#/components/schemas/VerificationResult' }, { type: 'null' }] }
    EvidenceBundle:
      type: object
      required: [verificationId, evidence, trace]
      properties:
        verificationId: { $ref: '#/components/schemas/VerificationId' }
        evidence:
          type: array
          items: { $ref: '#/components/schemas/EvidenceItem' }
        trace:
          type: array
          items: { $ref: '#/components/schemas/RuleTrace' }
        officialSources:
          type: array
          items:
            type: object
            required: [orderId, sourceId, pageUrl, retrievedAt]
            properties:
              orderId: { type: string }
              sourceId: { type: string }
              pageUrl: { type: string, format: uri }
              fileUrl: { type: [string, 'null'], format: uri }
              retrievedAt: { type: [string, 'null'], format: date-time, description: null until our copy of the official file has been retrieved. }
              sha256: { oneOf: [{ $ref: '#/components/schemas/Sha256' }, { type: 'null' }], description: null until our copy has been hashed. }
    OcrLine:
      type: object
      required: [lineId, text, confidence]
      properties:
        lineId: { type: string, examples: ['p1-l07'] }
        text: { type: string }
        confidence: { type: [number, 'null'], minimum: 0, maximum: 100 }
        bbox:
          oneOf:
            - type: 'null'
            - type: object
              required: [left, top, width, height]
              properties:
                left: { type: number }
                top: { type: number }
                width: { type: number }
                height: { type: number }
    OcrDocument:
      type: object
      required: [provider, pages]
      properties:
        provider: { type: string, enum: [tesseract, pdf-text, fixture, textract, bedrock-vision] }
        meanConfidence: { type: [number, 'null'] }
        pages:
          type: array
          items:
            type: object
            required: [page, lines]
            properties:
              page: { type: integer }
              widthPx: { type: integer }
              heightPx: { type: integer }
              lines:
                type: array
                items: { $ref: '#/components/schemas/OcrLine' }
              source: { type: string, enum: [TEXT_LAYER, OCR], description: How the page was read (embedded PDF text or Tesseract OCR). }
              quality:
                type: object
                description: Deterministic text-layer quality check for the page (M3-0 design section 3).
                required: [usable, reasons]
                properties:
                  usable: { type: boolean }
                  reasons: { type: array, items: { type: string } }
              renderSha256: { $ref: '#/components/schemas/Sha256' }
    IndexStatus:
      type: object
      required: [districtCode, indexedAt, orderCount, verdictEligibleCount, isStale]
      properties:
        districtCode: { $ref: '#/components/schemas/DistrictCode' }
        indexedAt: { type: [string, 'null'], format: date-time }
        orderCount: { type: integer }
        verdictEligibleCount: { type: integer }
        isStale: { type: boolean, description: True when older than 24 hours or empty. }
        notice:
          type: string
          description: Fixed statement that results compare with saved copies and are not real-time.
    Clause:
      type: object
      required: [clauseId, instructionType, classRange, schoolCategories, effectiveFromStatus, effectiveToStatus]
      properties:
        clauseId: { type: string }
        instructionType: { type: string, enum: [CLOSED, REVISED_TIMING, ONLINE_PERMITTED, OTHER] }
        classRange: { $ref: '#/components/schemas/ClassRange' }
        schoolCategories:
          type: array
          minItems: 1
          items: { $ref: '#/components/schemas/OrderSchoolCategory' }
        boards:
          type: object
          description: Structured board coverage. Not used for matching; SPECIFIED adds W_BOARD_SCOPE_NOT_CHECKED.
          required: [coverage]
          properties:
            coverage: { type: string, enum: [ALL_BOARDS, SPECIFIED, NOT_STATED] }
            list: { type: array, items: { type: string } }
        schoolScopeWording: { type: [string, 'null'], description: The order's own wording for school coverage. }
        statedReason: { type: [string, 'null'], description: Reason as written; display only. }
        exceptions:
          type: array
          description: Informational carve-outs stated in the order. They never change a verdict and never imply a closure.
          items:
            type: object
            required: [exceptionId, subject, text]
            properties:
              exceptionId: { type: string }
              subject: { type: string, enum: [WINTER_VACATION, TIMING, OTHER] }
              effect: { type: string, enum: [UNCHANGED, NOT_COVERED_BY_THIS_CLAUSE] }
              schoolLabel: { type: [string, 'null'], description: 'Label as written, e.g. PARISHADIYA.' }
              mappedCategories: { type: array, items: { $ref: '#/components/schemas/OrderSchoolCategory' }, description: Curator mapping; null/empty if unmapped. }
              text: { type: string }
        effectiveFrom: { oneOf: [{ $ref: '#/components/schemas/DateOnly' }, { type: 'null' }] }
        effectiveFromStatus: { type: string, enum: [STATED, NOT_STATED, UNKNOWN] }
        effectiveTo: { oneOf: [{ $ref: '#/components/schemas/DateOnly' }, { type: 'null' }] }
        effectiveToStatus: { type: string, enum: [STATED, NOT_STATED, UNKNOWN] }
        schoolStart: { oneOf: [{ $ref: '#/components/schemas/TimeConstraint' }, { type: 'null' }] }
        schoolEnd: { oneOf: [{ $ref: '#/components/schemas/TimeConstraint' }, { type: 'null' }], description: null means the closing time is not stated. }
        conditions: { type: [string, 'null'] }
        sourceQuote:
          oneOf:
            - type: 'null'
            - type: object
              required: [sourceId, page, text]
              properties:
                sourceId: { type: string }
                page: { type: integer }
                text: { type: string }
    Relation:
      type: object
      required: [relationId, type, targetOrderId, basis]
      properties:
        relationId: { type: string }
        type: { type: string, enum: [SUPERSEDES, AMENDS, EXTENDS, REVOKES] }
        targetOrderId: { type: string }
        scope:
          oneOf:
            - type: 'null'
            - type: object
              properties:
                classRange: { $ref: '#/components/schemas/ClassRange' }
                from: { $ref: '#/components/schemas/DateOnly' }
                to: { $ref: '#/components/schemas/DateOnly' }
        basis: { type: string, enum: [STATED_IN_ORDER, CURATOR_INFERENCE] }
        evidenceQuote:
          oneOf:
            - type: 'null'
            - type: object
              required: [sourceId, page, text]
              properties:
                sourceId: { type: string }
                page: { type: integer }
                text: { type: string }
        rationale: { type: [string, 'null'], minLength: 30 }
    SourcePublic:
      type: object
      required: [sourceId, kind, pageUrl, publiclyAccessible]
      properties:
        sourceId: { type: string }
        kind: { type: string, enum: [DISTRICT_PORTAL_DOCUMENT, DM_X_POST, OTHER_OFFICIAL] }
        pageUrl: { type: string, format: uri }
        fileUrl: { type: [string, 'null'], format: uri }
        retrievedAt: { type: [string, 'null'], format: date-time }
        sha256: { oneOf: [{ $ref: '#/components/schemas/Sha256' }, { type: 'null' }] }
        hasSavedCopy: { type: boolean }
        listingTitle: { type: [string, 'null'] }
        listingSection: { type: [string, 'null'] }
        lastObservedOnOfficialSiteAt: { oneOf: [{ $ref: '#/components/schemas/DateOnly' }, { type: 'null' }], description: Distinct from issueDate and effective dates. }
        verification:
          oneOf:
            - type: 'null'
            - type: object
              properties:
                method: { type: string, enum: [OWNER_PREVERIFIED_FIXTURE, OPERATOR_OPENED_ORIGINAL] }
                by: { type: string }
                at: { oneOf: [{ $ref: '#/components/schemas/DateOnly' }, { type: 'null' }] }
        publiclyAccessible: { type: boolean }
    OrderPublic:
      type: object
      required: [orderId, districtCode, status, evidenceTier, verdictEligible, issuer, issueDate, clauses, relations, sources, revision]
      properties:
        orderId: { type: string }
        districtCode: { $ref: '#/components/schemas/DistrictCode' }
        status: { type: string, enum: [ACTIVE, WITHDRAWN] }
        evidenceTier: { type: string, enum: [ORIGINAL_FILE, OFFICIAL_LISTING, NEWS_ONLY] }
        verdictEligible: { type: boolean }
        synthetic: { type: boolean }
        titleEn: { type: string }
        titleHi: { type: [string, 'null'] }
        issuer:
          type: object
          required: [authorityId]
          properties:
            authorityId: { type: string }
            officerName: { type: [string, 'null'] }
        orderNumber: { type: [string, 'null'], description: Full number only when completely legible; otherwise null. }
        orderNumberStatus: { type: string, enum: [FULL, PARTIAL, NOT_PRESENT] }
        fixtureId: { type: [string, 'null'] }
        provenance:
          type: array
          items:
            type: object
            properties:
              field: { type: string }
              basis: { type: string, enum: [OWNER_PREVERIFIED, OPERATOR, OCR] }
              ocrConfidence: { type: [number, 'null'] }
              note: { type: string }
        orderNumberPartial: { type: [string, 'null'], description: 'Legible prefix only, e.g. "406". Never normalised, never used as an anchor.' }
        issueDate: { $ref: '#/components/schemas/DateOnly' }
        portalPublishedOn: { oneOf: [{ $ref: '#/components/schemas/DateOnly' }, { type: 'null' }] }
        clauses:
          type: array
          items: { $ref: '#/components/schemas/Clause' }
        relations:
          type: array
          items: { $ref: '#/components/schemas/Relation' }
        sources:
          type: array
          items: { $ref: '#/components/schemas/SourcePublic' }
        reviewed: { type: boolean }
        revision: { type: integer }
        updatedAt: { type: string, format: date-time }
    OrderList:
      type: object
      required: [districtCode, indexStatus, orders, knownLeads]
      properties:
        districtCode: { $ref: '#/components/schemas/DistrictCode' }
        indexStatus: { $ref: '#/components/schemas/IndexStatus' }
        query:
          oneOf:
            - type: 'null'
            - $ref: '#/components/schemas/VerificationQuery'
        governing:
          type: array
          description: Present only when date, classLevel and schoolCategory were all supplied. Empty means "no indexed order found", never "open".
          items:
            type: object
            required: [orderId, clauseId]
            properties:
              orderId: { type: string }
              clauseId: { type: string }
        governingWarnings:
          type: array
          items: { $ref: '#/components/schemas/WarningCode' }
        orders:
          type: array
          items: { $ref: '#/components/schemas/OrderPublic' }
        knownLeads:
          type: array
          description: Orders that are not verdict-eligible (listing-only or news-only). Informational.
          items: { $ref: '#/components/schemas/OrderPublic' }
    OrderRevisionSummary:
      type: object
      required: [revision, updatedAt, contentHash]
      properties:
        revision: { type: integer }
        updatedAt: { type: string, format: date-time }
        contentHash: { $ref: '#/components/schemas/Sha256' }
        changeSummary: { type: string }
    SuccessorLink:
      type: object
      required: [orderId, relationType, basis]
      properties:
        orderId: { type: string }
        relationType: { type: string, enum: [SUPERSEDES, AMENDS, EXTENDS, REVOKES] }
        basis: { type: string, enum: [STATED_IN_ORDER, CURATOR_INFERENCE] }
        scope: { type: [object, 'null'] }
        issueDate: { $ref: '#/components/schemas/DateOnly' }
    OrderInput:
      type: object
      required: [orderId, districtCode, evidenceTier, titleEn, issuer, issueDate, languages, clauses, sources, curation]
      properties:
        orderId: { type: string, pattern: '^[a-z0-9]+(-[a-z0-9]+){2,8}$' }
        districtCode: { $ref: '#/components/schemas/DistrictCode' }
        evidenceTier: { type: string, enum: [ORIGINAL_FILE, OFFICIAL_LISTING, NEWS_ONLY] }
        synthetic: { type: boolean, default: false }
        titleEn: { type: string, maxLength: 200 }
        titleHi: { type: [string, 'null'], maxLength: 200 }
        issuer:
          type: object
          required: [authorityId]
          properties:
            authorityId: { type: string }
            officerName: { type: [string, 'null'] }
        approvingAuthorityId: { type: [string, 'null'] }
        orderNumber: { type: [string, 'null'], maxLength: 60 }
        orderNumberStatus: { type: string, enum: [FULL, PARTIAL, NOT_PRESENT], default: FULL }
        orderNumberPartial: { type: [string, 'null'], maxLength: 20, description: Legible prefix when status is PARTIAL; orderNumber must then be null. }
        issueDate: { $ref: '#/components/schemas/DateOnly' }
        portalPublishedOn: { oneOf: [{ $ref: '#/components/schemas/DateOnly' }, { type: 'null' }] }
        languages:
          type: array
          description: May be empty when the document language was not recorded.
          items: { type: string, enum: [hi, en] }
        clauses:
          type: array
          minItems: 1
          maxItems: 12
          items: { $ref: '#/components/schemas/Clause' }
        relations:
          type: array
          items: { $ref: '#/components/schemas/Relation' }
        sources:
          type: array
          minItems: 1
          items: { $ref: '#/components/schemas/SourceInput' }
        newsReports:
          type: array
          items:
            type: object
            properties:
              outlet: { type: string }
              url: { type: string, format: uri }
              publishedOn: { $ref: '#/components/schemas/DateOnly' }
        curation:
          type: object
          required: [enteredBy, method]
          properties:
            enteredBy: { type: string }
            reviewedBy: { type: [string, 'null'] }
            method: { type: string, enum: [TRANSCRIBED_FROM_ORIGINAL, FROM_LISTING_ONLY, FROM_NEWS_ONLY] }
        notes: { type: string, maxLength: 1000 }
    OrderPatch:
      type: object
      description: Partial order; omitted keys are unchanged. `orderId` and `districtCode` cannot change.
      properties:
        titleEn: { type: string }
        titleHi: { type: [string, 'null'] }
        orderNumber: { type: [string, 'null'] }
        issueDate: { $ref: '#/components/schemas/DateOnly' }
        status: { type: string, enum: [ACTIVE, WITHDRAWN] }
        clauses:
          type: array
          items: { $ref: '#/components/schemas/Clause' }
        curation:
          type: object
          properties:
            reviewedBy: { type: [string, 'null'] }
        notes: { type: string }
        changeSummary: { type: string, minLength: 5 }
    SourceInput:
      type: object
      required: [sourceId, kind, pageUrl, publiclyAccessible]
      properties:
        sourceId: { type: string, pattern: '^s[0-9]{1,2}$' }
        kind: { type: string, enum: [DISTRICT_PORTAL_DOCUMENT, DM_X_POST, OTHER_OFFICIAL] }
        pageUrl: { type: string, format: uri }
        fileUrl: { type: [string, 'null'], format: uri }
        retrievedAt: { type: [string, 'null'], format: date-time }
        retrievedBy: { type: [string, 'null'] }
        fileKey: { type: [string, 'null'] }
        sha256: { oneOf: [{ $ref: '#/components/schemas/Sha256' }, { type: 'null' }] }
        mimeType: { type: [string, 'null'] }
        pages: { type: [integer, 'null'] }
        textLayer: { type: [boolean, 'null'] }
        language: { type: [string, 'null'], enum: [hi, en, mixed, null] }
        signedOrStamped: { type: [boolean, 'null'] }
        publiclyAccessible: { type: boolean }
        observationNotes: { type: string }
    AdminOrderResult:
      type: object
      required: [orderId, revision, verdictEligible, contentHash, auditId]
      properties:
        orderId: { type: string }
        revision: { type: integer }
        verdictEligible: { type: boolean }
        ineligibleReasons:
          type: array
          items: { type: string }
        contentHash: { $ref: '#/components/schemas/Sha256' }
        auditId: { type: string }
```

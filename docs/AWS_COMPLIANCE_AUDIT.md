# AWS_COMPLIANCE_AUDIT.md — Winter Hacks "Build with AWS" requirement

> Audit date: Sat 19 Dec 2026. Scope: every document in this directory. Nothing is deployed yet, so every "proof" below is a **specified, testable check**, not an observed result. Facts are labelled **Verified** (read from a source in this session), **Reported** (secondary source) or **Unverified** (needs the M0/M2 checks).

## 1. Requirement and verdict

**Requirement:** the running prototype must use at least one listed AWS open-source tool or AWS cloud service, preferably a meaningful AWS deployment, in an Indian region.

| # | Requirement | How the design satisfies it | Evidence the team must produce | Status |
|---|---|---|---|---|
| R1 | Frontend calls the **deployed** AWS backend | Static site on S3 behind CloudFront; the production build has no mock mode; `apiBase` is the same-origin `/v1`, proxied by CloudFront to API Gateway | AWS-01, AWS-02; DevTools shows `x-amz-cf-id` and `apigw-requestid` on `/v1/*` responses | Specified |
| R2 | Uploads use **S3** | `POST /v1/uploads` returns a presigned POST for `DataBucket`; the browser posts straight to `https://<bucket>.s3.<region>.amazonaws.com` | AWS-04, AWS-05; S3 `204` with `x-amz-request-id`; object visible via CLI/console | Specified |
| R3 | Verification runs on **Lambda** | `ProcessFunction` (Node.js 26 preferred, `nodejs24.x` fallback) does OCR, extraction and the engine | AWS-06, AWS-07; log lines with the Lambda request id; result carries `processing.runtime` | Specified |
| R4 | Reads/writes use the selected **AWS database** | DynamoDB (3 tables); the deployed stack sets `ADAPTERS=aws` and refuses in-memory adapters | AWS-03, AWS-08; item visible in DynamoDB | Specified |
| R5 | **Least-privilege IAM** | Per-function inline policies, no wildcards except where AWS cannot scope; Textract/Bedrock permissions absent by default | AWS-10 (`simulate-principal-policy` probes) | Specified |
| R6 | **Deployment and cost controls** documented | SAM deploy steps, budget script, caps, alarms, kill switch | INFRASTRUCTURE §9–§11, COST §3; AWS-11 | Specified |
| R7 | **Diagram matches implementation** | One diagram (INFRASTRUCTURE §5.1) generated from the same resource list as the template; a test compares logical IDs | AWS-12 | Specified |
| R8 | **3-minute demo shows working AWS integration** | Timed script with on-screen evidence (§7) | Recorded video + `docs/evidence/` files | Specified |
| R9 | **Textract and Bedrock optional** | Default `OCR_PROVIDER=tesseract`; `EnableTextract=false`, `EnableBedrock=false`; no IAM for them by default | CS-01, CS-04; deploy with defaults and run the full demo | Specified |
| R10 | **Indian region**, configurable | `ap-south-1` default, `ap-south-2` possible; region is a parameter | §2; AWS-09 | Specified |
| R11 | **No Amplify Gen 3** | Not used (TD-02) | Template contains no Amplify resources | Specified |

AWS tools and services actually used: **AWS SAM CLI** (listed open-source tool) plus API Gateway, Lambda, S3, DynamoDB, CloudFront, CloudWatch, SNS, SSM, CloudFormation, IAM.

## 2. Region selection (Indian regions only, one region)

### 2.1 Comparison

| Criterion | Mumbai `ap-south-1` | Hyderabad `ap-south-2` | Source / status |
|---|---|---|---|
| Enabled by default in a new account | **Yes** (not an opt-in region) | **No**: opt-in region, disabled by default; IAM data and credentials are unavailable until enabled | **Verified**: [AWS Account Management](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-regions.html) lists Hyderabad as opt-in and Mumbai among the always-enabled regions |
| Enablement effort | none | Account → Regions → Enable (or `aws account enable-region`); community notes say 1–5 minutes; limited concurrent opt-in requests | Verified (docs) / Reported (timing) |
| CloudFormation resource types used by this project (`AWS::Serverless::Function`, `HttpApi`, `DynamoDB::Table`, `S3::Bucket`, `CloudFront::*`, `SNS::Topic`, `CloudWatch::Alarm`, `SSM::Parameter`, `Logs::LogGroup`) | **All accepted** by `cfn-lint` 1.64.0 | **All accepted**, **except `AWS::Budgets::Budget`** ("does not exist in ap-south-2") | **Verified** by running `cfn-lint --regions` on a probe template (a schema snapshot, not a service-availability guarantee). Mitigation: the budget is created by `create-budget.sh` (Budgets API) in either region |
| Lambda `nodejs26.x` | Unverified in the region (supported per AWS docs since 20 Nov 2026; Mumbai deployment not yet observed; §3) | Unverified | M0.5 check |
| API Gateway, DynamoDB, S3, Lambda, CloudWatch | Available (Mumbai has existed since 2016) | API Gateway listed in the launch post; others to be confirmed | Verified for Mumbai by general knowledge of region age only; Hyderabad: M0.5 `verify-region.sh` |
| Textract (optional) | **Documented** endpoint `textract.ap-south-1` | **Not seen** in the endpoint list that was read | Verified (Mumbai) / **Unverified** (Hyderabad) |
| Bedrock Claude (optional) | India geographic cross-Region inference callable from Mumbai | Callable from Hyderabad as well; requests route only between the two regions | **Verified** ([AWS ML blog](https://aws.amazon.com/blogs/machine-learning/amazon-bedrock-expands-claude-model-availability-to-india-cross-region-inference/)); exact model, profile ID and price **Unverified**; separately gated, off by default |
| Pricing | Unverified | Unverified | M0.5: Pricing API probe (§2.4) |
| Latency from the user (Lucknow) | Unverified | Unverified | M0.5: timed probe; both are in India and CloudFront serves static assets from Indian edges |
| Deployment complexity | Lowest | One extra opt-in step; budget resource workaround | — |

### 2.2 Decision (final, owner decision 19 Dec 2026)

**Mumbai (`ap-south-1`) is used for the prototype and the demo.** Hyderabad stays a valid deployment parameter but no implementation time is spent deploying to both. Reasoning: **`ap-south-1` (Mumbai) is the default**, because on the evidence available it has no opt-in step, no unsupported resource types, and a documented Textract endpoint for the optional adapter. This is a decision from comparison, not an assumption that Mumbai is mandatory. **Switch to `ap-south-2` only if** `verify-region.sh` shows a blocking gap in Mumbai for a required service, or measured latency or price is materially better in Hyderabad, **and** the opt-in is done (INFRA PRE-02) before deployment. Never both.

### 2.3 Region configurability (checked in every document)

| Where | Requirement | Status in docs |
|---|---|---|
| `samconfig.toml` / `--region` | Only place a region code is written | INFRASTRUCTURE §3 |
| `template.yaml` | `${AWS::Region}`, `${AWS::Partition}`, `${AWS::AccountId}` only; S3 names include the region | INFRASTRUCTURE §4 |
| Backend | No region literal; SDK default region from the Lambda environment | BACKEND env table |
| OpenAPI | `{region}` server variable | updated |
| Frontend | `config.json.region` for display only | INFRASTRUCTURE §8 |
| Lint | ESLint and template test reject `ap-south-1`/`ap-south-2` literals outside `samconfig.toml` and docs | INFRASTRUCTURE §3 |
| Bedrock (optional) | `in.`-prefixed India profile; usable from either region | TD-01 |

### 2.4 `scripts/verify-region.sh <region>...` (M0.5; read-only except the probe stack)

| Check | Command (to confirm when written) | Pass criterion |
|---|---|---|
| Opt-in status | `aws account get-region-opt-status --region-name <r>` | `ENABLED` or `ENABLED_BY_DEFAULT` |
| Service available | `aws ssm get-parameter --name /aws/service/global-infrastructure/regions/<r>/services/<svc>` for `lambda`, `apigateway`, `dynamodb`, `s3`, `cloudformation`, `cloudwatch`, `sns`, `ssm` (and `textract`, `bedrock` for the optional rows) | Parameter exists |
| Resource types | `cfn-lint template.yaml --regions <r>` | No `E3006` |
| Runtime | Deploy a one-function probe stack with `Runtime: nodejs26.x` in `<r>`, invoke it, read `AWS_EXECUTION_ENV`, delete the stack | `AWS_Lambda_nodejs26.x`; console label (Preview/GA) recorded |
| Price | `aws pricing get-products --region us-east-1 --service-code AWSLambda --filters Type=TERM_MATCH,Field=regionCode,Value=<r>` (also for DynamoDB, S3, API Gateway). **Review before use (19 Dec 2026):** this calls a Region other than the project Region; confirm whether the Price List API endpoint in `ap-south-1` can be used instead, or read prices from the public pricing pages. Owner-run only | Per-unit prices written to the notes |
| Latency | 20 timed `curl -s -o /dev/null -w '%{time_total}\n'` calls to the region's `dynamodb.<r>.amazonaws.com` and, after the first deploy, to the API | Median and p95 recorded |

The output is saved to `docs/evidence/region-decision.txt` and quoted in the write-up.

## 3. Tooling and runtime facts

| Fact | Status |
|---|---|
| SAM CLI latest on PyPI is **1.175.0** (19 Dec 2026) | Verified |
| `nodejs26.x` appears in SAM CLI 1.175.0's build workflow map, architecture table (`arm64`, `x86_64`) and local Docker image list; `aws-lambda-builders` lists `nodejs24.x` and `nodejs26.x` | **Verified** by reading the installed wheels |
| `cfn-lint` 1.64.0 accepts `Runtime: nodejs26.x` | Verified |
| AWS announced `nodejs26.x` support on 20 Nov 2026 and current documentation lists it as supported (owner statement; not re-read by me). The Aug 2026 public-preview post is historical | Tier 1 (external documentation, not re-read in this session) |
| A Nov 2026 Classmethod article ran `nodejs26.x` functions in Tokyo; a China-region announcement says Powertools supports Node.js 26 | Reported |
| GA date of `nodejs26.x`, and availability in Mumbai/Hyderabad | **Unverified.** Web access was rate-limited when the GA check was attempted; M0.5 settles it. The template takes `LambdaRuntime` as a parameter (`nodejs24.x` fallback) and the write-up must state which runtime the demo used |
| `sam local` needs Docker and the `nodejs26.x` image | Unverified |

## 4. Exact request flows

All flows run in the one chosen region; CloudFront is global. `<s>` = stage.

### 4.1 Page load (R1)

| # | Hop | AWS resource | Evidence |
|---|---|---|---|
| 1 | Browser requests `https://<id>.cloudfront.net/` | CloudFront `Distribution` | Response header `x-amz-cf-id` |
| 2 | Origin fetch of `index.html` and assets | `WebBucket` via OAC | `server: AmazonS3` (via CloudFront) |
| 3 | SPA loads `/config.json` (no-cache) | `WebBucket` | JSON shows `stage`, `region`, `apiBase: "/v1"` |
| 4 | SPA calls `GET /v1/districts/UP-LKO/index-status` | CloudFront behaviour `/v1/*` → `HttpApi` → `PublicApiFunction` → `OpsTable` | Headers `apigw-requestid`, `x-ksh-region`, `x-ksh-runtime: AWS_Lambda_nodejs26.x`, `x-ksh-request-id` |

### 4.2 Upload (R2)

| # | Hop | AWS resource | Evidence |
|---|---|---|---|
| 1 | Browser rasterises a one-page PDF (if needed), computes SHA-256 | none (client) | — |
| 2 | `POST /v1/uploads {sizeBytes, mimeType, sha256, clientRequestId}` | CloudFront → HttpApi → `PublicApiFunction`; rate-limit counters in `OpsTable`; `UPL#` item in `VerificationsTable` | `201` with `{uploadId, url, fields}` |
| 3 | Lambda creates a **presigned POST** for `DataBucket`, key `uploads/<uploadId>`, conditions: size ≤ 8 MiB, content type, key prefix | `DataBucket` (signing uses the function role) | `url` host is `<bucket>.s3.<region>.amazonaws.com` |
| 4 | Browser POSTs the file **directly to S3** | `DataBucket` | `204`, headers `x-amz-request-id`, `ETag`; CSP `connect-src` allows only this host |
| 5 | `UPL#` item moves to `UPLOADED` on the next call | `VerificationsTable` | — |

### 4.3 Verification (R3, R4)

| # | Hop | AWS resource | Evidence |
|---|---|---|---|
| 1 | `POST /v1/verifications {uploadId, query, clientRequestId}` | HttpApi → `PublicApiFunction` | `202 {verificationId, statusUrl}` |
| 2 | Lambda `HeadObject` on `uploads/<uploadId>` (size, type, SHA-256 check), conditional `PutItem` `VER#<id>` status `QUEUED`, idempotency item | `DataBucket`, `VerificationsTable` | Item exists |
| 3 | **Async `Invoke`** of `ProcessFunction` (`InvocationType: Event`, no retries). The caller gets only an acknowledgement (HTTP 202 and the service's request id), which is **discarded**: it is not the worker execution's id | Lambda | Worker `START RequestId` line appears in the process log group |
| 3b | Worker starts: `UpdateItem` `VER#<id>` `QUEUED → PROCESSING`, writing `processing.lambdaRequestId = context.awsRequestId` (its own id) | `VerificationsTable` | Item shows the worker id before any OCR work |
| 4 | `ProcessFunction` loads the file from S3, checks magic bytes, computes the OCR cache key | `DataBucket` | log `stage=ingest` |
| 5 | OCR: cache lookup `ocr/<sha>.json`; on miss `TesseractProvider` runs inside the Lambda; writes the cache object | `DataBucket` (`ocr/`) | Object appears; log `ocrProvider=tesseract` |
| 6 | Extraction (rules; Bedrock only if enabled) → `ExtractedDocument` | Lambda | log `stage=extract` |
| 7 | Reads the saved-order index | `OrdersTable` (+ `gsi1`) | log `indexSnapshot` |
| 8 | Deterministic engine → `VerificationResult` | Lambda | log `verdict=…` |
| 9 | `UpdateItem` `VER#<id>` → `COMPLETE` with the result and `processing {region, runtime, ocrProvider, ocrCacheHit, durationMs}` (the worker id was already stored in 3b); upload deleted (or retained when `retainUploads=true` for the demo) | `VerificationsTable`, `DataBucket` | `GET /v1/verifications/<id>` returns `processing` |

### 4.4 Polling and result

`GET /v1/verifications/{id}/status` (1.5 s, then 3 s, max 90 s) → CloudFront → HttpApi → `PublicApiFunction` → `GetItem` on `VerificationsTable`. `GET /v1/verifications/{id}` returns the result. Each response carries the `x-ksh-*` headers.

### 4.5 Corpus publish and admin (R4)

`npm run corpus:publish -- --stage <s>` (operator credentials) validates `corpus/orders/*.json` and writes `OrdersTable` items and `CorpusBucket` objects directly; HTTP admin routes (`/v1/admin/*`, SigV4) are blocked at CloudFront and require `execute-api:Invoke` at API Gateway.

## 5. Deployed resources → implementation tasks

### 5.1 Template design notes that avoid known pitfalls

* **Circular dependency:** `DataBucket` CORS needs the CloudFront domain, while the CloudFront response-headers policy (CSP) needs the data-bucket host. The CSP uses the bucket name built from `!Sub` (not `!GetAtt`), so only the CORS rule depends on the distribution.
* **Budget:** not a template resource (unsupported in `ap-south-2` per `cfn-lint`); created by `scripts/create-budget.sh` in either region.
* **Preview runtime:** `LambdaRuntime` parameter.
* **No in-memory adapters on AWS:** `ADAPTERS=aws` in the template; code throws if `memory` and `AWS_EXECUTION_ENV` coexist.

### 5.2 Task list (all tasks are implementation work for later; none was done here)

| ID | Task | Resource / file | Milestone | Proves |
|---|---|---|---|---|
| T-01 | `scripts/verify-region.sh`, run for both regions, save output | script | M0 | R10 |
| T-02 | Record the region decision and runtime label | `docs/evidence/region-decision.txt` | M0 | R10 |
| T-03 | `template.yaml` skeleton: parameters, conditions, globals (runtime, arch, tags) | template | M2 | R6 |
| T-04 | Three S3 buckets with policies, lifecycle, CORS | template | M2 | R2 |
| T-05 | Three DynamoDB tables, GSI, TTL, PITR | template | M2 | R4 |
| T-06 | Three Lambda functions, esbuild metadata, env, async config, reserved concurrency | template | M2 | R3 |
| T-07 | `HttpApi`, routes, IAM authorizer for admin, throttling, access logs | template | M2 | R1 |
| T-08 | CloudFront: OAC, behaviours, function blocking `/v1/admin`, response headers | template | M2 | R1 |
| T-09 | Least-privilege policies per function; `scripts/audit-iam.sh` probes | template + script | M2 | R5 |
| T-10 | AWS adapters for the `OrderRepository`, `VerificationRepository`, `FileStore`, plus the `ADAPTERS` guard | `services/api` | M3/M4 | R4 |
| T-11 | `deployment` block on `/health`, `/ready`; `x-ksh-*` headers; `processing` on verifications | `services/api` | M4 | R1, R3 |
| T-12 | `/about/aws` page that calls `/v1/ready` and shows region, runtime, adapters | `apps/web` | M5 | R1, R8 |
| T-13 | `scripts/deploy-web.sh` (sync, config.json, invalidation) | script | M2 | R1 |
| T-14 | `scripts/create-budget.sh` | script | M2 | R6 |
| T-15 | Alarms, dashboard, SNS | template | M2 | R6 |
| T-16 | `scripts/smoke.ts` implementing AWS-01..AWS-12; reports checks whose capability is not deployed as SKIPPED, never as passed | script | M2 (script), checks gate M2-live/M4/M5 (§6), M7 | all |
| T-17 | `events/`, `env.local.json`, `sam local` instructions | repo | M2 | R3 (local) |
| T-18 | `retainUploads` flag | `services/api` | M4 | R8 |
| T-19 | Demo rehearsal, capture evidence files, redact account IDs | `docs/evidence/` | M8 | R8 |
| T-20 | README and write-up "AWS usage" section, naming the runtime label and region used | docs | M8 | R6, R8 |

## 6. AWS-proof smoke (`npm run smoke -- --stage <s>`)

Runs against the deployed CloudFront URL with no credentials unless noted. **The owner runs it**; agents and CI never do. Any failure blocks promotion.

**When each check gates (revised 19 Dec 2026):** AWS-02, AWS-03 and AWS-12 at M2-live; AWS-04..AWS-11 with M4 (they need uploads, the worker, OCR, the IAM audit script and the budget); AWS-01 with M5 (it needs the web build). Before the recording, all twelve must pass. A check that cannot run yet is reported as **SKIPPED** with its reason and is never counted as passed.

| ID | Check | Assertion |
|---|---|---|
| AWS-01 | `GET /` | `200`, header `x-amz-cf-id` present (served by CloudFront) |
| AWS-02 | `GET /v1/health` through CloudFront | `200`; headers `apigw-requestid`, `x-ksh-region`, `x-ksh-runtime` start with `AWS_Lambda_nodejs`; body `deployment.adapters = "aws"`; `deployment.region` equals the stack's region |
| AWS-03 | `GET /v1/ready` | `status ready`; the three tables and the data bucket reachable |
| AWS-04 | `POST /v1/uploads` | `url` host matches `*.s3.<region>.amazonaws.com` |
| AWS-05 | POST a sample image to that URL | S3 returns `204` with `x-amz-request-id` |
| AWS-06 | `POST /v1/verifications` for it | `202`; reaches `COMPLETE` within 90 s |
| AWS-07 | `GET /v1/verifications/<id>` | `processing.lambdaRequestId` is present, differs from the POST's `x-ksh-request-id`, and (credentials) a Logs Insights query on the process log group returns lines with that id; `processing.runtime` starts with `AWS_Lambda_`; `processing.region` equals the stack region; `ocrProvider = tesseract`; verdict is `MATCH` for the Fixture A sample |
| AWS-08 | (credentials) `aws dynamodb get-item` on `VER#<id>` | Item exists, status `COMPLETE` |
| AWS-09 | (credentials) `aws s3api head-object` on `ocr/<sha>.json` | Object exists; bucket region equals the stack region |
| AWS-10 | (credentials) `scripts/audit-iam.sh` | Deny probes denied (e.g. `PublicApiFunction` cannot write `OrdersTable`; `ProcessFunction` cannot call Textract/Bedrock by default) |
| AWS-11 | (credentials) `aws budgets describe-budgets`, `aws lambda get-function-concurrency` | Budget exists; `ProcessFunction` concurrency 5; flags `pause=false` |
| AWS-12 | `sam list resources --stack-name ksh-<s>` compared with the diagram's resource list | Same logical IDs (no undeclared or missing resource) |

## 7. Three-minute demo: explicit AWS evidence

Rules: use the **Mumbai (`ap-south-1`) console** for every console shot; record from the **deployed CloudFront URL**, never `localhost`; use **sample documents** (labelled) so no personal data appears; blur the account ID; keep Textract and Bedrock off and say so.

| Time | On screen | Narration | Evidence shown |
|---|---|---|---|
| 0:00–0:15 | Browser at `https://<id>.cloudfront.net` (address bar visible) with the "Not an official government service" banner | Problem in one sentence | Real deployed URL |
| 0:15–0:40 | `/about/aws` page + DevTools Network on `/v1/ready` | "This page calls our API Gateway; the response says it ran on Lambda `nodejs26.x` in `<region>` against DynamoDB." | `x-amz-cf-id`, `apigw-requestid`, `x-ksh-region`, `x-ksh-runtime`, `deployment.adapters: aws` |
| 0:40–1:15 | Upload the Fixture A sample; DevTools shows the POST to `…s3.<region>.amazonaws.com` returning `204` | "The file goes straight to S3 with a presigned POST." | S3 hostname and `x-amz-request-id` |
| 1:15–1:50 | Terminal `sam logs --stack-name ksh-prod --tail` (or CloudWatch Live Tail) beside the browser while the result appears | "Verification runs on Lambda; this log line has the same verification id." | Log line with `verificationId`, `ocrProvider=tesseract`, `verdict=MATCH`, `lambdaRequestId` equal to `processing.lambdaRequestId` under "Technical details" in the UI (the worker's own id, not the API request id) |
| 1:50–2:15 | Result page: "classes begin after 09:30", warnings, source link. Then DynamoDB console item `VER#<id>` and `aws s3 ls s3://<data>/ocr/` | "Result stored in DynamoDB; OCR cache in S3." | Item with `COMPLETE`; object listing |
| 2:15–2:35 | Upload the altered sample → `CONFLICT` row highlighted | Show the engine is deterministic and not an AI verdict | Result |
| 2:35–2:55 | Console: Lambda concurrency 5, Budgets page, IAM policy for `ProcessFunction` without Textract/Bedrock; stack resources list | "Cost controls and least privilege; Textract and Bedrock are off." | Screens |
| 2:55–3:00 | Title card with repo URL | Close | — |

Preparation: set `retainUploads=true` for the recording only (so the upload object can be shown), then set it back; rehearse to ≤ 2:45; capture the same evidence as files in `docs/evidence/` (headers, log excerpt, `get-item` output, `sam list resources`) as a backup if the live segment fails.

## 8. Document-by-document audit

| Document | Check against the requirement | Finding | Action taken |
|---|---|---|---|
| TECHNOLOGY_DECISIONS | IaC tool, region, runtime, optional services | CDK conflicted with the SAM preference; region was fixed to Mumbai; runtime GA was asserted from a secondary source | TD-01 rewritten (comparison, parameterised); TD-02 now SAM (CDK superseded); TD-03 states preview-vs-GA honestly with `LambdaRuntime` fallback; pins updated (SAM 1.175.0, cfn-lint 1.64.0) |
| SYSTEM_ARCHITECTURE | Diagram vs implementation | Mentioned CDK and a fixed region | Updated to SAM and "chosen Indian region"; flows match §4 |
| DATABASE_SCHEMA | Selected DB | DynamoDB design stands; no region literals | No change needed (region-free) |
| API_SPECIFICATION + OpenAPI | Proof of AWS execution | No way to prove Lambda/region from API responses | Added `deployment` to `/health` and `/ready`, `processing` to verifications, `{region}` server variable; OpenAPI re-validated |
| BACKEND_SPECIFICATION | Lambda, adapters, env | Repo layout and env referenced CDK; hard-coded `ap-south-1` default | Layout now `template.yaml`/`samconfig.toml`; `AWS_REGION` platform-provided; `ADAPTERS`/`STAGE` added |
| FRONTEND_SPECIFICATION | Calls the deployed backend | No explicit page showing AWS evidence | `/about/aws` page added (FRONTEND_SPECIFICATION §13); production build has no mock mode |
| INFRASTRUCTURE_DEPLOYMENT | Everything | Entirely CDK | **Rewritten for SAM**: parameters, conditional IAM, region parameterisation, budget script, deploy-web script, SAM local testing, AWS-proof headers |
| TESTING_STRATEGY | Infra and AWS evidence tests | CDK assertions | Template tests with `cfn-lint`; AWS-01..AWS-12 smoke added by reference |
| COST_AND_SECURITY | Cost controls | CDK wording | SAM wording; budget by script; controls unchanged |
| DEVELOPMENT_ROADMAP | Order of work | Region decision absent | M0.5 now includes the region decision; M2 is SAM; demo evidence tasks added (§5.2) |
| MASTER_IMPLEMENTATION_PLAN | Cross-links | CDK and Mumbai fixed | Updated; this audit added to the document map |

## 9a. Decisions of 19 Dec 2026 (supersede earlier defaults in this audit)

| # | Decision | Effect on the documents |
|---|---|---|
| 1 | Mumbai for prototype and demo; Hyderabad remains only a parameter | §2.2 final; `verify-region.sh ap-south-2` is optional and not a gate; no dual deployment |
| 2 | `nodejs26.x` is the primary runtime (owner cites current AWS documentation and the 20 Nov 2026 announcement); `nodejs24.x` only if the real SAM build or deployment fails | `LambdaRuntime` default stays `nodejs26.x`. AWS announced support on 20 Nov 2026 and current documentation lists `nodejs26.x` as supported (owner statement; not re-read by me). The Aug 2026 preview post is historical. Actual Mumbai deployment evidence is pending M0.5, which records the console label. SAM CLI **1.175.0** was installed and run in the authoring sandbox: `sam --version` = 1.175.0; `sam validate --lint` passed and `sam build` ran on a `nodejs26.x` arm64 template. The team must repeat this on its own machine and record `sam --version` in `docs/evidence/toolchain.txt` |
| 3 | OCR feasibility benchmark gates the `process` memory size and the OCR-dependent part of M2 | [TESTING_STRATEGY.md](TESTING_STRATEGY.md) §12c; roadmap M0.5b. Frontend, database and engine work are not blocked |
| 4 | Demo uses the Mumbai console | §7 |
| 5 | Worker request id is the worker's own `context.awsRequestId`, persisted at worker start; the async-invoke acknowledgement id is never used | §4.3 steps 3, 3b, 9; AWS-07; BACKEND appendix; DATABASE addendum; OpenAPI description |
| 6 | Local-first execution order: M3, M4 and M5 are built and tested locally first; M2 infrastructure follows, then **one owner-run `dev` deployment**. Agents never call AWS; the owner runs every live operation | [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) §3.1; §6 smoke split; M0/M0.5 not completed, so the region check and `nodejs26.x` label (INFRA PRE-08) are recorded at that first deployment. AWS Free-plan support for each service used is **not verified** |

## 9. Residual risks and open items

| # | Item | Effect | Resolution |
|---|---|---|---|
| 1 | `nodejs26.x` support label in `ap-south-1` (supported per AWS documentation since the 20 Nov 2026 announcement; Aug preview is historical; Mumbai deployment unverified) | Mumbai availability and console label not yet observed | Primary runtime per decision 2; record the label; fall back to `nodejs24.x` only on an actual build/deploy failure; state the runtime in the write-up |
| 2 | Hyderabad: Textract unverified; Budgets resource unsupported in CloudFormation | Only matters if Hyderabad is chosen | Mumbai default; budget script works anywhere |
| 3 | Prices and latency for both regions not measured | Region choice rests on availability and effort, not cost or speed | M0.5 probes |
| 4 | `tesseract.js` on Lambda unbenchmarked | Core OCR path unproven on AWS | **M0.5b gate** (TESTING §12c); if it fails after focused troubleshooting, evaluate another OCR adapter; the S3 → Lambda → DynamoDB flow with the `fixture` provider remains demonstrable |
| 5 | SAM `HttpApi` IAM authorizer details and esbuild `Target` | Template tweaks | `sam validate --lint`, first deploy to `dev` |
| 6 | `sam local` Docker image for `nodejs26.x` | Local Lambda emulation may need `nodejs24.x` | Documented fallback; `npm run dev` path remains |
| 7 | A reviewer could ask whether sample-based demos "fake" AWS | Credibility | The sample still passes through S3 → Lambda → DynamoDB; evidence in §7 shows the log and item for that request |
| 8 | Evidence must not expose account IDs or personal data | Privacy | Blur, sample files only |

**Conclusion:** the documentation set, as amended, specifies a meaningful AWS deployment (SAM, API Gateway, Lambda Node.js 26 or 24, S3, DynamoDB, CloudFront, CloudWatch) in a configurable Indian region, with per-hop evidence and automated checks. It remains a specification until M2 deploys it and AWS-01..AWS-12 pass.

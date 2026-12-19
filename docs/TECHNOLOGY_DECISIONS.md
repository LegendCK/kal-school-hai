# TECHNOLOGY_DECISIONS.md — Kal School Hai?

> Part of the blueprint set. Index: [MASTER_IMPLEMENTATION_PLAN.md](MASTER_IMPLEMENTATION_PLAN.md).
> Evidence snapshot date: **19 December 2026**. Package versions were read from the npm registry on that date; AWS facts come from AWS documentation or AWS-authored posts unless marked otherwise.

## 0. How to read this document

Every decision has an ID (`TD-xx`). Other documents cite these IDs. "Verified" means checked against the npm registry or AWS documentation during this work. "Reported" means the claim came from a secondary source and must be re-checked in the AWS console on day one (those checks are listed in §9 and in [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) Milestone 0).

## 1. Repository starting state

| Check | Finding |
|---|---|
| Existing repository | None. `/home/claude/kal-school-hai` was empty apart from the `docs/` folder created for this blueprint. |
| Git | Not a git repository: no branch, no commit, no remote. First step of M1 is `git init`. |
| Framework / dependencies / lockfile / env config | None exist. Package manager is chosen here (TD-17). |
| Existing work to preserve | None. |
| Project type | **New project.** No migration path is needed. |

## 2. Decision summary

| ID | Decision | Chosen | Main rejected alternatives |
|---|---|---|---|
| TD-01 | Region | **One Indian region, chosen by a documented comparison and set by a deployment parameter** (default `ap-south-1`, Mumbai; alternative `ap-south-2`, Hyderabad). See [AWS_COMPLIANCE_AUDIT.md](AWS_COMPLIANCE_AUDIT.md) §2 | Multi-region; non-Indian regions |
| TD-02 | Infrastructure as code | **AWS SAM** (`template.yaml`, SAM CLI 1.175.0) for all resources, build, local test and deploy | CDK (superseded by the Winter Hacks preference for SAM), Amplify Gen 3, Amplify Gen 2, Terraform |
| TD-03 | Compute | 3 Lambda functions, `nodejs26.x` (fallback `nodejs24.x`) | Containers, ECS, one fat Lambda |
| TD-04 | API | API Gateway **HTTP API** (REST/JSON) behind CloudFront | API Gateway REST API, Lambda Function URLs, AppSync/GraphQL |
| TD-05 | Database | **DynamoDB** on-demand, 3 tables | Aurora PostgreSQL, RDS, Amplify Gen 3 Postgres |
| TD-06 | OCR | Pluggable `OcrProvider`. **Default `tesseract`** (tesseract.js 7.0.0, Apache-2.0, free, runs in the worker and on a laptop) plus a **`fixture`** provider for samples and tests. **`textract`** and **`bedrock-vision`** are optional adapters, **disabled by default** | Textract as the only OCR; any paid API as a requirement |
| TD-07 | AI interpretation | Bedrock Converse, small Claude model, grounded by deterministic checks. **Optional and disabled by default**; the rule-based extractor is the default path | LLM-decided verdicts, Comprehend, fine-tuning |
| TD-08 | Frontend stack | React 19.3.1, Vite 8.4.4, Tailwind 4.3.5, React Router 8.5.5, TanStack Query 5.108.9 | Next.js, SSR, shadcn/ui wholesale, Redux |
| TD-09 | TypeScript version | **6.0.3** (not 7.1.2) | TypeScript 7.1.2 |
| TD-10 | Hosting topology | S3 + CloudFront; `/v1/*` proxied to the API on the same domain | Amplify Hosting, separate API domain with CORS |
| TD-11 | Test stack | Vitest 5.1.2, Playwright 1.66.1, fast-check 5.0.1, aws-sdk-client-mock 4.1.0 | Jest, Cypress |
| TD-12 | Verdict set | The 5 required verdicts **plus `NOT_APPLICABLE`** | Exactly 5 |
| TD-13 | Orchestration | One async worker Lambda | Step Functions, SQS + worker fleet |
| TD-14 | Auth | Anonymous public API; **IAM (SigV4)** for admin | Cognito, API keys, accounts |
| TD-15 | Evidence-tier policy | Only orders whose original a **named human has opened and confirmed** (`ORIGINAL_FILE`) can produce MATCH, CONFLICT or SUPERSEDED. Fixtures A and B are pre-verified by the project owner | Trusting news or listing-only data |
| TD-16 | Observability | Powertools for AWS Lambda (TypeScript) 2.37.0 logger and metrics; no OCR text in logs | X-Ray everywhere, third-party APM |
| TD-17 | Monorepo | npm workspaces, Node 26 locally (Node ≥ 24 supported) | pnpm, Turborepo, Nx |
| TD-18 | Upload mechanism | S3 presigned **POST** with policy conditions | Presigned PUT, proxying bytes through Lambda |
| TD-19 | PDF handling | Browser rasterises a **one-page** PDF to PNG (pdfjs-dist) before upload for the default provider; server-side PDF parsing (`pdf-lib` 1.17.1 page count, Textract async) exists only when `textract` is enabled | Native rasteriser in Lambda; Counting from Textract output after paying for all pages |
| TD-20 | Cost policy | **No paid third-party API is required.** Paid AWS-side adapters (Textract, Bedrock) ship disabled, behind flags, with budgets, caps and kill switches (§11) | Enabling services to look complete |
| TD-21 | Time and scope model | Time rules keep the document's operator (`AFTER` ≠ `AT_OR_AFTER`); missing end dates stay `null`; exceptions are informational; partial order numbers are never normalised | Collapsing times to a single value; guessing missing fields |

## 3. Decisions in detail

### TD-01 Region

> **Decision 19 Dec 2026:** Mumbai (`ap-south-1`) for the prototype and demo; Hyderabad remains an eligible parameter only; no dual deployment. Details in [AWS_COMPLIANCE_AUDIT.md](AWS_COMPLIANCE_AUDIT.md) §2.2, §9a.

* **Requirement:** deploy in an AWS Region physically in India (Mumbai `ap-south-1` or Hyderabad `ap-south-2`). Neither is assumed mandatory. One region only; no multi-region.
* **Choice for the prototype:** **`ap-south-1` (Mumbai)**, selected from the comparison in [AWS_COMPLIANCE_AUDIT.md](AWS_COMPLIANCE_AUDIT.md) §2 (opt-in status, resource-type availability, optional-service availability). It is a *default*, not a hard-coded value: the region is the SAM/CLI parameter `--region` / `samconfig.toml`, the template uses `AWS::Region` and `${AWS::Region}` in every ARN and endpoint, and application code reads `AWS_REGION` and never contains a region literal (a lint rule enforces it).
* **Evidence used:** Mumbai is enabled by default while Hyderabad is an opt-in Region ([AWS Account Management: enable or disable Regions](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-regions.html)); Textract is documented in Mumbai ([endpoints](https://docs.aws.amazon.com/general/latest/gr/textract.html)); `cfn-lint` 1.64.0 reported `AWS::Budgets::Budget` as not existing in `ap-south-2` and no unsupported types in `ap-south-1` for the resource types this project uses.
* **Not verified:** Textract in `ap-south-2` (not seen in the endpoint list that was read), per-region prices, measured latency, Lambda `nodejs26.x` in either region. M0 runs `scripts/verify-region.sh` to check these with the AWS CLI (audit §2.4).
* **Bedrock (optional):** Claude models are offered in India through **India geographic cross-Region inference**, callable from both Mumbai and Hyderabad ([AWS ML blog](https://aws.amazon.com/blogs/machine-learning/amazon-bedrock-expands-claude-model-availability-to-india-cross-region-inference/)); inference-profile IDs use an `in.` prefix (the blog shows `in.anthropic.claude-opus-5`). The exact model, profile ID and price for this project are **not verified**; Bedrock is disabled by default. Prompts and outputs may move between the two Indian regions.
* **CloudFront** is global; origins and all stored data stay in the one chosen region.

### TD-02 Infrastructure as code: AWS SAM

The Winter Hacks brief lists AWS open-source tools and prefers AWS SAM CLI for definition, local testing and deployment. This **supersedes** the earlier CDK choice.

| Option | Verdict | Evidence |
|---|---|---|
| **AWS SAM** (`template.yaml`) | **Chosen** | SAM CLI **1.175.0** is the latest on PyPI (19 Dec 2026). Reading its source: `nodejs26.x` is in the build workflow map, the architecture table (`arm64`, `x86_64`) and the local Docker image list; `aws-lambda-builders` lists `nodejs26.x`. Plain CloudFormation resources (S3, CloudFront, DynamoDB, SSM, SNS, CloudWatch) live in the same template |
| AWS CDK v2 | Superseded | It worked (`NODEJS_26_X` existed in `aws-cdk-lib` 2.279.0) but the brief prefers SAM, itself a listed AWS open-source tool |
| **Amplify Gen 3** (relaunched 30 Nov 2026) | Rejected, **not used** | Lacks standalone functions, storage commands and an escape hatch per AWS-authored guidance; three weeks old; not offered in Mumbai when probed |
| Amplify Gen 2 | Rejected | More machinery than three small tables need |
| Terraform | Rejected | Extra tool and state backend |

**Rule:** one `template.yaml` deployed with `sam deploy`. Account prerequisites (MFA, region opt-in if Hyderabad, billing facts) are manual ([INFRASTRUCTURE_DEPLOYMENT.md](INFRASTRUCTURE_DEPLOYMENT.md) §1). Static-site upload and CloudFront invalidation run from `scripts/deploy-web.sh` because CloudFormation has no equivalent of CDK's `BucketDeployment`.

**SAM points to verify in M2:** the esbuild `Target` value accepted for Node 26; `HttpApi` `Auth.EnableIamAuthorizer` per-route behaviour; `sam local` needs Docker and the `nodejs26.x` Lambda image (availability not checked). `sam validate --lint` and `cfn-lint` run in CI.

### TD-03 Compute: three Lambda functions on Node.js 26

> **Decision 19 Dec 2026:** `nodejs26.x` is the primary runtime; `nodejs24.x` only if the actual SAM build or deployment hits a compatibility problem (via `LambdaRuntime`). **Evidence tiers** (kept separate on purpose): **(1) External documentation:** AWS announced Lambda Node.js 26 support on **20 Nov 2026**, and current AWS documentation lists `nodejs26.x` as a supported runtime (project-owner statement, consistent with the Classmethod secondary report; I could not re-read the AWS page in this session because web fetches were rate-limited). The August 2026 *public preview* post is **historical**. **(2) Local tool verification:** SAM CLI 1.175.0 installed and run (`sam --version`, `sam validate --lint`, `sam build` on a `nodejs26.x` arm64 template); this proves the toolchain, not AWS. **(3) Actual Mumbai deployment:** **pending M0.5**; nothing has been deployed.

* **Functions:** `public-api`, `admin-api`, `process` (see [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) §6). Three rather than one so IAM can differ: only `admin-api` may write official orders.
* **Runtime:** `nodejs26.x` (tier 1: supported per current AWS documentation and the 20 Nov 2026 announcement; the Aug 2026 preview is historical. Tier 2: SAM CLI 1.175.0 builds it locally. Tier 3: Mumbai deployment and the console label are **pending M0.5**). Fallback `nodejs24.x` via `LambdaRuntime` only if the real build or deploy fails; Classmethod's Nov 2026 article is a secondary corroboration ([article](https://dev.classmethod.jp/articles/aws-lambda-nodejs-26-support/)).
* **History:** an AWS Compute Blog post (Aug 2026) introduced `nodejs26.x` as a public preview; that is superseded by the 20 Nov 2026 support announcement above. Mumbai deployment evidence is pending M0.5.
* **Fallback:** set the SAM parameter `LambdaRuntime` to `nodejs24.x` (the template takes the runtime as a parameter; default `nodejs26.x`). Code uses only features common to both.
* **ESM + esbuild** via SAM `Metadata: BuildMethod: esbuild`, target `node24` or higher (confirm in M2), `@aws-sdk/*` bundled (pinned) rather than relying on the runtime's SDK minor version.
* **Architecture:** `arm64` (cheaper, esbuild output is architecture-neutral).
* **Rejected:** containers (slower cold start and deploy), ECS/Fargate (always-on cost), one monolith Lambda (admin write permission would leak to the public surface).

### TD-04 API: API Gateway HTTP API

* **Chosen:** HTTP API (v2). Supports per-route throttling, IAM authorization on admin routes, CORS, and Lambda proxy integration with low cost.
* **Rejected:** REST API (higher price, features we do not need: usage plans, request validators we replicate in code); Function URLs (no route-level throttling or IAM-per-route); GraphQL/AppSync (no relational query need; adds a second contract).
* **Style:** REST + JSON, versioned `/v1`, OpenAPI 3.1 ([openapi/openapi.yaml](openapi/openapi.yaml)).

### TD-05 Database: DynamoDB

Access patterns (full list in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) §6) are key lookups and "all orders for one district", over **tens** of official orders and short-lived verification records. There are no joins or ad-hoc reporting needs.

| Criterion | DynamoDB | PostgreSQL (Aurora/RDS or Amplify Gen 3) |
|---|---|---|
| Access patterns | Key lookup + one GSI; fits | Overkill |
| Relationships | Supersession is a small graph over ≤ ~50 orders, computed **in memory** per request | Natural, but not needed at this size |
| Query complexity | None | Not needed |
| Development speed | `lib-dynamodb` + zod, no migrations | Schema migrations, drivers, connection handling in Lambda |
| Deployment | One SAM resource | VPC/proxy or Data API; Amplify Gen 3 is not used |
| Cost | On-demand ≈ pennies; TTL for retention | Aurora Serverless has non-zero baseline cost |
| Retention | Native TTL | Cron jobs |

**Revisit when:** more than ~500 official orders, or multiple districts with cross-district reporting. [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) §10 sketches the migration path. The engine package is storage-agnostic, so the swap would not touch verification rules.

### TD-06 OCR: provider abstraction, free by default

**Policy (from the project brief):** the prototype must not depend on a paid API, and the core journey must work if Textract and Bedrock are unavailable.

| Provider id | What it is | Cost | Default | Used for |
|---|---|---|---|---|
| `tesseract` | `tesseract.js` 7.0.0 (npm, Apache-2.0) with `@tesseract.js-data/hin` 1.0.0 and `@tesseract.js-data/eng` 1.0.0 (traineddata bundled with the Lambda or the laptop; no network download at run time). Per-word confidence and boxes | Free software; Lambda time falls inside AWS usage metering | **Yes** | Real user uploads (images and one-page PDFs rasterised in the browser) |
| `fixture` | Returns pre-recorded `OcrDocument`s keyed by SHA-256, or skips OCR for structured sample inputs | Free | Tests and "Try a sample" only | Unit, golden and e2e tests; demo without any OCR |
| `textract` | `DetectDocumentText` | **Usage-charged** (see [COST_AND_SECURITY.md](COST_AND_SECURITY.md)) | **Off** | Optional quality upgrade after the §9 checks pass |
| `bedrock-vision` | Multimodal transcription | **Usage-charged** | **Off** | Optional last-resort fallback, subject to G-7 |

Facts about the optional AWS provider (verified earlier in this project; re-check before enabling):

* Hindi is in **Category 3**, supported for text detection. Queries, Forms and handwriting are English-only or limited ([supported languages](https://docs.aws.amazon.com/textract/latest/dg/supported-languages.html); [features](https://aws.amazon.com/textract/features/)).
* Documented in Mumbai; **Hyderabad unverified** ([endpoints](https://docs.aws.amazon.com/general/latest/gr/textract.html)).
* Free Tier (new customers, 3 months): 1,000 pages/month of Detect Document Text ([pricing](https://aws.amazon.com/textract/pricing/)). This is an **allowance**, not a guarantee for every account.
* **Reported, not verified against AWS documentation:** a community article lists Textract as ineligible on the AWS Free plan. Do not assume a Free account and a Paid account have the same access.

Design consequences:

* `OcrProvider` is a port (`BACKEND_SPECIFICATION.md` §3). `OCR_PROVIDER` defaults to `tesseract`. Choosing `textract` requires `ENABLE_TEXTRACT=true` **and** the account checks in [INFRASTRUCTURE_DEPLOYMENT.md](INFRASTRUCTURE_DEPLOYMENT.md) §1 (PRE-11). Without the flag the SAM template does not even grant Textract permissions.
* If a paid provider is selected and fails, the system falls back to `tesseract`, never to another paid service.
* Tesseract returns word confidence, so the same low-confidence gates (G-2, G-3) apply. Its Hindi accuracy on photographed notices is **unmeasured**; thresholds are provisional and calibrated in M3 with real images. Low quality produces `REVIEW_REQUIRED`, never a guess.
* Tesseract runs in the worker Lambda (2048 MB provisional). **Unverified:** that `tesseract.js` 7.0.0 runs on `nodejs26.x`/arm64 Lambda with bundled WASM and traineddata. M0 includes a smoke test; if it fails, the deployed demo uses `fixture` samples plus local OCR on the laptop (documented fallback) and the architecture is unchanged.
* **Rejected as default:** Textract (cost and plan eligibility risk); Bedrock-only OCR (no confidence scores, paid).

### TD-07 AI interpretation: Bedrock, grounded and optional

* **Role:** locate and quote candidate fields in OCR text and propose normalised values, returned as strict JSON (Converse API with a JSON schema in a tool definition).
* **Not a decision-maker:** the model never sees the question "is school closed?", never sees the official order index, and has no tools or network. Verdicts come only from `@ksh/engine`.
* **Grounding (the key safeguard):** every proposed value must include a verbatim `quote` that (a) is a substring of the OCR text after whitespace and digit normalisation, and (b) when **re-parsed by deterministic code**, equals the proposed value. Otherwise the value is discarded (set to `ABSENT`) and flagged. So the model's *location* of a fact can be wrong without producing a wrong *value*.
* **Disabled by default** (`BEDROCK_ENABLED=false`, and no IAM permission is created unless `ENABLE_BEDROCK=true` at deploy time). Any Bedrock failure falls back to the rule-based extractor ([BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md) §5). Coverage drops, so more results become `REVIEW_REQUIRED`, but the product still works.
* **Model:** a small, fast model class is enough (extraction, not reasoning). Candidate: Claude Haiku 5.5 through the India profile (reported, TD-01). Model ID and per-token price are **inputs to be read from the console** and are never hard-coded.
* **Rejected:** letting the LLM output a verdict; Comprehend (no Hindi government-order semantics); fine-tuning (no time or data).

### TD-08 Frontend stack (all versions read from npm on 19 Dec 2026)

| Package | Version | Role | Compatibility checked |
|---|---|---|---|
| `react`, `react-dom` | 19.3.1 | UI | `react-router` 8.5.5 requires react ≥ 19.2.7 ✔ |
| `vite` | 8.4.4 | Build/dev | Node `^20.19 \|\| >=22.12` ✔; `@vitejs/plugin-react` 6.3.1 requires vite ^8 ✔ |
| `@vitejs/plugin-react` | 6.3.1 | React transform | peer: vite ^8 ✔ |
| `typescript` | **6.0.3** | Types | See TD-09 |
| `tailwindcss`, `@tailwindcss/vite` | 4.3.5 | Styling | plugin supports vite 5–8 ✔ |
| `react-router` | 8.5.5 | Routing, **library (declarative) mode** | ✔ |
| `@tanstack/react-query` | 5.108.9 | Server state, polling | ✔ |
| `react-hook-form` | 7.94.0 | Query form | ✔ |
| `zod` | 4.6.7 | Shared validation (client + server) | ✔ |
| `i18next` / `react-i18next` | 27.2.15 / 18.0.3 | English/Hindi | ✔ |
| `pdfjs-dist` | 6.5.438 | PDF preview, **lazy-loaded** on upload of a PDF | ✔ |
| `lucide-react` | 1.94.0 | Icons | ✔ |
| `@fontsource/noto-sans`, `@fontsource/noto-sans-devanagari` | 5.3.1 / 5.3.2 | Self-hosted fonts for Latin and Devanagari | ✔ |
| `@types/react`, `@types/react-dom` | 19.3.4 / 19.3.0 | Types | ✔ |

* **Component library:** **no shadcn/ui and no UI kit.** The product needs about 15 small components with a distinctive "public information" look; a kit would add Radix sub-packages and class-variance tooling for little gain. Use plain React + Tailwind. If a dialog or select proves hard to make accessible, add `@radix-ui/react-dialog` (1.3.6) for that one component.
* **State:** TanStack Query for server state; `useState` for UI state; the URL (`/check/:verificationId`) is the source of truth for a result. No Redux, Zustand or Context-based store.
* **Rejected:** Next.js (SSR unnecessary, extra hosting complexity); `react-router` framework mode (not needed).

### TD-09 TypeScript 6.0.3, not 7.1.2

The brief listed TypeScript 7.1.2 as a starting point. It *is* the npm `latest` (verified), but `typescript-eslint` 8.76.0 (the latest) declares `typescript: ">=4.8.4 <6.1.0"`. Using 7.1.2 would put lint tooling outside its supported range. TypeScript **6.0.3** is the newest 6.x release (verified from the registry's version list). It is supported by every tool in the stack (esbuild, Vite, Vitest do not use `tsc` for transforms). **Upgrade to 7.x only after `typescript-eslint` widens its peer range.** CDK's app entry uses `tsx` 4.23.16 rather than `ts-node` to avoid TypeScript-version coupling.

### TD-10 Hosting topology

* **S3 + CloudFront with Origin Access Control** serves the SPA.
* A second CloudFront behaviour `/v1/*` forwards to the HTTP API origin with caching disabled. The browser therefore sees **one origin**, which removes API CORS entirely. Only the S3 presigned-POST upload needs a bucket CORS rule, restricted to the CloudFront domain.
* A CloudFront Function blocks `/v1/admin/*` at the edge. Admin calls are made directly against the API's execute-api endpoint with SigV4 (TD-14).
* **Rejected:** Amplify Hosting (Gen 3 is not in Mumbai; Gen 2 hosting would mix frameworks); separate API domain (needs CORS and a second certificate).

### TD-11 Test stack

Vitest 5.1.2 (+ `@vitest/coverage-v8`; supports vite 6–8 and `@types/node` ≥ 24), Playwright 1.66.1 with `@axe-core/playwright` 4.14.1, fast-check 5.0.1 for property tests of class-range and date logic, `aws-sdk-client-mock` 4.1.0, jsdom 31.3.0, `@testing-library/react` 16.3.3. Details in [TESTING_STRATEGY.md](TESTING_STRATEGY.md).

### TD-12 Verdict set: five required plus `NOT_APPLICABLE`

The approved concept names five outcomes. The research report found real cases (for example a Lakhimpur Kheri order checked from Lucknow) where the honest answer is "this order is for somewhere or something else." Forcing that into `UNVERIFIED` would be misleading ("we couldn't find it") because we *did* read it and it simply does not apply. **`NOT_APPLICABLE` is added as a sixth verdict.** The five required outcomes keep their exact meanings and names.

### TD-13 Orchestration: a single async worker

`public-api` creates the record and invokes `process` asynchronously (`InvocationType: Event`). The worker runs OCR → extraction → verification, updating a status field. Timeout 180 s, reserved concurrency 5 (this also caps spend). **Step Functions and SQS are rejected for the MVP:** one linear pipeline of ≤ 3 minutes does not justify state-machine authoring or a queue. The explicit trigger to adopt Step Functions is multi-document batches or pipeline steps longer than 10 minutes.

### TD-14 Auth: anonymous users, IAM for admin

* Parents need no account (no personal data to protect, and sign-up would reduce use).
* Abuse is limited by route throttling, a per-IP counter and a daily global cap ([COST_AND_SECURITY.md](COST_AND_SECURITY.md) §3).
* Admin routes use API Gateway `AWS_IAM` authorization. Only IAM principals the team grants `execute-api:Invoke` on `/v1/admin/*` can call them (via `awscurl` or the CLI scripts). **Rejected:** Cognito (a user pool for four operators is overhead); static API keys (leak-prone).

### TD-15 Evidence-tier policy

Each official order has `evidenceTier`:

| Tier | Meaning | May produce MATCH / CONFLICT / SUPERSEDED? |
|---|---|---|
| `ORIGINAL_FILE` | A **named human opened the original official document** (PDF or image) and confirmed each recorded field against it (`source.verification`). Saving the file (`fileKey` + `sha256`) is expected but not what makes the order eligible | **Yes** (with a second reviewer, or an owner pre-verification for Fixtures A and B) |
| `OFFICIAL_LISTING` | An official page lists it, but nobody has read the file | No ("known lead") |
| `NEWS_ONLY` | Only press reports | No ("known lead") |

**Fixtures A and B** (the 17 Dec 2026 DM order and the 1 Jan 2023 Basic Education Officer order) are `ORIGINAL_FILE` with `verification.method = OWNER_PREVERIFIED_FIXTURE`: the project owner opened both original PDFs on the official site and supplied the contents. This documentation project did not re-fetch them (the PDF host is outside this environment's network allowlist) and does not need to. Their `fileKey`/`sha256` and verbatim `sourceQuote` are optional follow-ups for a human (M0, 10 minutes); until saved, the UI shows "original not saved by this project".

The tier rule still prevents a verifier built on news summaries. **New** official orders, and any user upload, go through the normal verification workflow.

### TD-16 Observability

Powertools for AWS Lambda (TypeScript) `logger` and `metrics` at 2.37.0 (verified), structured JSON logs, CloudWatch retention 14 days. **No OCR text, uploaded file names or user query values beyond class/date buckets are logged.** Metrics: verdict counts, stage durations, Textract/Bedrock failures, daily-cap hits.

### TD-17 Monorepo and Node

npm workspaces (no extra build orchestrator for six packages). Local Node **26** to match Lambda; Node ≥ 24 is acceptable (Vitest 5.1.2 requires `^22.12 || ^24 || >=26`; the sandbox used for this research had Node 22.23.5, which is below the project minimum). Lockfile `package-lock.json` is committed; versions are pinned without `^` for all direct dependencies.

### TD-18 Uploads: presigned POST

Presigned **POST** lets S3 enforce `content-length-range`, `Content-Type` and key-prefix conditions server-side; presigned PUT cannot enforce size limits. `@aws-sdk/s3-presigned-post` 3.1194.0 (verified). Bytes never pass through Lambda, avoiding the 6 MB payload limit.

### TD-19 PDF handling and page counting

**Default path:** the browser rasterises a one-page PDF to PNG before upload, so the server never parses PDFs and needs no `pdf-lib`. **Only when the optional Textract provider is enabled** does the worker use `pdf-lib` as below.

Cost control: the worker counts pages with `pdf-lib` 1.17.1 (`PDFDocument.load(..., {ignoreEncryption:false})`) **before** calling Textract and rejects more than 3 pages. `pdf-lib` is old but small, pure JavaScript and used read-only on untrusted bytes inside a size-limited, sandboxed Lambda. A parse failure is treated as `REVIEW_REQUIRED` (unreadable document).

**Owner OCR decision (19 Dec 2026, unchanged):** use embedded PDF text where a PDF has a usable text layer; otherwise `tesseract.js` with Hindi and English data (order `eng+hin`, see the note below) for scanned PDFs and images. All extracted text is untrusted evidence, never a verdict. Textract and Bedrock stay outside the current plan; no other OCR engine is selected. The current default path above does **not** yet use embedded text; how to add it is still open:

> **Owner decision (19 Dec 2026): language order `eng+hin`** (configurable, `TESSERACT_LANGS`). The Hindi and English data are both loaded, English primary. Reason: on the two available real circulars and synthetic Hindi samples, Hindi primary misread printed Latin digits; English primary read them correctly. A small-sample observation, not a general claim; re-evaluated in the broader calibration. With Hindi primary, Tesseract misread the Latin digits of dates and classes on synthetic Hindi and English pages (e.g. `कक्षा 12` → `कक्षा 2` at confidence 67); English primary read every digit correctly. Evidence: [M3_0_PDF_PAGE_DESIGN.md §10](M3_0_PDF_PAGE_DESIGN.md).

> **Superseded (19 Dec 2026):** the page-1-only proposal recorded here earlier was replaced by the owner-directed **multi-page design in [M3_0_PDF_PAGE_DESIGN.md](M3_0_PDF_PAGE_DESIGN.md)**: every page is read in the browser with PDF.js; pages whose embedded text passes deterministic quality checks use that text; the rest are rendered and read with Tesseract.js `hin+eng`; the worker re-extracts the text from the original PDF (text only, no rendering) and enforces whole-document limits and a coverage rule. Contract changes are listed there (C1–C11) with the milestone that implements each; until then, the parts of this section about the upload contract still describe the API as it stands.

## 4. AWS service inventory (selection summary)

| Service | Used? | Why / why not (full table in [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) §7) |
|---|---|---|
| S3 | Yes | Uploads, OCR cache, corpus originals, SPA files |
| CloudFront | Yes | HTTPS, single origin, edge block of admin paths |
| API Gateway HTTP API | Yes | Public + admin routes |
| Lambda | Yes | 3 functions |
| DynamoDB | Yes | 3 tables |
| Textract | Yes | Hindi/English printed-text OCR |
| Bedrock | Yes, optional at runtime | Field location/quoting |
| CloudWatch (Logs, Alarms) | Yes | Observability |
| AWS Budgets | Yes | Cost alerts |
| IAM | Yes | Least privilege roles |
| Step Functions, SQS, EventBridge, Cognito, WAF, Aurora, Amplify | No for MVP | Reasons in the architecture document |

## 5. Version pin list (direct dependencies)

Verified on 19 Dec 2026. Pin exactly; update only deliberately.

```
Runtime/language:  node 26 (min 24)   typescript 6.0.3   zod 4.6.7
Frontend:          react 19.3.1  react-dom 19.3.1  vite 8.4.4  @vitejs/plugin-react 6.3.1
                   tailwindcss 4.3.5  @tailwindcss/vite 4.3.5  react-router 8.5.5
                   @tanstack/react-query 5.108.9  react-hook-form 7.94.0
                   i18next 27.2.15  react-i18next 18.0.3  pdfjs-dist 6.5.438
                   lucide-react 1.94.0  @fontsource/noto-sans 5.3.1
                   @fontsource/noto-sans-devanagari 5.3.2
                   @types/react 19.3.4  @types/react-dom 19.3.0
Backend:           @aws-sdk/client-s3 3.1194.0  client-dynamodb 3.1194.0  lib-dynamodb 3.1194.0
                   client-textract 3.1194.0 (optional)  client-bedrock-runtime 3.1194.0 (optional)
                   @aws-sdk/s3-presigned-post 3.1194.0  @aws-sdk/s3-request-presigner 3.1194.0
                   @aws-lambda-powertools/logger 2.37.0  @aws-lambda-powertools/metrics 2.37.0
                   @types/aws-lambda 8.10.165  pdf-lib 1.17.1  @types/node 26.6.12
                   tesseract.js 7.0.0 (Apache-2.0)  @tesseract.js-data/hin 1.0.0  @tesseract.js-data/eng 1.0.0
Infra:             aws-sam-cli 1.175.0 (pip/pipx or installer; not an npm dependency)  cfn-lint 1.64.0 (pip)  tsx 4.23.16
                   (aws-cdk-lib / aws-cdk are no longer used)
Quality:           vitest 5.1.2  @vitest/coverage-v8 5.1.2  jsdom 31.3.0
                   @testing-library/react 16.3.3  @playwright/test 1.66.1
                   @axe-core/playwright 4.14.1  fast-check 5.0.1  aws-sdk-client-mock 4.1.0
                   eslint 10.17.0  typescript-eslint 8.76.0  prettier 3.10.3
```

## 6. Preview, beta and experimental items

| Item | Status | Handling |
|---|---|---|
| Lambda `nodejs26.x` | GA per 20 Nov 2026 announcement as cited by Classmethod; docs snapshots mixed | Verify in M0; fallback `nodejs24.x` |
| Amplify Gen 3 | GA (30 Nov 2026), not in Mumbai, 3 weeks old | Not used |
| Bedrock Claude Haiku 5.5 via India CRIS | GA per AWS What's New (reported) | Model ID verified in console in M0; feature-flagged |
| Textract "updated multilingual model, Nov 2026" | Third-party claim only | Ignored; not relied on |
| TypeScript 7.x | Latest, but outside `typescript-eslint` range | Not used (TD-09) |

## 7. Compatibility matrix (checked)

| Pair | Result |
|---|---|
| Vite 8.4.4 ↔ `@vitejs/plugin-react` 6.3.1 | peer `vite ^8.0.0` ✔ |
| Vite 8.4.4 ↔ `@tailwindcss/vite` 4.3.5 | peer `vite ^5.2 \|\| ^6 \|\| ^7 \|\| ^8` ✔ |
| Vitest 5.1.2 ↔ Vite 8 | peer `vite ^6.4 \|\| ^7 \|\| ^8` ✔ |
| Vitest 5.1.2 ↔ Node | engines `^22.12 \|\| ^24 \|\| >=26` ✔ |
| React Router 8.5.5 ↔ React 19.3.1 | peer react ≥ 19.2.7 ✔ |
| typescript-eslint 8.76.0 ↔ TypeScript 7.1.2 | ✘ (`<6.1.0`) → TD-09 |
| SAM CLI 1.175.0 ↔ `nodejs26.x` | present in build workflow, architectures and local image list (read from the wheel) ✔; `aws-lambda-builders` lists it ✔ |
| cfn-lint 1.64.0 ↔ `nodejs26.x` | template with `Runtime: nodejs26.x` lints clean in `ap-south-1` and `ap-south-2` ✔ |
| Powertools 2.37.0 ↔ Node 26 | Reported supported in AWS China announcement (6 Dec 2026) ✔ (not independently tested) |

## 8. Rejected technology and its re-entry trigger

| Rejected | Re-entry trigger |
|---|---|
| PostgreSQL | > 500 orders, multi-district reporting, or complex ad-hoc queries |
| Step Functions | Batch uploads, human review steps, or > 10 min pipelines |
| WAF | Public abuse beyond the throttle + daily cap |
| Cognito | Operators > 10 or a public admin UI |
| Amplify Gen 3 | Not used (TD-02); availability in the chosen region not needed |
| TypeScript 7 | `typescript-eslint` supports it |
| Bedrock Guardrails | Free-text user inputs are added |

## 9. Facts that are still unverified (check in Milestone 0)

Fixtures A and B contents are **not** on this list: they are given facts (TD-15).

1. **`tesseract.js` 7.0.0 on Lambda** (`nodejs26.x`, arm64, bundled WASM + traineddata, 2048 MB): smoke test with one image. Its Hindi accuracy on real notice photos is unmeasured.
2. **`nodejs26.x` deploys and runs in Mumbai** (tier 3, M0.5). Documentation lists it as supported (tier 1); fallback `nodejs24.x` via `LambdaRuntime` only on an actual failure.
3. **Optional, only if enabling Textract:** the account plan allows it; a `detect-document-text` call succeeds in the chosen region (Textract in `ap-south-2` is unverified); the current price for that region (the 2020 AWS price post shows $1.50 per 1,000 pages, not re-checked).
4. **Optional, only if enabling Bedrock:** model access, exact model/profile ID, and token price.
5. **Whether the original PDFs are saved** in the corpus bucket (file + SHA-256 + quote). Optional.
6. **Free-tier and credit terms on this specific account** (Cost Explorer / Billing console). Not assumed.

## 10. Sources

* tesseract.js: <https://www.npmjs.com/package/tesseract.js> (version, license, engines read from the npm registry on 19 Dec 2026); language data: `@tesseract.js-data/hin`, `@tesseract.js-data/eng`.
* WeMakeDevs Winter Hacks: <https://www.wemakedevs.org/aws/winter>, <https://www.wemakedevs.org/blogs/announcing-winter-hacks>
* AWS Textract supported languages: <https://docs.aws.amazon.com/textract/latest/dg/supported-languages.html>
* AWS Textract endpoints and quotas: <https://docs.aws.amazon.com/general/latest/gr/textract.html>
* AWS Textract pricing: <https://aws.amazon.com/textract/pricing/>; features: <https://aws.amazon.com/textract/features/>
* AWS Lambda runtimes: <https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html>
* Lambda Node.js 26 test (cites AWS announcement 20 Nov 2026): <https://dev.classmethod.jp/articles/aws-lambda-nodejs-26-support/>
* Lambda public-preview announcement (Aug 2026): <https://aws.amazon.com/about-aws/whats-new/2026/08/aws-lambda-node-js-python-public-preview/>
* Amplify Gen 3 coverage: <https://infoq.com/news/2026/12/aws-amplify-relaunch-postgres>, <https://builder.aws.com/content/3NUKAu3V2YqLdvwqEhZWMsGR1Dy/the-new-aws-amplify-gen-3-a-deep-dive-into-awss-agent-ready-app-platform>, <https://builder.aws.com/content/3MvaWd5QFhnBQnb0g1LGW2Pb0uv/aws-amplify-gen-3-in-practice-postgres-sign-in-and-bedrock-ai-in-one-app-and-what-changed-from-gen-2>
* Bedrock Claude Haiku via India CRIS (from the project research report): <https://aws.amazon.com/about-aws/whats-new/2026/12/bedrock-claude-haiku-india-cris/>
* Free plan / Textract eligibility (community; from the research report): <https://builder.aws.com/content/2zmBcwokU8Y0C1zacGmXsRDpXP6/aws-free-tier-unlock-in-free-credits-for-new-users>, <https://aws.amazon.com/free/free-tier-faqs/>
* npm registry (versions and peer ranges), read 19 Dec 2026.

# INFRASTRUCTURE_DEPLOYMENT.md — Kal School Hai?

> Framework: **AWS SAM** (`template.yaml`, SAM CLI 1.175.0) — [TD-02](TECHNOLOGY_DECISIONS.md). Region: **one Indian region chosen by parameter** (default Mumbai) — [AWS_COMPLIANCE_AUDIT.md](AWS_COMPLIANCE_AUDIT.md) §2. Nothing here has been deployed; this is the specification for `template.yaml`, `samconfig.toml` and `scripts/`.

## 1. Account prerequisites (Milestone 0 checklist)

Identifiers are `PRE-01`..`PRE-12` (renamed from `P-1`..`P-12` on 19 Dec 2026 so they no longer collide with the provenance tests `P-01`..`P-12` in [TESTING_STRATEGY.md](TESTING_STRATEGY.md) §5.4 or the access patterns `P-1`..`P-12` in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)). Except PRE-04 (local tool installation), every item is a console or live AWS operation that **the owner performs**; none of them has been done yet (status: [IMPLEMENTATION_STATUS.md](../IMPLEMENTATION_STATUS.md)).

| # | Action | Why | Verified how |
|---|---|---|---|
| PRE-01 | **Choose the region** by running `scripts/verify-region.sh ap-south-1 ap-south-2` (audit §2.4) and record the decision | Region is a parameter, not a constant | Output saved in the team notes |
| PRE-02 | If (and only if) `ap-south-2` is chosen: `aws account get-region-opt-status --region-name ap-south-2`, then enable it from Account settings (or `aws account enable-region --region-name ap-south-2`) and wait until `ENABLED` | Hyderabad is an opt-in Region, disabled by default; IAM data propagates only after enabling | Status `ENABLED` |
| PRE-03 | MFA on the root user; use IAM Identity Center or an admin role for work | Hygiene | console |
| PRE-04 | Install tools: AWS CLI v2, **SAM CLI ≥ 1.175.0**, Docker (for `sam local`), Node ≥ 24, `cfn-lint` | SAM supports `nodejs26.x` from the versions checked | `sam --version`, `docker ps` |
| PRE-05 | Create the `SecureString` parameter `/ksh/<stage>/ip-hash-secret` (32 random bytes, base64) in the chosen region | IP hashing for rate limits | `aws ssm get-parameter --with-decryption` |
| PRE-06 | Create the alerts SNS email subscription target (the template creates the topic; the subscription must be confirmed by email) | Alarm delivery | confirmation click |
| PRE-07 | `scripts/create-budget.sh` (AWS Budgets API; **not** a template resource, because the CloudFormation resource type was reported unavailable in `ap-south-2`) | Spend alerts | Budget visible |
| PRE-08 | Confirm the Lambda runtime label for `nodejs26.x` in the chosen region (record the console label); else deploy with `LambdaRuntime=nodejs24.x` | Preview runtimes have no SLA | `sam deploy` of the stack, `GET /v1/ready` shows `AWS_Lambda_nodejs26.x` |
| PRE-09 | **OCR benchmark (M0.5b gate, TESTING §12c)**, then a smoke test on the deployed `ProcessFunction` (needs the M3 provider and the M4 worker, so it is an M4 exit check, not M2) | Default OCR must work on AWS | A sample image reaches `COMPLETE` with `ocrProvider: tesseract` |
| PRE-10 | Record billing facts (plan, credits and expiry) | Cost model depends on them | Written note |
| PRE-11 | **Only if enabling Textract:** confirm access in the chosen region with one CLI call | Optional, off by default | CLI call succeeds |
| PRE-12 | **Only if enabling Bedrock:** enable model access; note the `in.`-prefixed inference-profile ID and price | Optional, off by default | `Converse` call succeeds |

## 2. Environments and stacks

| Stage | Stack name | Purpose | Data | Deletion policy |
|---|---|---|---|---|
| `local` | none | UI/engine work with in-memory adapters; `sam local` for Lambda-shaped tests | Fixtures | — |
| `dev` | `ksh-dev` | Integration, smoke, rehearsal | Synthetic allowed | `Delete` |
| `prod` | `ksh-prod` | Hackathon submission and demo | **Real orders only** | `Retain` for tables and buckets, termination protection on |

Both stacks live in the same account and the **same Indian region** (no multi-region).

## 3. Region as a parameter (nothing hard-coded)

| Layer | Mechanism |
|---|---|
| Deploy | `samconfig.toml` per stage: `region = "<code>"`; override with `sam deploy --region`. `scripts/*.sh` read `KSH_REGION` (default from the stage's samconfig) |
| Template | No region literals. ARNs and hostnames use `${AWS::Region}`, `${AWS::Partition}`, `${AWS::AccountId}`; S3 names include the region |
| Runtime | Lambdas receive `AWS_REGION` from the platform; SDK clients are built with no explicit region |
| Frontend | `/config.json` generated at deploy time contains `region` (display only) and `apiBase` (`/v1`) |
| Lint | ESLint rule and a template test fail on the literals `ap-south-1` and `ap-south-2` outside docs and `samconfig.toml` |
| Opt-in | If `ap-south-2` is used, PRE-02 must be done before `sam deploy` |

## 4. Resource inventory (per stage `<s>`; every item is created by `template.yaml` unless noted)

| Logical ID | Type | Name pattern | Key settings |
|---|---|---|---|
| `WebBucket` | `AWS::S3::Bucket` | `ksh-<s>-web-<acct>-<region>` | Block all public access, SSE-S3, TLS-only policy, read only via CloudFront OAC |
| `DataBucket` | S3 | `ksh-<s>-data-<acct>-<region>` | Block public access, SSE-S3, TLS-only; lifecycle: `uploads/` 1 day, `ocr/` 7 days, abort multipart 1 day; CORS: `POST` from the CloudFront domain only (the origin string is built with the distribution domain output, not a `GetAtt` loop; see audit §5.1) |
| `CorpusBucket` | S3 | `ksh-<s>-corpus-<acct>-<region>` | Versioned, block public access, SSE-S3, TLS-only, `Retain` |
| `OrdersTable` | `AWS::DynamoDB::Table` | `ksh-<s>-orders` | PK `pk`/SK `sk`, GSI `gsi1`, on-demand, PITR on, deletion protection (prod) |
| `VerificationsTable` | DynamoDB | `ksh-<s>-verifications` | PK/SK, on-demand, TTL `expiresAt` |
| `OpsTable` | DynamoDB | `ksh-<s>-ops` | PK/SK, on-demand, TTL `ttl` |
| `PublicApiFunction` | `AWS::Serverless::Function` | `ksh-<s>-public-api` | `Runtime: !Ref LambdaRuntime` (default `nodejs26.x`), `arm64`, 512 MB, 15 s, esbuild |
| `AdminApiFunction` | Serverless::Function | `ksh-<s>-admin-api` | 512 MB, 30 s, `ReservedConcurrentExecutions: 2` |
| `ProcessFunction` | Serverless::Function | `ksh-<s>-process` | **2048 MB (provisional until the M0.5b benchmark sets it)**, 180 s, `ReservedConcurrentExecutions: 5`, `EventInvokeConfig {MaximumRetryAttempts: 0}`; tesseract worker and `eng`/`hin` traineddata packaged as assets |
| `HttpApi` | `AWS::Serverless::HttpApi` | `ksh-<s>-api` | Public routes `NONE`; `/v1/admin/*` routes `AWS_IAM`; access log to CloudWatch (no IP/query); stage throttling 20 rps / burst 40 |
| `WebOac`, `Distribution`, `CachePolicies`, `ResponseHeadersPolicy` | CloudFront | — | Default behaviour → `WebBucket` via OAC; `/v1/*` → `HttpApi` (caching disabled, all methods, forward all viewer headers except `Host`); SPA fallback on the default behaviour only; HTTPS redirect; TLS ≥ 1.2; price class 200 |
| `BlockAdminFunction` | `AWS::CloudFront::Function` | `ksh-<s>-block-admin` | Viewer-request: 403 JSON for URIs starting `/v1/admin` |
| Log groups | `AWS::Logs::LogGroup` | `/aws/lambda/ksh-<s>-*`, API access logs | Retention 14 days |
| `AlertsTopic` | `AWS::SNS::Topic` | `ksh-<s>-alerts` | Email subscription (parameter `AlertEmail`) |
| Alarms (7) | `AWS::CloudWatch::Alarm` | see §10 | Action: `AlertsTopic` |
| `FlagsParameter` | `AWS::SSM::Parameter` | `/ksh/<s>/flags` | JSON kill switches (§11.3) |
| `/ksh/<s>/ip-hash-secret` | SSM `SecureString` | created manually (PRE-05) | read by the Lambdas |
| Monthly budget | **Not in the template** | `scripts/create-budget.sh` | AWS Budgets API (global service) |

Not created: VPC, NAT gateway, WAF, Cognito, Step Functions, customer-managed KMS keys, X-Ray (rationale in [TECHNOLOGY_DECISIONS.md](TECHNOLOGY_DECISIONS.md) §8).

### 4.1 Template parameters and conditions

| Parameter | Default | Meaning |
|---|---|---|
| `Stage` | `dev` | `dev` or `prod` |
| `LambdaRuntime` | `nodejs26.x` | Fallback `nodejs24.x` |
| `AlertEmail` | (required) | SNS subscription |
| `EnableTextract` | `false` | Adds Textract IAM statements to `ProcessRole` when `true` |
| `EnableBedrock` | `false` | Adds Bedrock IAM statements when `true` |
| `BedrockModelId` | `""` | `in.`-prefixed profile ID, only when enabled |
| `OcrProvider` | `tesseract` | Env for `ProcessFunction` |
| `DailyVerificationCap` | `300` | Env default; SSM flag overrides |
| `ProtectData` | `true` for prod | Drives `DeletionPolicy` via conditions |

Conditions: `TextractOn`, `BedrockOn`, `IsProd`. A template test asserts that, with defaults, **no** IAM statement mentions `textract:` or `bedrock:`.

## 5. Diagrams

### 5.1 Request and data flow (deployed)

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| CF[CloudFront]
  CF -->|static| WEB[(WebBucket S3)]
  CF -->|"/v1/*"| API[API Gateway HTTP API]
  API --> PUB[PublicApiFunction Lambda]
  API -->|SigV4| ADM[AdminApiFunction Lambda]
  PUB --> OT[(OrdersTable DynamoDB)]
  PUB --> VT[(VerificationsTable DynamoDB)]
  PUB --> XT[(OpsTable DynamoDB)]
  U -->|presigned POST| DB[(DataBucket S3)]
  PUB -->|async Invoke| PRC[ProcessFunction Lambda]
  PRC --> DB
  PRC --> OT
  PRC --> VT
  PRC --> XT
  PRC -.optional, off by default.-> TX[Textract]
  PRC -.optional, off by default.-> BR[Bedrock]
  ADM --> OT
  ADM --> CB[(CorpusBucket S3)]
  OP[Operator] -->|"sam deploy / corpus:publish"| CB
```

### 5.2 IAM boundaries

```mermaid
flowchart TB
  R1[PublicApiRole] -->|read| OT[(orders)]
  R1 -->|rw| VT[(verifications)]
  R1 -->|counters| XT[(ops)]
  R1 -->|uploads/* sign, head, get, delete| DB[(data)]
  R1 -->|InvokeFunction| F3[ProcessFunction]
  R2[AdminApiRole] -->|read+write| OT
  R2 -->|audit+index| XT
  R2 -->|read| CB[(corpus)]
  R2 -->|InvokeFunction| F3
  R3[ProcessRole] -->|read| OT
  R3 -->|rw| VT
  R3 -->|read| XT
  R3 -->|uploads get/delete; ocr rw| DB
  R3 -.only if EnableTextract.-> TX[Textract]
  R3 -.only if EnableBedrock.-> BR[Bedrock]
  R4[Operator principal] -->|execute-api:Invoke /v1/admin/*| API[HTTP API]
```

### 5.3 Deployment pipeline

```mermaid
flowchart LR
  G[git push] --> CI[CI: lint, typecheck, unit, golden, contract, sam validate --lint, cfn-lint]
  CI --> B[sam build]
  B --> D1[sam deploy dev]
  D1 --> W1[deploy-web.sh dev]
  W1 --> SM[smoke + integration + e2e]
  SM --> D2[sam deploy prod, after approval]
  D2 --> W2[deploy-web.sh prod]
  W2 --> SM2[prod smoke: AWS-proof checks]
```

## 6. IAM permissions (least privilege)

Expressed in SAM as inline `Policies` statements per function (no managed `*FullAccess` policies, no `Resource: '*'` except where AWS does not support resource scoping).

| Role | Allow | Conditions / notes |
|---|---|---|
| `PublicApiFunction` | DynamoDB `GetItem`, `Query` on `OrdersTable` and its `gsi1`; `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`, `TransactWriteItems` on `VerificationsTable`; `GetItem`, `UpdateItem` on `OpsTable`; S3 `PutObject` (to sign POST), `GetObject`, `HeadObject`, `DeleteObject` on `DataBucket/uploads/*`; S3 `GetObject` on `CorpusBucket/orders/*` (to presign); `lambda:InvokeFunction` on `ProcessFunction`; `ssm:GetParameter` on `/ksh/<s>/*`; logs (managed by SAM's basic execution) | `dynamodb:LeadingKeys` limits `VerificationsTable` to `VER#*`, `UPL#*`, `IDEM#*` and `OrdersTable` reads to `ORDER#*`, `DISTRICT#*` |
| `AdminApiFunction` | `GetItem`, `Query`, `PutItem`, `TransactWriteItems` on `OrdersTable`; `GetItem`, `UpdateItem` on `VerificationsTable`; `PutItem`, `GetItem` on `OpsTable`; S3 `GetObject`, `HeadObject` on `CorpusBucket/*`; `lambda:InvokeFunction` on `ProcessFunction`; logs | No access to `DataBucket` |
| `ProcessFunction` | `GetItem`, `Query` on `OrdersTable`; `GetItem`, `UpdateItem` on `VerificationsTable`; `GetItem` on `OpsTable`; S3 `GetObject`, `DeleteObject` on `DataBucket/uploads/*`; S3 `GetObject`, `PutObject` on `DataBucket/ocr/*`; `ssm:GetParameter`; logs. **Conditional (`!If TextractOn`):** `textract:DetectDocumentText`, `StartDocumentTextDetection`, `GetDocumentTextDetection` (resource `*`, no resource-level scoping). **Conditional (`!If BedrockOn`):** `bedrock:InvokeModel` on the inference-profile and foundation-model ARNs for `BedrockModelId` | By default the role **cannot** call Textract or Bedrock |
| Operators | A managed policy `ksh-<s>-admin-invoke` (output of the stack): `execute-api:Invoke` on `arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:<apiId>/*/*/v1/admin/*`; S3 `PutObject`, `GetObject`, `ListBucket` on `CorpusBucket`; DynamoDB writes on `OrdersTable`/`OpsTable` for `corpus:publish` | Use an MFA-protected role |
| CloudFront | OAC grants `s3:GetObject` on `WebBucket` only | Bucket policy conditioned on the distribution ARN (`AWS:SourceArn`) |

All buckets deny requests with `aws:SecureTransport = false`. Verification: `scripts/audit-iam.sh` runs `aws iam simulate-principal-policy` for a list of allow/deny probes (e.g. `PublicApiFunction` **cannot** `dynamodb:PutItem` on `OrdersTable`; `ProcessFunction` **cannot** `textract:DetectDocumentText` by default) and a test fails if a deny probe is allowed.

## 7. Storage, database, functions, API configuration

* **Bundling:** SAM `Metadata: BuildMethod: esbuild`, ESM output, target `node24`+ (confirm accepted values in M2), `Minify`, `Sourcemap`, `@aws-sdk/*` bundled and pinned. `NODE_OPTIONS=--enable-source-maps`.
* **Environment:** see [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md) §8. Table and bucket names are injected with `!Ref`/`!Sub`. `ADAPTERS=aws` is set by the template; the code refuses `ADAPTERS=memory` when `AWS_EXECUTION_ENV` is present (so a deployed stack can never run on in-memory data).
* **API Gateway:** HTTP API, `$default` stage with auto-deploy, JSON access logs (request id, route, status, latency; no IP). Per-route throttles: uploads and verifications 5 rps, reads 10 rps, admin 5 rps.
* **DynamoDB:** keys and TTL exactly as in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).
* **S3 CORS (`DataBucket`):** `POST` only, origin = the CloudFront domain, `ExposeHeaders: [ETag]`, `MaxAgeSeconds: 600`.
* **Response headers added by the functions (AWS-proof headers):** `x-ksh-region` (= `AWS_REGION`), `x-ksh-runtime` (= `AWS_EXECUTION_ENV`), `x-ksh-request-id` (= Lambda `awsRequestId`). No account IDs or ARNs.

## 8. Frontend hosting

* `scripts/deploy-web.sh <stage>`: `aws s3 sync apps/web/dist s3://<WebBucket>` with `Cache-Control` (`no-cache` for `index.html` and `config.json`; `public, max-age=31536000, immutable` for hashed assets), writes `config.json` from stack outputs, then `aws cloudfront create-invalidation --paths '/*'`.
* **`config.json`:** `{ "stage": "prod", "region": "<code>", "apiBase": "/v1", "dataBucketHost": "<bucket>.s3.<region>.amazonaws.com", "maxUploadBytes": 8388608, "maxPages": 1, "district": "UP-LKO" }`. The production build has **no mock mode**; `apiBase` is always the same-origin `/v1`.
* **Security headers** (CloudFront response headers policy): HSTS, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`, `X-Frame-Options: DENY`, and a CSP: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' https://ksh-<s>-data-<acct>-<region>.s3.<region>.amazonaws.com; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'` (names built with `!Sub`, no `GetAtt`).
* **Domain:** default `*.cloudfront.net`. A custom domain needs ACM in `us-east-1` and DNS (not planned).

## 9. Deployment process

| Step | Command | Gate |
|---|---|---|
| 1 | `npm ci` | lockfile unchanged |
| 2 | `npm run lint && npm run typecheck && npm test` | green |
| 3 | `sam validate --lint` and `cfn-lint template.yaml --regions <region>` | no errors (this is also the region-availability check for resource types) |
| 4 | `npm run build -w apps/web` | bundle budget |
| 5 | `sam build` | esbuild bundles three functions |
| 6 | `sam deploy --config-env <stage> --region <region> --parameter-overrides Stage=<stage> AlertEmail=<mail> EnableTextract=false EnableBedrock=false` | **change set reviewed**; `--no-confirm-changeset` is not used for `prod` |
| 7 | `scripts/deploy-web.sh <stage>` | site reachable at the `DistributionDomain` output |
| 8 | `npm run corpus:validate && npm run corpus:publish -- --stage <stage>` | eligibility report reviewed |
| 9 | `npm run smoke -- --stage <stage>` (**AWS-proof smoke**, audit §6) | all checks pass |
| 10 | (dev) `npm run test:integration`, `npm run test:e2e` | green |

Promotion to `prod` is manual from a clean `main` commit tagged `release-N`. CI has no AWS credentials: it runs steps 1–5 only (SAM build needs none).

### 9.1 Local testing with SAM

| Task | Command | Notes |
|---|---|---|
| Invoke a function with a sample event | `sam local invoke ProcessFunction -e events/process-sample.json --env-vars env.local.json` | Needs Docker. `env.local.json` sets `ADAPTERS=memory`, `OCR_PROVIDER=fixture`. Allowed locally only |
| Run the HTTP API locally | `sam local start-api --env-vars env.local.json` | Same Lambda code behind a local API Gateway emulation; the browser UI can point at it |
| Everything without Docker | `npm run dev` | Vite + `scripts/dev-server.ts` (same handlers, in-memory adapters) |
| Rapid cloud iteration | `sam sync --stack-name ksh-dev --watch` | `dev` only |
| Logs | `sam logs --stack-name ksh-dev --tail` | Evidence during the demo |

Docker and the `nodejs26.x` image availability are not verified; if absent, use `LambdaRuntime=nodejs24.x` locally or the `npm run dev` path.

## 10. Monitoring and alarms

| Alarm | Metric | Threshold | Why |
|---|---|---|---|
| `ProcessErrors` | Lambda `Errors` (process) | ≥ 1 in 5 min | Pipeline crash |
| `ProcessThrottles` | Lambda `Throttles` | ≥ 1 in 5 min | Reserved concurrency hit (cost guard working) |
| `Api5xx` | HTTP API `5xx` | ≥ 3 in 5 min | Backend failure |
| `OcrUnavailable` | custom `VerificationFailed{code=OCR_UNAVAILABLE}` | ≥ 1 in 15 min | OCR provider failing |
| `BedrockFallbackRate` | custom `BedrockFallback` | ≥ 5 in 15 min | Only meaningful if Bedrock is enabled |
| `DailyCapHit` | custom `DailyCapHit` | ≥ 1 | Demand or abuse |
| `DdbThrottle` | DynamoDB `ThrottledRequests` | ≥ 1 in 5 min | Hot partition |

A single CloudWatch dashboard `ksh-<s>` shows verdict counts, stage latency, failures and cache hit rate. X-Ray is off.

## 11. Cost monitoring and rollback

### 11.1 Cost monitoring

* `scripts/create-budget.sh <stage>`: monthly USD budget (suggested 10 dev / 25 prod) with alerts at 50% and 80% actual and 100% forecast to the alerts email.
* Hard controls (these cap spend, budgets only warn): `ProcessFunction` reserved concurrency 5; `DAILY_VERIFICATION_CAP`; page cap; timeouts; rate limits. Full list in [COST_AND_SECURITY.md](COST_AND_SECURITY.md) §3.
* Tags (`Project=KalSchoolHai`, `Stage`) are applied through the SAM `Tags` global.

### 11.2 Rollback and recovery

| Failure | Action | Time |
|---|---|---|
| Failed `sam deploy` | CloudFormation rolls back automatically | minutes |
| Bad code deployed | `git revert` / previous tag → `sam build && sam deploy` | ~5 min |
| Bad frontend | Re-run `deploy-web.sh` from the previous tag | ~5 min |
| Wrong official order data | `corpus:publish` the corrected JSON (new revision; old stays in `REV#`); PITR only for catastrophes | minutes |
| Wrong verdicts | **`pause=true`** (below), add the golden case, fix, redeploy | seconds |

RPO ≤ 5 min for orders (PITR); verification data is disposable. RTO ≤ 30 min by redeploy. These are prototype targets, not SLAs.

### 11.3 Runtime flags (SSM `/ksh/<s>/flags`, 60 s cache)

`{"pause": false, "bedrockEnabled": false, "dailyCap": 300, "retainUploads": false}`. `pause=true` blocks new uploads with 503 and keeps reads working (M4 as built: `SERVICE_PAUSED` on uploads, verifications and corrections; reads and delete continue; queued jobs finish. Locally the flags are an injectable in-process source, `StaticFlags`; `KSH_PAUSE=1` starts the dev server paused. Only `pause` is acted on so far; the SSM adapter comes with deployment). `retainUploads=true` keeps uploaded **sample** files until the 1-day lifecycle expiry instead of deleting them on completion; it exists only so the demo can show the S3 object (audit §7) and must be `false` for real users.

## 12. Local development

| Task | Command |
|---|---|
| Install | `npm ci` |
| UI + fake backend | `npm run dev` |
| Engine tests only | `npm test -w @ksh/engine` |
| Golden tests | `npm run test:golden` |
| SAM-shaped local run | `sam local start-api` (§9.1) |
| Real-AWS integration | `KSH_INTEGRATION=1 npm run test:integration -- --stage dev` |
| Template checks | `sam validate --lint`, `cfn-lint template.yaml --regions <region>`, `npm run test:infra` |

## 13. Services that may incur charges (do not assume the Free plan covers them)

Categories: **FREE-DEV** (free tools), **ALLOWANCE** (account-dependent free tier), **CREDIT** (temporary), **CHARGEABLE**.

| Service | Charge driver | Control | Class |
|---|---|---|---|
| Tesseract OCR (default) | Lambda duration and memory | 2048 MB, timeout, reserved concurrency 5, daily cap | Free software; Lambda metered |
| Textract | Per page | 1-page cap (3 if enabled), OCR cache, daily cap; **optional, off by default** | CHARGEABLE / ALLOWANCE |
| Bedrock | Tokens | Off by default; `maxTokens 1500`; daily cap | CHARGEABLE / CREDIT |
| API Gateway HTTP API | Requests | Throttling | ALLOWANCE → CHARGEABLE |
| Lambda | Requests, GB-seconds | Reserved concurrency, timeouts | ALLOWANCE → CHARGEABLE |
| DynamoDB | Request units, storage, PITR | On-demand, small items, TTL | ALLOWANCE → CHARGEABLE |
| S3 | Storage, requests | Lifecycle expiry | ALLOWANCE → CHARGEABLE |
| CloudFront | Requests, transfer | Small static site | ALLOWANCE |
| CloudWatch | Logs ingestion, alarms, dashboard | 14-day retention, ≤ 10 alarms, 1 dashboard | ALLOWANCE → CHARGEABLE |
| AWS Budgets, SNS email, IAM, SSM standard, CloudFormation | Free or negligible | — | Free (verify Budgets count) |

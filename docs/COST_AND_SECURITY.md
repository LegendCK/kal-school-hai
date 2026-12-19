# COST_AND_SECURITY.md — Kal School Hai?

> Binding constraint from the project brief: **the prototype must not depend on paid third-party APIs or incur avoidable usage charges**, and the core journey must be demonstrable without Textract or Bedrock. This document classifies every service, sets the safeguards (§3), models the threats (§4) and estimates cost (§5). Prices below are **inputs to verify on the AWS pricing pages and in the Billing console**; they are not a quote.

## 1. Cost principles

1. **No paid third-party API is required or planned.** Third-party software is open source and runs locally or inside our own Lambda.
2. **Paid AWS-side adapters are optional and ship disabled** (Textract, Bedrock). Disabled means: the flag is false, the code path is not constructed, and the SAM template does not grant the IAM actions (conditions `TextractOn`/`BedrockOn`) (CS-01, CS-04 in [TESTING_STRATEGY.md](TESTING_STRATEGY.md)).
3. **Do not assume a Free account and a Paid account have the same service access or free-tier eligibility.** Record what this account actually shows (PRE-10 in [INFRASTRUCTURE_DEPLOYMENT.md](INFRASTRUCTURE_DEPLOYMENT.md)).
4. **Do not deploy or enable a paid service to make the architecture look complete.** Anything chargeable that is not needed for the core journey is documented here and left off.
5. **Cap first, monitor second.** Hard limits (concurrency, quotas, timeouts, daily cap) bound spend; budgets and alarms only tell us.

## 2. Service classification

Categories (as the brief requires us to distinguish):

* **FREE-DEV**: free tools with a genuinely free local workflow.
* **ALLOWANCE**: AWS free-tier allowance; availability depends on the account (verify).
* **CREDIT**: temporary promotional credit; expires; not a price.
* **CHARGEABLE**: billed per use once any allowance or credit is exhausted or if none applies.

| Item | Role | Category | Usage-based charge driver | Default | Notes |
|---|---|---|---|---|---|
| Node, npm, Vite, React, Tailwind, TypeScript, Vitest, Playwright, fast-check | Build and test | FREE-DEV | none | on | Open source |
| `tesseract.js` 7.0.0 + `hin`/`eng` data | Default OCR | FREE-DEV (software) | When run in Lambda: duration × memory | **on** | Local laptop run is free; Lambda time is metered (below) |
| `fixture` OCR provider, sample documents | Tests, demo | FREE-DEV | none | tests/samples | |
| Local dev server with in-memory adapters | Development | FREE-DEV | none | on | No AWS needed |
| GitHub public repo, Actions | Source, CI | FREE-DEV (public repo allowance; verify) | Minutes on private repos | on | CI holds no AWS credentials |
| AWS Lambda (3 functions) | Compute | ALLOWANCE → CHARGEABLE | Requests, GB-seconds | on | Reserved concurrency and timeouts cap spend |
| API Gateway HTTP API | API | ALLOWANCE (new-account, time-limited; verify) → CHARGEABLE | Per million requests | on | Throttled |
| DynamoDB on-demand (3 tables) | State | ALLOWANCE (storage) / CHARGEABLE (requests) | Read/write request units, storage, PITR on `orders` | on | PITR adds a small storage-based charge; can be disabled for `dev` |
| S3 (3 buckets) | Files, site | ALLOWANCE → CHARGEABLE | Storage, requests, transfer | on | Lifecycle expiry |
| CloudFront | CDN | ALLOWANCE → CHARGEABLE | Requests, data transfer | on | Verify plan terms; price class 200 |
| CloudWatch Logs, metrics, alarms, one dashboard | Observability | ALLOWANCE → CHARGEABLE | Ingestion, storage, alarms beyond allowance | on | 14-day retention, ≤ 10 alarms |
| SNS (email), SSM Parameter Store (standard), IAM, AWS Budgets | Support | Free or negligible; verify Budgets count | — | on | |
| CloudFormation / SAM CLI | Deploy | Free | — | on | Resources it creates are billed |
| **Amazon Textract** | Optional OCR | **CHARGEABLE** (ALLOWANCE for eligible new customers, see below) | Per page | **off** | Reported unavailable on the Free plan (unverified). Mumbai price in the 2020 AWS post: $1.50 per 1,000 pages (re-check) |
| **Amazon Bedrock** | Optional field locator | **CHARGEABLE** (CREDIT may apply) | Input/output tokens | **off** | Model, ID and price unverified |
| WAF, Cognito, Step Functions, KMS customer keys, GuardDuty, X-Ray, Route 53/custom domain, ACM | Not used | CHARGEABLE | various | **not deployed** | Rejected in TECHNOLOGY_DECISIONS §8 |

**Free-tier and credit statements to treat carefully.** The Textract free allowance (1,000 pages/month of Detect Document Text for new customers for 3 months) comes from the AWS pricing page and is an allowance for eligible accounts. A community report says Textract is not available on the AWS Free plan. AWS credits, where present, are temporary and are not a reason to leave a paid feature on. None of these facts is assumed for this account; INFRA PRE-10 records what the console shows.

## 3. Usage limits and safeguards against accidental high volume

### 3.1 Hard limits (these bound the spend)

| Control | Value | Where | Effect |
|---|---|---|---|
| Per-IP upload and verification quota | 10 per hour per salted IP hash | `ops` counters (TTL 2 h) | `429 RATE_LIMITED` |
| Global daily cap | `DAILY_VERIFICATION_CAP` = 300 (flag-overridable) | `ops` counter | `429 DAILY_CAPACITY_REACHED`; alarm |
| Upload size | ≤ 8 MiB (S3 POST policy and API) | S3, API | Rejected before any OCR |
| Page cap | 1 page by default; 3 only if Textract is enabled | browser + worker | Rejected before any OCR |
| OCR cache | SHA-256 → `ocr/<sha>.json`, 7 days | S3 | Duplicate uploads cost nothing |
| `ProcessFn` reserved concurrency | 5 | Lambda | At most five documents processed at once |
| Lambda timeouts | public-api 15 s, admin-api 30 s, process 180 s (tesseract call limited to 90 s) | Lambda | Bounded duration |
| Async retries | `retryAttempts: 0` | Lambda | No hidden re-runs |
| API throttling | stage 20 rps / burst 40; uploads and verifications 5 rps | API Gateway | Bounded request volume |
| Stuck-job cleanup | derived `FAILED(TIMEOUT)` after 5 min | API | Prevents polling storms |
| Client polling | 1.5 s then 3 s, max 90 s, stops on terminal state | Frontend | Bounded GETs |
| Paid providers | Disabled by flags and absent IAM | SAM parameters `EnableTextract`/`EnableBedrock`, env | Cannot be called by accident |
| Kill switch | SSM `/ksh/<s>/flags` `pause=true` | Runtime | Blocks new uploads within ~60 s without a deploy |

### 3.2 Monitoring (tells us, does not stop spend)

* **AWS Budget** per stage: USD 10 (`dev`) and USD 25 (`prod`) suggested; alerts at 50% and 80% actual and 100% forecast to the alerts email. Values are suggestions for the team to set; adjust to the credit or plan on the account.
* **CloudWatch alarms** (INFRASTRUCTURE §9): process errors/throttles, API 5xx, OCR unavailable, daily cap hit, DynamoDB throttling.
* **Cost Explorer review** at the end of each build day; first look at Lambda GB-seconds, then any Textract/Bedrock lines (should be zero).
* **Cost-allocation tags** `Project=KalSchoolHai`, `Stage`.
* A budget **action** that disables resources is not configured (an action-enabled budget may be chargeable; unverified). The `pause` flag is the manual equivalent.

### 3.3 Logging controls

* Powertools logger at `INFO`; `DEBUG` is off in `prod` and requires a deploy.
* **No OCR text, file names, free-text input or raw IPs are logged.** Test CS-10 asserts it.
* Log groups retain 14 days; API access logs omit IP and query strings.
* Metrics are low-cardinality (verdict, stage, error code), so custom-metric charges stay at a handful of series.

### 3.4 Enabling an optional paid provider (procedure)

1. A named teammate writes the reason, expected volume and the cap in the PR.
2. Verify eligibility and price (INFRA PRE-11 or PRE-12) and record the screenshot/link.
3. Deploy with `EnableTextract=true` (or `EnableBedrock=true`), set `ENABLE_*=true`, and the provider variable; keep the daily cap.
4. Run one sample; check Cost Explorer next day.
5. Revert the flags after the demo unless the team agrees to keep it.

## 4. Threat model

Assets: the integrity of verdicts, parents' trust, the corpus of official orders, uploaded documents (may contain personal data), and the AWS bill.

| ID | Threat | Likelihood / impact | Controls | Residual |
|---|---|---|---|---|
| T-01 | **Cost exhaustion** by automated uploads (denial of wallet) | M / M | §3.1 limits, caps, reserved concurrency, paid providers off, budget alerts | Daily cap can be consumed by one abuser (availability loss, not a bill) |
| T-02 | **Prompt injection** inside an uploaded notice | M / H (if an LLM decided) | Default path has no LLM. If Bedrock is enabled: model sees OCR text only, no tools, cannot output a verdict, **grounding** drops ungrounded values, engine is deterministic (SEC-01) | Wrong extraction ⇒ `REVIEW_REQUIRED` or a conflict, never a fabricated MATCH |
| T-03 | **Misleading result** (false reassurance) | M / H | Verdict vocabulary, evidence-tier policy, "no match ≠ fake", "not real-time", "not a closure order" copy, forbidden-claims lint | Users may still over-trust; wording tested |
| T-04 | **Corpus poisoning or error** (wrong curated order) | L / H | Two-person rule, original-verified tier, `contentHash`, revisions, audit log, SigV4 admin, corpus validation, golden tests | A reviewer error is possible; `pause` and corrected republish |
| T-05 | **Admin exposure** | L / H | `AWS_IAM` on admin routes, CloudFront Function blocks `/v1/admin/*` publicly, least-privilege roles | Compromised operator credentials |
| T-06 | **XSS / content injection** from OCR text or corpus fields | M / M | Text rendered as text, CSP `script-src 'self'`, React escaping, no `dangerouslySetInnerHTML` (lint) | Low |
| T-07 | **Personal data in uploads** (names, phone numbers, photos in a notice) | M / M | The product collects none by design; uploads deleted on completion and by lifecycle at 1 day; OCR text and results 7 days; no logs of content; delete endpoint; private buckets; HTTPS only; UI warns "do not include children's names or phone numbers" | Data exists transiently in S3 and DynamoDB; DPDP-style obligations are not legally assessed here (not legal advice) |
| T-08 | **IDOR / enumeration** of verifications | L / M | 128-bit random IDs, no list endpoints, TTL | Bearer-style ID leakage by sharing a link |
| T-09 | **Malicious files** (polyglots, decompression bombs) | M / M | Size and magic-byte checks, files never executed or rendered server-side, tesseract and (optional) `pdf-lib` run in a bounded Lambda, timeouts | Parser bugs in dependencies; keep versions pinned and audited |
| T-10 | **Supply chain** (npm packages, install scripts) | M / H | Lockfile, pinned versions, `npm ci`, `npm audit` review, minimal dependency set, CI without AWS credentials | Some risk accepted |
| T-11 | **Secret leakage** | L / H | No secrets in code or env; SSM SecureString for the IP-hash secret; `.env` ignored; AWS SSO for humans | Local developer mistakes |
| T-12 | **Impersonation of authority** (users think this is a government service) | M / H | Persistent "Not an official government service" banner, distinct branding, links to official pages, no official logos or emblems | Judgment-based |
| T-13 | **Hotlinking or abusing official sites** | L / L | We link to the official pages and only serve saved copies from our own bucket if a human saved them; no scraping | Check portal terms (A-7) |
| T-14 | **CORS / data bucket abuse** | L / M | Upload POST policy limits type, size and key prefix; CORS limited to our origin; no public read | Low |
| T-15 | **Availability** (single region, single account) | M / L | Static site on CloudFront, simple redeploy; RTO ≈ 30 min | Acceptable for a prototype |

## 5. Prototype cost estimate (realistic hackathon usage)

**This is an estimate with stated assumptions, not a bill.** Unit prices are *assumed upper bounds or reference prices to verify*; where a number is unverified it says so.

### 5.1 Assumptions

* Period: 19 to 31 Dec 2026 (build, judging and a short tail), one `prod` and one `dev` stage.
* Traffic: 300 verifications (equal to the daily cap), 20 uploads per developer test day, 3 judges × 20 requests, 5,000 page views of the static site.
* Requests per verification: 1 upload ticket + 1 create + ~10 polls + 1 result ≈ 13 API calls.
* OCR: default `tesseract` in `ProcessFn`, 2048 MB. Average **15 s** per image (an assumption, **not measured**; M3 measures it). Worst case: the 90 s limit.
* Optional rows assume the paid providers are enabled for those 300 runs.

### 5.2 Estimate

| Item | Usage | Assumed unit price | Estimate | Class |
|---|---|---|---|---|
| Lambda `process` (tesseract), typical | 300 × 15 s × 2 GB = 9,000 GB-s | ≤ $0.00002 per GB-s (reference arm64 price is lower; verify for `ap-south-1`) | ≈ **$0.18** | ALLOWANCE (may be $0) / CHARGEABLE |
| Lambda `process`, worst case | 300 × 90 s × 2 GB = 54,000 GB-s | same | ≤ **$1.08** | same |
| Lambda `public-api`, `admin-api` | ~10,000 invocations × 100 ms × 0.5 GB | same | < **$0.05** | ALLOWANCE |
| API Gateway HTTP API | ~10,000 requests | ≤ $1.50 per million (verify) | < **$0.02** | ALLOWANCE / CHARGEABLE |
| DynamoDB on-demand | ~5,000 writes, ~20,000 reads; < 100 MB; PITR on `orders` | on-demand request prices (verify) | < **$0.10** | ALLOWANCE / CHARGEABLE |
| S3 | < 1 GB, < 50,000 requests | standard (verify) | < **$0.10** | ALLOWANCE / CHARGEABLE |
| CloudFront | < 5 GB, < 100,000 requests | verify allowance | **$0 to $0.50** | ALLOWANCE |
| CloudWatch logs, metrics, dashboard, alarms | < 100 MB logs; 7 alarms | verify | **$0 to $1.00** | ALLOWANCE / CHARGEABLE |
| Budgets, SNS email, SSM standard, IAM | — | — | **$0** | Free (verify Budgets count) |
| **Default configuration total** | | | **≈ $0.3 to $3** (worst case all paid-tier at assumed upper bounds ≈ $3) | |
| *Optional:* Textract Detect Document Text | 300 pages × $1.50 / 1,000 (2020 post; re-verify) | | ≈ **$0.45**, or $0 within an eligible free allowance | CHARGEABLE / ALLOWANCE; **off** |
| *Optional:* Bedrock extraction | ≤ 300 calls; `maxTokens 1500`; input ≤ ~12,000 characters | **price unverified** | cannot be computed here; bounded by the daily cap and `maxTokens` | CHARGEABLE / CREDIT; **off** |

Reading the table: with the defaults, every line is either free software, an allowance that is likely to cover this usage, or a small metered amount. The **largest uncertainty** is Lambda time for Tesseract (unmeasured). If M3 shows > 30 s average, reduce image size in the browser, lower `OCR` resolution, or cap concurrency further before the demo.

### 5.3 Cost-related residual risks

| Risk | Mitigation |
|---|---|
| Tesseract slower or more memory-hungry than assumed | Measure in M3; reduce image size client-side; fallback is local OCR plus `fixture` samples |
| Account has no free allowance | Estimate above already uses reference prices; budget alerts at USD 10/25 |
| Someone enables Textract/Bedrock "to see" | §3.4 procedure; flags default false; CS-01, CS-04 tests |
| Forgotten `dev` stack | Both stacks tagged; `sam delete --stack-name ksh-dev` at the end; budget on each |

## 6. Security controls (summary by layer)

| Layer | Controls |
|---|---|
| Network and edge | HTTPS only, TLS ≥ 1.2, HSTS; CloudFront OAC to S3; CSP and security headers; `/v1/admin/*` blocked at the edge |
| Identity | Anonymous public API; SigV4 admin; MFA on root and operators; no long-lived keys in the repo; AWS SSO |
| Authorisation | Least-privilege per-Lambda roles (INFRASTRUCTURE §5); DynamoDB leading-key conditions; bucket policies deny non-TLS |
| Data | SSE-S3 at rest; DynamoDB encryption at rest (default); PITR only for `orders`; retention: uploads 1 day, OCR cache 7 days, verifications 7 days; IP stored only as a salted hash |
| Application | zod validation at every boundary; idempotency; no `eval`; no server-side fetching of user-supplied URLs; output encoding; forbidden-claims lint; verdict decided only by the deterministic engine |
| Supply chain | Lockfile, pinned versions (`TECHNOLOGY_DECISIONS.md` §5), `npm ci`, audit; CI has no cloud credentials |
| Operations | Alarms, budgets, kill switch, audit log for admin writes, rollback by redeploy |
| Privacy | No accounts; no children's names or phone numbers requested; UI warns users; delete-my-upload endpoint; no analytics or third-party scripts |

## 7. Product-integrity rules enforced as security controls

* No authenticity claim: never "genuine", "fake" or "forged". Absence from the index is `UNVERIFIED`, which says nothing about the document.
* No claim that a school is open because nothing was found.
* No real-time government verification claim; results compare against **saved copies** and show index age.
* AI never decides authenticity, closure status, overrides or supersession.
* Fixture A and B copy says "timing" orders, never closure.

## 8. Abuse and incident runbook (one page)

| Signal | Action |
|---|---|
| `DailyCapHit` alarm | Check logs for one IP hash; raise the cap only if legitimate; otherwise leave capped |
| Budget 80% alert | Cost Explorer by service; set `pause=true` if unexplained |
| Wrong verdict reported | `pause=true`; reproduce; add a golden case; fix; redeploy; unpause |
| Wrong official order data | Correct the corpus JSON; `corpus:publish`; the old revision stays in `REV#` |
| Suspected credential leak | Rotate: revoke the SSO session/role, rotate the SSM secret, review CloudTrail |
| Personal data found in storage | Delete the upload and result (admin), confirm lifecycle expiry |

## 9. Approval register (paid or elevated items that need an explicit yes)

| Item | Status |
|---|---|
| Textract | **Not approved**; disabled |
| Bedrock | **Not approved**; disabled |
| Custom domain, Route 53, ACM, WAF, GuardDuty, KMS CMK, X-Ray, any third-party API | Not planned; each needs an explicit yes with cost and reason |
| Upgrading the AWS account plan | Not required for the core journey |

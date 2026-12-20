# IMPLEMENTATION_STATUS.md

What has actually been run, with its output. A check is marked done only when a command in this file shows it passing. Specs describing a check do not count.

Evidence tiers (start prompt rule 5): **(1)** external documentation · **(2)** local tool verification · **(3)** actual AWS deployment. **Nothing has been deployed: no Lambda function, API, CloudFront distribution or CloudFormation stack exists in AWS.** Under the owner's final instruction of 20 Dec 2026, a small set of AWS **data** resources (one S3 bucket, three DynamoDB tables, two SSM parameters, one IAM role) was created for Mode B and is used by the locally running app. Results against those real services are recorded separately from local and mocked results (see *Mode B* below). Earlier AWS calls: four read-only checks on 19 Dec 2026 (*Preparation*) and two failed CloudFormation attempts on 20 Dec 2026 that left nothing behind (*Mode B*).

---

## Submission scope decision (owner, 20 Dec 2026): local-first; M2-live DEFERRED / OUT OF SCOPE FOR THIS SUBMISSION

> **Later the same day the owner partly superseded this decision:** Mode B (next section) created the listed AWS data resources and uses them from the locally running app. The deployment parts below still stand: nothing is deployed.

- **AWS deployment is stopped for this submission.** M2-live and every check that needs a deployed stack (AWS-01..AWS-12, PRE-08, PRE-09, P-10 on `dev`, the dev/prod smoke, budget and alarm checks, the CloudFront recording) are **DEFERRED / OUT OF SCOPE FOR THIS SUBMISSION**. None of them is passed, and none is claimed.
- **No further AWS actions:** no Support cases or emails, no Service Quotas requests, no change sets or deployments, no AWS resources created, changed or deleted, no live scripts (deployment, corpus publishing, budget), no account upgrade or paid support plan.
- **M2 work is kept intact but unused:** the AWS adapters, `template.yaml`, IAM, scripts, `docs/M2_RUNBOOK.md` and the `AWS_SAM_LOCAL` guard stay as built and tested. The default adapter stays `memory`; the local execution path (dev server, web app, Tesseract.js, local corpus) has no AWS dependency.
- **Remaining work is local:** M6 (evidence UI, i18n, accessibility), the local parts of M7 (hardening, full local e2e, security tests) and M8 (submission documents), then a final local acceptance pass. The demo is recorded from the local app, not from a deployed URL.

---

## M8: submission readiness and final acceptance (branch `m2-infra`; 20 Dec 2026)

Commits after Mode B: `5e7bfb8` (FX-H02 `inForceToday` and FX-T03; this closes the M1 deferrals), `3fd5148` (README, status), `53784dd` (first-start image fetch). Submission documents are in `docs/submission/`, which is git-ignored at the owner's request and kept locally: LOCAL_SETUP, DEMO_SCRIPT (11 points), FIXTURES and WRITEUP (objective, architecture, technologies, methodology, Mode B, security and privacy, results, limitations, deployment status, AI disclosure).

**Final acceptance run (20 Dec 2026):**

| Check | Result | Evidence |
|---|---|---|
| `npm run -s typecheck`, `npm run -s lint` | 0 errors, 0 problems | local |
| `npx vitest run` | 74 files, 1154 passed, 20 todo | local, AWS clients mocked |
| `npm run -s corpus:validate` | 2 orders, 2 provenance supplements, 0 errors, 0 warnings | local |
| `npm run -s build:web && npm run -s check:web-bundle` | initial JS 147.61 kB gzip (budget 150 kB) | local |
| `npm run test:e2e` (Mode A, Chrome) | 30 passed | local |
| `sam validate --lint`; `cfn-lint --regions ap-south-1` | valid; 0 findings | local |
| `npm run aws:start` → `aws:status` | Mode B up; health `adapters: sam-aws-data`; ready (orders, verifications, dataBucket, index) | local functions, real data services |
| `npm run aws:check` | 12 passed, 0 failed | **real S3, DynamoDB, SSM** |
| `npm run test:e2e:modeb` | 18 passed; teardown 11 found, 11 deleted | **real S3, DynamoDB, SSM** |
| `npm run aws:reset` (after the run) | 15 records, 6 counters, 1 object deleted; flags restored; 0 writes planned | **real S3, DynamoDB, SSM** |
| Clean clone: `npm ci && npm test && npm run test:e2e` with no AWS credentials or config | 1151 passed, 3 skipped (the real-circular smoke, whose PDFs are git-ignored), 20 todo; e2e 30 passed | local |

**Milestone statuses:**

| Milestone | Status |
|---|---|
| M0 facts and feasibility | done |
| M1 engine, fixtures, golden tests | done (tag `m1-pass`). FX-T03 and FX-H02 closed in `5e7bfb8`. Provenance quotations still not re-checked against the original PDFs |
| M2 infrastructure | M2-local done. Mode B data resources created and verified. **M2-live (deployment) DEFERRED / OUT OF SCOPE** |
| M3 OCR and extraction | done locally. Thresholds provisional (two real samples) |
| M4 pipeline API | done locally and under SAM local with real data services. Admin endpoints 16–20 deferred. Deployed checks AWS-04..11 and PRE-09 deferred |
| M5 frontend core | done |
| M6 evidence UI, i18n, accessibility | done. The Hindi copy awaits native review |
| M7 hardening | local parts done. `prod` deploy, smoke, alarm and budget checks DEFERRED |
| M8 submission assets | done (documents local and git-ignored; the owner records the video) |

Nothing is deployed. Live-deployment criteria (AWS-01..AWS-12, PRE-08/PRE-09, P-10 on `dev`, `dev`/`prod` smoke, CloudFront, alarms, budget) remain deferred and are not claimed.

---

## Mode B: local functions with the real S3, DynamoDB and SSM (branch `m2-infra`; owner's final instruction, 20 Dec 2026)

Commits `0233619` (Mode B adapters and guards), `8fb64f6` (Windows scripts, integration check), `6464f37` (browser journeys on Mode B), `b44c70c` (privacy copy), `53efd52` (demo reset). The owner's earlier scope decision below (no AWS resources) is superseded by this instruction for the data services only. Deployment stays out of scope.

**What Mode B is.** `ADAPTERS=sam-aws-data`. The public API and process Lambda handlers run under AWS SAM CLI in Docker on this computer (`sam local start-api` on 127.0.0.1:3000, `sam local start-lambda` on 127.0.0.1:3001). They use the real S3, DynamoDB and SSM in ap-south-1 with the temporary credentials of the role `ksh-localdev-app`. OCR is Tesseract.js (eng+hin) inside the local container. Design and audit: [docs/M2_HYBRID_PLAN.md](docs/M2_HYBRID_PLAN.md).

**Security requirements 1–15** (`services/api/src/config.ts`, `sam-aws-data.ts`, `adapters/aws/clients.ts`, `wiring.ts`; tests in `tests/modeb/`):
- Mode B is refused in a deployed Lambda (`AWS_EXECUTION_ENV` without `AWS_SAM_LOCAL`), and on the host without `KSH_ALLOW_AWS_DATA=1`. It is never combined with `KSH_ALLOW_LIVE_AWS=1`.
- It requires the expected 12-digit account, Region `ap-south-1`, the role name, `AWS_EC2_METADATA_DISABLED=true` and a local Lambda endpoint (127.0.0.1, localhost or host.docker.internal only).
- Before any client exists, STS must confirm the account and the role ARN, and the local Lambda endpoint must answer. A mismatch stops the start.
- Credentials come from the environment only and must carry a session token. There is no profile, SSO, process or metadata provider.
- Each client is pinned by middleware to its own service host in the Region. The Lambda client is pinned to the local endpoint and has no path to the AWS Lambda endpoint.
- Error messages never include credential values. The scripts print the account masked (`0339****6293`) and never print the secret.
- The `AWS_SAM_LOCAL` guard for Mode C is unchanged. Mode A and Mode C behave as before.

**AWS resources created (ap-south-1, owner-authorised list only):**

| Resource | Name | Settings |
|---|---|---|
| S3 bucket | `ksh-localdev-data-<account>-ap-south-1` | private (all four public-access blocks, bucket-owner-enforced), SSE-S3, TLS-only policy, lifecycle (`uploads/` 1 day, `ocr/` 7 days, incomplete multipart 1 day), CORS POST from 127.0.0.1:5173, localhost:5173, 127.0.0.1:4173 |
| DynamoDB | `ksh-localdev-orders` (gsi1), `ksh-localdev-verifications`, `ksh-localdev-ops` | on-demand; TTL `expiresAt` on verifications and ops; no PITR, no streams, no global tables |
| SSM | `/ksh/localdev/flags` (String, Standard), `/ksh/localdev/ip-hash-secret` (SecureString, AWS-managed `aws/ssm` key) | no paid KMS key, no advanced tier |
| IAM role | `ksh-localdev-app`, inline policy `ksh-localdev-app-data` | trust: only the developer's own role; 1-hour sessions. Allow: only the data actions of the application template on these names, with the same key-prefix conditions. Explicit deny: `lambda:*`, `iam:*`, `cloudformation:*` (`infra/local-data/app-role-policy.json`) |
| Profile | `ksh-localdev` in the developer's own `~/.aws/config` | `role_arn` + `source_profile`; no stored keys |

Created by `npm run aws:setup` with direct API calls. Two `create-stack` attempts (CloudFormation) failed first: with the `aws login` session, CloudFormation's own calls were refused ("The security token included in the request is invalid"). The stack rolled back and was deleted, and nothing was left behind (checked). The saved orders were published with `corpus:publish --include-demo`: 2 saved orders and 2 SYNTHETIC demo orders, 13 items.

**Results against the real AWS data services** (tier 3 for the data services, functions local; not a deployment test):

| Check | Command | Result |
|---|---|---|
| Integration pass: SSM flags read; SecureString decrypted (value not shown); another parameter denied; DynamoDB ticket put, get, single use and delete; gsi1 district query (4 orders) and get by id; S3 put, get, delete; unsigned GET 403; presigned POST with a wrong content type 403; local Lambda Event invoke 202; workflow Sample 2 → CONFLICT read back with OCR output, evidence and order; Sample 7 → REVIEW_REQUIRED, typed date → assisted MATCH with the original kept; unsupported bytes → 415; cleanup | `npm run aws:check` | **12 passed, 0 failed** (20 Dec 2026) |
| Parent journeys J-1..J-10, about/privacy, EN ⇄ HI in Chrome against Mode B; teardown deletes the checks created | `npm run test:e2e:modeb` | **18 passed** (3.3 min); teardown: 11 checks found, 11 deleted |
| Demo reset | `npm run aws:reset` | 36 records, 4 counters, 4 upload objects deleted; flags restored; republish planned 0 writes |

**Finding, fixed (`8fb64f6`).** The first integration pass gave REVIEW_REQUIRED for Sample 2 and NOT_READY for Sample 7. The process container ran the template's `arm64` image under QEMU emulation on the x86_64 host, and Tesseract's WASM failed to decode PNGs there ("libpng error: bad adaptive filter value"). The bytes in S3 were intact: the API checks their SHA-256. `aws:start` now passes `LambdaArchitecture=<Docker host architecture>` to `sam build` and `sam local`. The template default (`arm64`) for AWS is unchanged.

**Local and mocked results for Mode B** (tier 2): `tests/modeb/` covers the configuration matrix, host pins via a capture middleware, temporary credentials, the STS and endpoint start check, the template's declared variables, the role policy, the setup, start and reset scripts, and the e2e teardown. All clients there are mocked.

**Not done, by instruction:** no deployed Lambda, no Lambda invocation in AWS, no API Gateway, no CloudFront, no stack. M2-live, AWS-01..AWS-12, PRE-08/PRE-09, the `dev`/`prod` smoke, budget and alarm checks remain **DEFERRED / OUT OF SCOPE FOR THIS SUBMISSION**.

---

## M7: hardening, local parts (branch `m2-infra`, local only; 20 Dec 2026)

Commit `cceb11c`. No AWS call, no deployment. No change to the engine, its rules, the API contract or the database schema; no new dependency (ESLint and typescript-eslint were already dev dependencies).

**What changed:**
- **Production build under the deployed CSP.** `npm run preview -w @ksh/web` serves `apps/web/dist` with the security headers from `template.yaml`. The CSP is the deployed one except the single upload origin in `connect-src`: deployed, the S3 bucket; locally, the dev server's `/local-uploads` (`KSH_UPLOAD_ORIGIN`, default `http://127.0.0.1:8787`, local addresses only). `tests/m7/csp.test.ts` keeps the two in step.
- **Finding, fixed:** Zod 4 probes for `eval` with `Function('')` once per page load. Under the deployed CSP the probe fails (Zod then uses its plain parser) and the browser logs a `script-src` violation report on every page. `apps/web/src/zod-config.ts` (imported first by `main.tsx`) sets `z.config({ jitless: true })`, which selects the same plain parser up front. Parsing behaviour is unchanged and nothing tries `eval`. The CSP was not loosened.
- **ESLint configured** (`eslint.config.js`, typescript-eslint recommended, no type information) and run as `npm run -s lint` in the existing CI workflow. Fixes: three unused names, a comma expression in `scripts/check-web-bundle.mjs`, an unused disable comment. Kept styles (short-circuit statements, `interface X extends Y {}`) are allowed in the config, so M1 engine code is unchanged. Tests may use `any`.

**TESTING_STRATEGY 10 (SEC-01..SEC-10), local:**

| Check | Result | Where |
|---|---|---|
| SEC-01 instructions in OCR text | pass (M1) | `tests/golden/extractor.test.ts` |
| SEC-02 `<script>`/HTML in OCR text renders as text; CSP intact | pass | `apps/web/src/security.test.tsx`; `e2e/csp.spec.ts`: whole parent workflow on the production build, 0 CSP violations |
| SEC-03 PNG name, other bytes | pass (M4) | `tests/m4/limits-security.test.ts` |
| SEC-04 upload over 8 MiB | API: pass (M4). S3 policy: template asserted; live check **deferred** | `tests/m4/limits-security.test.ts`, `tests/m2/template.test.ts` |
| SEC-05 `/v1/admin/*` through CloudFront | function code: pass (unit-tested). Through a deployed distribution: **deferred** | `tests/m2/template.test.ts` |
| SEC-06 admin route without SigV4 | no admin route exists in the API (endpoints 16–20 deferred, asserted). Live check **deferred** | `tests/m2/template.test.ts` |
| SEC-07 guessing a verification id | pass (M4) | `tests/m4/limits-security.test.ts` |
| SEC-08 no stack traces or internal names | pass (M4) | `tests/m4/limits-security.test.ts` |
| SEC-09 markup or a spreadsheet formula in corpus fields renders as text | pass (order page and list) | `apps/web/src/security.test.tsx` |
| SEC-10 dependency audit | `npm audit --omit=dev`: 0 vulnerabilities; `npm audit` (all): 0 | run 20 Dec 2026 |
| No raw-HTML sink in the web source | pass (source scan) | `apps/web/src/security.test.tsx` |

**M7 acceptance (TESTING_STRATEGY M7 row), local:**

| Check | Result |
|---|---|
| Full e2e J-1..J-10 plus cross-cutting runs (errors, a11y, EN ⇄ HI, CSP) | 30/30 in Chrome (1.8 min) |
| SEC-01..SEC-10 | local parts pass; the deployed parts of SEC-04/05/06 are deferred (table above) |
| Totals | typecheck 0 errors; lint 0 problems; vitest 69 files, 1105 passed, 20 todo; initial JS 147.61 kB gzip (budget 150); corpus 2 orders, 0 errors |
| `dev` integration smoke, budget and alarm verification, `prod` deploy and smoke | **DEFERRED / OUT OF SCOPE FOR THIS SUBMISSION** (submission scope decision). Not passed, not claimed |

## M6: evidence UI, i18n, accessibility (branch `m2-infra`, local only; 20 Dec 2026)

Built on `m2-infra` after the submission scope decision. No AWS call, no deployment, no change to the engine, its rules, the API contract or the database schema. One dev dependency was added: `@axe-core/playwright` 4.14.1, which FRONTEND §9 names; it uses the installed Chrome.

| Slice | Commit | What |
|---|---|---|
| 1 | `0036f9b` | Two **SYNTHETIC** demo orders (`corpus/demo`, `syn-` ids, never eligible on prod), loaded by the local dev server unless `--no-demo-orders` is given. Four new labelled samples: SUPERSEDED (synthetic), NOT_APPLICABLE (Fixture B, Class 10), REVIEW_REQUIRED with a missing date (assisted entry gives an assisted MATCH), and REVIEW_REQUIRED from a blurred photo. Real-OCR verdicts pinned in `tests/m5/samples-ocr.test.ts` |
| 2 | `6bace3b` | Evidence panel: "Where this comes from" on diff cells, "Sources we compared with", and the collapsed "How we decided" rule trace. `/orders/:orderId` shows relations both ways, a provenance card and per-field provenance; card titles link to it |
| 3 | `fc43cff` | Assisted correction UI (BACKEND 6.11). It sends `{field, value}` only, says no one reviews the entry, and shows the assisted result as a second labelled banner; the OCR-only result is unchanged |
| 4 | `a7d0ee0` | `/about` (method, six results, limits, `#ai` disclosure) and `/privacy` (retention, the local version described separately, deletion, logs, disclaimer) |
| 5 | `7958a53` | Hindi copy for every string (**draft, native review pending**: `apps/web/src/locales/hi/REVIEW.md`) as a lazy chunk; header toggle, remembered choice, `<html lang>`. Hindi forbidden list `tests/lint/forbidden.hi.json` (pending review). Dev server `--rate-per-hour` (local only, default 10) |
| 6 | `b0566cb` | axe gate on every route (EN/HI, 360 and 1280 px) and every verdict at 360 px, with no horizontal scrolling. Fixed the logo link name (WCAG 2.5.3) and a `<dl>` structure |

**M6 acceptance (TESTING_STRATEGY M6 row), local:**

| Check | Result |
|---|---|
| e2e J-6, J-8 (including assisted correction), J-9, J-10 | pass (`e2e/journeys.spec.ts`) |
| Assisted-review UI component tests against `POST …/corrections`, `GET …/review` | pass (`AssistedReview.test.tsx`, real engine on the local backend) |
| EN ⇄ HI run | pass (e2e "EN ⇄ HI") |
| axe gate | pass: 0 serious/critical (`e2e/a11y.spec.ts`) |
| Forbidden-claims lint, English and Hindi | pass (`tests/web/copy-hi.test.ts`, `tests/web/copy-and-verdicts.test.ts`, `tests/lint`) |
| Totals after slice 6 | typecheck 0 errors; vitest 67 files, 1096 passed, 20 todo; e2e 29/29 in Chrome; initial JS 147.40 kB gzip (budget 150); corpus 2 orders, 0 errors |

**Not done (needs a person):** native review of the Hindi copy and of the Hindi forbidden list; the manual screen-reader pass (TalkBack or NVDA). **Not built:** order revision history and a relation timeline graphic (cut order, ROADMAP 5.2); "Recent checks" in `localStorage` (FRONTEND 6, a convenience); `/about/aws` (needs a deployed stack).

## M2: infrastructure, M2-local only (branch `m2-infra`, from `m5-frontend` `c3744bb`; M2-local accepted by the owner, 20 Dec 2026; M2-live DEFERRED, NOT PASSED)

**Owner direction (20 Dec 2026):** the target is **AWS local development only**. M2-local is built and validated with SAM CLI, Docker and local event fixtures, with no AWS credentials. **M2-live and every deployment-dependent check (AWS-01..AWS-12, PRE-08, P-10 on dev) are DEFERRED, not passed.** Deployment scripts may be written and tested with mocks but are never run. Deployment needs separate, explicit owner approval.

### M2-live preflight (20 Dec 2026): stopped before any change set

The owner authorised M2-live in principle, with a review checkpoint before any provisioning. Phase A ran **read-only** AWS calls with the single configured profile, `default`: an `aws login` session in `ap-south-1`, account 0339****6293, role `AccountFullAccessRole`. Nothing was created or changed: no artifacts were uploaded, no change set was made, and no quota request was filed. **M2-live remains DEFERRED, NOT PASSED**; it is not yet IN PROGRESS.

**What was found:**
- **Plan:** `FREE`, ACTIVE; remaining credits 100.00 USD, expiring 2027-06-19.
- **The account is empty:** no Lambda functions, stacks, buckets, tables, HTTP APIs, CloudFront distributions, alarms, dashboards, SNS topics, `/ksh` parameters or budgets, and no free-tier usage. Nothing else draws on the credits.
- **Services:** every service in the template is on the FREE-plan list (AWS docs, "supported services, sign up new"). Lambda@Edge is not supported and is not used.
- **BLOCKER: Lambda concurrency quota.**
  - `ConcurrentExecutions` is 10 (unreserved 10); the AWS default is 1000, and the quota is adjustable (Service Quotas `L-B99A9384`).
  - Required: 100 + 7 reserved (R = 0) = **107**. The template's reservations cannot be created.
  - Needs an owner decision.
- **Fixed locally: CloudFormation dependency cycle.**
  - The cycle was `Distribution -> HttpApi -> PublicApiFunction -> DataBucket (CORS origin) -> Distribution`. It was found by transforming the template offline with `samtranslator` (placeholder code URIs, no AWS call). `cfn-lint` did not report it; CloudFormation would have rejected the change set.
  - **Fix:** the functions' `BUCKET_DATA` and their data-bucket IAM resources use the bucket's deterministic name and ARN (`ksh-<s>-data-<acct>-<region>`) instead of `!Ref`/`!GetAtt DataBucket`. Same values, same grants, CORS still only from the distribution.
  - New tests in `tests/m2/template.test.ts`: the resource graph, including SAM's Globals and API-to-function edges, is acyclic; the mutation back to `!Ref` fails that test. The template also never sets `AWS_SAM_LOCAL` or `KSH_ALLOW_LIVE_AWS`.
- **Guard:** deployed functions have `AWS_EXECUTION_ENV` and `ADAPTERS=aws`, and no `AWS_SAM_LOCAL`, so the guard allows them. Inside SAM's emulator the guard still refuses. The guard is unchanged.
- **arm64 package:** the functions are architecture-neutral JS bundles, and the layer is JS + WASM. The inert win32 `canvas` binary is unchanged. Tesseract on real arm64 stays BLOCKED until a deployed request runs it.
- **Validation after the fix:** typecheck 0 errors; vitest 60 files, 1043 passed, 20 todo; `sam validate --lint` valid; `cfn-lint --regions ap-south-1` exit 0.

**Quota request (owner-approved for the minimum of 107; 20 Dec 2026): REJECTED by AWS, nothing created.**
- Reconfirmed with read-only calls first: quota 10, unreserved 10, no functions in `ap-south-1` (R = 0), no earlier requests. The minimum is 107 + 0 = 107.
- `service-quotas request-service-quota-increase` (Lambda `L-B99A9384`, desired value 107) returned `IllegalArgumentException: You must provide a quota value greater than the default quota value of 1000.0`.
- No request ID was issued, and the request history for the quota is empty afterwards.
- The account's applied value (10) is below the AWS default (1000), and Service Quotas accepts only requests above the default.
- Per the owner's instruction, no alternative was chosen. Deployment is still blocked, and M2-live remains DEFERRED, NOT PASSED.

### M2-local acceptance (20 Dec 2026)

**Owner decision (20 Dec 2026):** M2-local is accepted. **M2-live and every deployment-dependent test remain DEFERRED, NOT PASSED:** AWS-01 to AWS-12 against a deployment, AWS-12 live, PRE-08, P-10 on `dev`, Tesseract on real arm64, and the per-route throttling check. None of them is counted as passed.

**No AWS account was used.** No AWS credentials were present in any test, build or invoke. No cloud resource was created, changed or deleted, and no deployment, budget, IAM audit, live corpus publish or live smoke ran.
- **One exception, recorded in full under slice 2 ("Safety incident and fix"):**
  - Three early `sam local invoke` runs (Public, Admin, Process) each sent one SSM request to the public AWS endpoint, because `sam local invoke` ignores `--container-env-vars`.
  - The requests were signed with SAM's built-in placeholder credentials, not the owner's, and AWS rejected them as an invalid security token. Nothing was created or charged.
  - Fixed by the `AWS_SAM_LOCAL` guard: configuration and client construction refuse AWS adapters inside SAM's emulator, so local invokes stop before any client exists. Verified afterwards with `--skip-pull-image`.
- The only AWS-hosted endpoint contacted on purpose was the public image registry, for the one-time Lambda image pull in the slice 2 preflight. It needs no account.

**Exit criteria:**

| Criterion | Result | Evidence |
| --- | --- | --- |
| Node 26 preflight: validate, build, invoke, image, actual Node version, Docker without credentials | PASS | slice 2: `v26.15.1`, `AWS_Lambda_nodejs26.x`, SAM placeholder credentials only |
| Node 26 arm64 runtime starts (emulated) | PASS | slice 2 fixture on `26-arm64` |
| Tesseract eng+hin OCR on arm64 | **BLOCKED (emulation)** | the WASM aborts under QEMU on this x86_64 host. Verified on x86_64 instead (9 lines, confidence 92, Hindi correct). Real arm64 is checked only after a deployment |
| Tesseract eng+hin packaged and loadable from the layer | PASS | `check-lambda-build.mjs` (29 checks); layer pins equal the root lock |
| `sam validate --lint` | PASS | 1.175.0 |
| `cfn-lint --regions ap-south-1` | PASS | 1.64.0, exit 0 |
| `sam build` | PASS | Build Succeeded; sizes in `docs/evidence/toolchain.txt` |
| No Region literal in template or code | PASS | `template.test.ts`, `boundaries.test.ts` |
| CS-04 (paid providers off; least privilege per function) | PASS | `iam.test.ts` (16) |
| CS-05 (concurrency, throttling, lifecycle, retention, alarms, budget not a resource) | PASS | `template.test.ts` |
| S3 CORS and presigned POST, mocks only | PASS | `template.test.ts` (POST from the distribution only); `upload-contract.test.ts`; `aws-adapters.test.ts` |
| `scripts/audit-iam.sh` written, guarded, not executed | PASS | `owner-scripts.test.ts` |
| `corpus:publish` dry-run by default, `--apply` to write | PASS | `corpus-publish.test.ts` |
| Idempotent: a second publish plans zero writes (mocked client) | PASS | `corpus-publish.test.ts` |
| P-09 (Ajv `OrderPublic`) | PASS | stored and served forms |
| P-10 marshalling round trip (local) | PASS | the wire-level DynamoDB fake with production options |
| P-10 on `dev` (live read-back) | DEFERRED | M2-live |
| `create-budget.sh`, `deploy-web.sh` written, guarded, not executed | PASS | `owner-scripts.test.ts` |
| Smoke: deployment checks reported SKIPPED; a skip never counts as passed | PASS | `smoke.test.ts`; `npm run smoke`: 12 SKIPPED, exit 2 |
| `events/*.json`, `env.local.example.json` (local names only), local SAM instructions | PASS | `local-sam.test.ts`; INFRA 9.1; `docs/M2_RUNBOOK.md` |
| Local Lambda invocation (Docker + SAM, no credentials, no AWS request) | PASS | `scripts/m2/local-invoke.sh`: all three functions start and stop at the SAM-local refusal |
| AWS-12, local (documented inventory = template logical IDs) | PASS | `inventory.test.ts` |
| AWS-01 to AWS-12 against a deployment, PRE-08, AWS-12 live | DEFERRED | M2-live, owner-run after approval |
| M1, M3, M4 and M5 contracts preserved; M5 healthy | PASS | full vitest; e2e 16 of 16 in Chrome; bundle 146.67 kB gzip (budget 150) |

**Deferred and open items:**
- M2-live as a whole.
- OCR on real arm64.
- Lambda keeps 100 concurrency units unreserved, so the Region quota must be at least 100 + all reserved concurrency in the Region. For this stack alone (5 + 2 reserved) that is **107**, or 107 + R if other functions already reserve R units. Otherwise the first deploy fails (runbook 4.3). This is an owner decision if the quota is lower. *(Corrected 20 Dec 2026: an earlier version of this note said 10 unreserved and a minimum of 17, which was wrong.)*
- Per-route throttling (`RouteSettings`): a deferred first-deployment verification item (runbook 5). The template is unchanged.
- `--refresh-index` (owner-confirmed, 20 Dec 2026) stays an explicit opt-in. `indexedAt` records a successful review or revalidation of the official corpus, not a routine publisher run. A publish with unchanged inputs plans zero writes.
- Admin endpoints #16-#20 remain deferred, with no routes.
- ESLint remains deferred to M3.

### Slice 6: full local validation and documentation (20 Dec 2026)

**Validation (portable Node v26.15.1, no AWS credentials):**
- typecheck: 0 errors;
- `npx vitest run`: 60 files, 1040 passed, 20 todo, 0 failed;
- `npm run e2e`: 16 passed in Google Chrome (43.7 s);
- `npm run build:web`: built; `npm run check:web-bundle`: initial JS 146.67 kB gzip (budget 150 kB);
- `npm run corpus:validate`: 2 orders, 0 errors, 0 warnings; `npm run corpus:publish -- --stage dev --offline`: 7 DynamoDB items, 0 S3 objects planned, nothing written;
- `sam validate --lint`: valid; `cfn-lint --regions ap-south-1`: exit 0;
- `sam build`: succeeded; `check-lambda-build.mjs`: all checks passed;
- `scripts/m2/local-invoke.sh`: as in slice 5;
- `npm run smoke`: 12 SKIPPED, exit 2.

**Documentation:**
- `docs/evidence/toolchain.txt`: M2 versions and results.
- `docs/M2_RUNBOOK.md` (new): local setup and commands, resource inventory, pre-deployment checks, deployment order, estimated costs (labelled as estimates), what keeps running, and future clean-up.
- `INFRASTRUCTURE_DEPLOYMENT.md`, brought in line with the implementation:
  - Region mechanism;
  - parameters, with no Node 24 fallback;
  - IAM table;
  - no runtime `config.json`;
  - the deployment steps (1-5 local, 6-10 owner-run).

### Slice 1: Lambda entry points and AWS adapters (20 Dec 2026, owner-approved)

These are carried-over prerequisites (T-10, BACKEND 1-3) that `sam build` and `sam local` need. They add no product scope.

- **Dependencies (owner-approved):**
  - Exact 3.1194.0, each checked on the npm registry first: `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, `@aws-sdk/client-lambda`, `@aws-sdk/client-ssm`, plus `@aws-sdk/s3-request-presigner` (approved during the slice, for the saved-copy linker).
  - All share the installed `@aws-sdk/core` 3.982.2.
  - The lockfile only gained entries.
  - `yaml` 2.9.1 and `ajv` 8.20.0 were already exact direct dev dependencies of the root; unchanged.
- **Adapters (`services/api/src/adapters/aws/`):**
  - `S3BlobStore` (SSE-S3 writes; a missing key reads as null; other failures are `StorageError`; paged prefix delete that refuses an empty prefix).
  - `S3UploadSigner`: presigned POST with exactly the API 3.2 policy (bucket, key, `Content-Type`, `content-length-range [1, size]`, AES256, 10 min).
  - `S3SourceLinker`: presigned GET, 5 min.
  - `DynamoUploadRepository`: `UPL#`/`U` in the verifications table; single-use `markUsed`.
  - `LambdaQueue`: async invoke `{verificationId}`; handlers flush it before returning; a failed invoke is logged and the item stays QUEUED.
  - `SsmFlags`: `/ksh/<stage>/flags`, 60 s cache; keeps the last value on a failed refresh and fails closed with no value.
  - `readSecureParameter` for the IP-hash key.
  - Clients are built only by the guarded factories in `clients.ts`.
- **Wiring (`wiring.ts`, `createAwsRuntime`):** the same `createApp` and `processVerification` as local.
  - It runs the live-AWS guard first and requires every resource name.
  - It wires only Tesseract.js: any other `OCR_PROVIDER` is refused, with no silent switch.
  - There is no fallback to memory adapters.
- **Entry points (`handlers/`):**
  - `public.ts`: HTTP API v2; never serves `/v1/admin/*`.
  - `admin.ts`: serves only `/v1/admin/*`; admin #16-#20 are not built, so every request answers 404.
  - `process.ts`: the worker's own `context.awsRequestId` becomes `processing.lambdaRequestId`.
  - Shared code is in `lambda.ts`: event translation, the `x-ksh-request-id`, `x-ksh-region` and `x-ksh-runtime` headers (BACKEND 11), a generic 500 with no internals, a cold start built once per container (a failed build is retried).
  - Nothing is built at import.
- **One app change (additive):** an optional `uploadSigner` in `AppDeps`. When `localUploadBase` is null, `POST /v1/uploads` returns presigned POST targets in the same response shape (`method: 'POST'`, `fields`), as API 3.2 always specified. The local PUT path is unchanged.
- **Safety:**
  - Default `ADAPTERS=memory` is unchanged.
  - In the test (memory) environment, the entry points answer 500 or throw `LiveAwsRefused`, with zero SDK calls.
  - The existing T1 check (no `new …Client(` outside `clients.ts`) covers the new files.
  - All SDK calls in tests are mocked; presigning uses dummy credentials and a non-existent region and sends nothing.
- **Tests:** `tests/m2/aws-adapters.test.ts` (17) and `tests/m2/lambda-handlers.test.ts` (23).
- **Validation (portable Node v26.15.1):** typecheck 0 errors; `npx vitest run` 51 files, 938 passed, 20 todo, 0 failed.
- **Not covered yet:**
  - Bundling Tesseract.js and its language data for Lambda (slice 2, esbuild metadata).
  - Data-bucket CORS for the browser's POST (slice 2, T-04).
  - `retainUploads` and `dailyCap` flags (still only `pause`).

### Slice 2: SAM template, Lambda packaging and local runtime (20 Dec 2026)

Everything below ran on this machine without AWS credentials. Nothing was deployed. No cloud resource was created, changed or deleted.

**Preflight (reported separately from template validation), SAM CLI 1.175.0, Docker Desktop 29.10.2, x86_64 host:**

| Check | Result |
| --- | --- |
| `sam validate --lint`, disposable `nodejs26.x` arm64 fixture | PASS |
| `sam build`, esbuild `Target: node26` | PASS |
| `public.ecr.aws/lambda/nodejs:26-arm64` and `26-x86_64` images available | PASS. The pull needed Docker set to IPv4 only, because IPv6 to the registry's CDN was reset. |
| `sam local invoke` of the fixture: Node, architecture, environment | PASS: `v26.15.1`, `AWS_Lambda_nodejs26.x`. `NODE_PATH` includes `/opt/nodejs/node_modules`. |
| Credentials inside the container | Only SAM's placeholder values. No user credentials (`noaws` wrapper: credential variables unset, config files pointed at nothing, `SAM_CLI_TELEMETRY=0`). |
| OCR layer, x86_64 (native) | PASS. A synthetic eng+hin image gave 9 lines, mean confidence 92, Hindi read correctly. pdf.js text extraction passed. |
| OCR layer, arm64 under QEMU emulation | **BLOCKED (emulation).** The Tesseract WASM aborts with every core variant. pdf.js passed. To be confirmed on real arm64 Lambda only after an owner-approved deployment. |

**Template (`template.yaml`) and packaging:**

- Three functions: Public, Admin and Process.
  - Runtime is a parameter that allows only `nodejs26.x`. There is no Node 24 fallback.
  - Architecture is a parameter: `arm64` by default, `x86_64` allowed. `samconfig.toml` overrides it to `x86_64` only for `local_invoke` and `local_start_api`, because of the emulation result above.
- `AdminApiFunction`:
  - no events and no routes;
  - its IAM is `ssm:GetParameter` on the IP-hash secret only;
  - CloudFront returns 403 for `/v1/admin` and `/v1/admin/*` (a CloudFront function, executed in tests).
- `ProcessFunction`:
  - memory is a parameter (default 2048, range 1024-10240);
  - 180 s timeout, reserved concurrency 5, async retries 0, maximum event age 60 s.
- The 17 HTTP API routes equal the app's routes (test). Each route has throttling.
- No Region literal anywhere: names use `${AWS::Region}` and `${AWS::URLSuffix}`.
- Textract and Bedrock permissions exist only behind `EnableTextract` and `EnableBedrock`, both off by default.
- Storage:
  - three buckets, each with public access block, SSE-S3, bucket-owner-enforced ownership and a TLS-only policy;
  - data bucket lifecycle: uploads 1 day, ocr 7 days;
  - the data bucket's CORS allows only POST, only from the distribution's origin;
  - the corpus bucket is versioned and retained.
- Three DynamoDB tables:
  - `OpsTable` TTL attribute is `expiresAt`, matching the code; `INFRASTRUCTURE_DEPLOYMENT.md` said `ttl`, to be corrected in slice 6;
  - `OrdersTable` has PITR on, is retained, and has deletion protection through a parameter.
- Logs (14 days), 7 alarms, a dashboard, and an SNS email topic.
- Packaging:
  - Functions are bundled by SAM's esbuild builder in source (`build_in_source`), so SAM never runs `npm install` for the unpublished `@ksh/*` workspaces.
  - `esbuild` 0.28.2 is pinned as a root dev dependency.
  - `MainFields: module,main` gives bundles with no run-time `require()` of Node built-ins. SAM's `--banner=js=` flag syntax is rejected by esbuild 0.28, so the Banner property is not used.
- `OcrRuntimeLayer` (`infra/layers/ocr-runtime`) carries tesseract.js 7.0.0, `@tesseract.js-data/eng` and `hin` 1.0.0, and pdfjs-dist 6.5.438. The pins equal the API workspace and the root lock (test).
  - `tesseract.ts` and `pdf-text.ts` now load these through `createRequire`, so the layer's `NODE_PATH` resolves them.
  - Local behaviour is unchanged (M3 and API tests pass).
  - SAM's `--production` install still adds a Windows `canvas` binary to the layer. It is inert on Lambda: pdf.js works without canvas (verified).
- Sizes after `sam build` (`scripts/m2/check-lambda-build.mjs`, 29 checks passed): each function about 5.8 MB, layer 138.1 MB, ProcessFunction plus layer 143.9 MB, within the 250 MB unzipped limit.

**Validation:**
- `sam validate --lint`: PASS.
- `cfn-lint 1.64.0 --regions ap-south-1`: exit 0.
- `sam build`: succeeded.
- New tests:
  - `tests/m2/template.test.ts` and `tests/m2/lambda-build.test.ts`: 30;
  - `tests/m2/upload-contract.test.ts`: 3, real signer to the web form, fields first and file last;
  - SAM-local guard: 1, in `tests/safety/no-live-aws.test.ts`.
- typecheck 0 errors.
- `npx vitest run` 54 files, 972 passed, 20 todo, 0 failed, two consecutive runs. One earlier run failed 10 files with "Vitest failed to find the runner" and passed unchanged on re-run. That run started from a lower-case `c:\` working directory, the known Vitest-on-Windows issue recorded under M4 T1; it is not a code fault.

**Safety incident and fix (reported to the owner):**
- During the first local invokes of the real functions, `--container-env-vars` (meant to point the SDK at a dead local endpoint) turned out to be ignored by `sam local invoke`.
- Public, Admin and Process each sent one SSM request to the public AWS endpoint. The requests were signed with SAM's placeholder credentials, and AWS rejected them as an invalid security token.
- No user credentials and no account were involved. Nothing was created, and nothing is chargeable.
- A Docker `--internal` network did not block egress on this Docker Desktop, and `--docker-network none` is refused by SAM.
- **Fix:** SAM sets `AWS_SAM_LOCAL=true` in its container.
  - `loadConfig` now refuses `ADAPTERS=aws` when it is set, and `assertLiveAwsAllowed` refuses to build clients when it is set.
  - Memory adapters were already refused inside Lambda.
  - So a local invoke stops at cold start, before any AWS client exists.
- Re-verified with `--skip-pull-image` (no registry contact):
  - all three functions start on Node 26 with the built bundles;
  - Process returns `ADAPTERS=aws is refused under SAM local emulation`;
  - Public and Admin return the generic 500.
- Local invokes therefore prove packaging, runtime and fail-closed start-up. Request behaviour is proven by the in-process tests with mocked clients.

### Slice 3: least-privilege IAM (CS-04) and the owner-run IAM audit (20 Dec 2026)

**IAM per function (default parameters), as asserted in `tests/m2/iam.test.ts`:**

| Function | Grants |
| --- | --- |
| PublicApiFunction | **Orders:** `GetItem` and `Query` on the table and gsi1. **Verifications:** `Get/Put/Update/DeleteItem` (keys `VER#`, `UPL#`, `IDEM#`). **Ops:** `GetItem` and `UpdateItem` (keys `RL#`, `CAP#`, `INDEX#`). **Data bucket:** `uploads/*` Put/Get/Delete, `ocr/*` Get/Delete, `ready/*` Get, and `ListBucket`. **Corpus:** `orders/*` Get, for presigned saved-copy links. **Other:** `lambda:InvokeFunction` on `ksh-<stage>-process`; `ssm:GetParameter` on `flags` and `ip-hash-secret`. |
| AdminApiFunction | `ssm:GetParameter` on `ip-hash-secret` only. No routes. |
| ProcessFunction | **Orders:** `GetItem` and `Query` on the table and gsi1. **Verifications:** `GetItem` and `UpdateItem` (keys `VER#`). **Ops:** `GetItem` (keys `INDEX#`). **Data bucket:** `uploads/*` Get, `ocr/*` Get/Put, and `ListBucket`. **Other:** `lambda:InvokeFunction` on itself (requeue); `ssm:GetParameter` on `ip-hash-secret`. |

**How the tests enforce this:**
- Grants must equal the table above exactly, so any widening fails the test and needs review.
- No Allow statement may use a wildcard action, a `*` resource (outside Textract), `iam:*`, `sts:*` or `PassRole`.
- Every DynamoDB statement has `dynamodb:LeadingKeys`.
- Process has no corpus access, no flags, no `DeleteItem`, `PutItem` or `DeleteObject`.
- Each function uses a SAM-generated role; there are no extra IAM roles, users or policies.
- The grants are tied to the code:
  - every SDK command in `adapters/aws` must map to a granted action;
  - every DynamoDB key prefix the adapters use must be allowed to some role or to the publisher policy.
- `CorpusPublisherPolicy` is attached to nothing and has no `Delete`, `*`, `iam:` or `sts:` action.

**Paid providers:**
- Defaults: no `textract:` or `bedrock:` action on any role.
- `EnableTextract=true` adds exactly `DetectDocumentText`, `StartDocumentTextDetection` and `GetDocumentTextDetection`, to Process only.
- `EnableBedrock=true` adds only `bedrock:InvokeModel` on one foundation model in the stack's own Region.
  - Tightened in this slice: it previously also allowed `bedrock:*::foundation-model/*` and an inference profile, which conflicted with the no-cross-Region rule.
  - Bedrock remains unused and is not wired into the code.

**`scripts/audit-iam.sh`:** written, **not executed**. It is for the owner to run after an owner-approved deployment.
- It refuses unless `KSH_LIVE_AWS_CONFIRM=audit-iam` is set, and refuses under `CI` or `VITEST`.
- It requires `--profile` and `--stack`, and is fixed to `ap-south-1`.
- It uses only read-only, free calls: `cloudformation describe-stack-resource`, `iam get-role`, `iam list-attached-role-policies`, `iam simulate-principal-policy` and `sts get-caller-identity`.
- It runs 22 checks.
- `tests/m2/owner-scripts.test.ts` checks the subcommand allow-list and that the guards come before the first AWS call. It also runs the script under bash with a recording `aws` stand-in: refused (exit 2) without the confirmation and under CI or tests, and `aws` was never called.

**Validation:** typecheck 0 errors; `npx vitest run` 56 files, 991 passed, 20 todo; `sam validate --lint` valid; `cfn-lint 1.64.0 --regions ap-south-1` exit 0.

### Slice 4: `corpus:publish`, P-09, P-10 (20 Dec 2026)

**What was built:**
- `scripts/corpus-publish.ts` (CLI, `npm run corpus:publish`) and `scripts/lib/corpus-publish.ts` (plan and apply, with no AWS client inside).
- **Dry-run by default.** Nothing is written without `--apply`, and `--apply` requires `--actor <name>` for the audit records.
- **`--offline`** plans against an empty target with no AWS contact. Every other mode reads the live stack, so it is owner-run only: the guarded client factories refuse without `KSH_ALLOW_LIVE_AWS=1`.
- **Never run against AWS in M2-local.** No dry-run that reads the live stack, and no `--apply`.

**Order of work:**
1. The full `corpus:validate` runs first: schema, provenance supplements, eligibility, synthetic records refused on prod.
2. The shared `validateCorpus` and a SHA-256 check of every saved original run again inside the planner.
3. The plan is applied in a safe order: saved originals (S3, SSE-S3, `sha256` metadata and checksum), then orders, then index metadata.
   - Each order is written as `REV#n` + `CURRENT` in one transaction, through the runtime's own `DynamoOrderRepository.put`, with one audit item each.
   - The index metadata is written last.
4. Nothing is ever deleted.

**Idempotency:**
- An order is written only when its `contentHash` differs from the stored one, and a saved file only when its `sha256` differs.
- `INDEX#<district>/META` is rewritten only when that district's orders or files changed, its counts differ, it is missing, or `--refresh-index` is given.
- So a second publish of unchanged inputs **plans zero writes**.
- **Owner-confirmed (20 Dec 2026):** BACKEND 7.2 says each publish sets `indexedAt = now`, and the M2 exit criterion requires zero writes on a repeat publish.
  - Resolution: `--refresh-index` is an explicit opt-in. `indexedAt` means the official corpus was successfully reviewed or revalidated at that time; it does not record a routine publisher run.
  - Without content changes and without the flag, nothing is written.
- A plan made before another publish is refused at apply by the revision condition.

**Offline plan of the committed corpus:** 2 orders new (revision 0 to 1), index `UP-LKO` 2 orders and 2 verdict-eligible; 7 DynamoDB items, 0 S3 objects (no saved originals are committed).

**Tests (`tests/m2/corpus-publish.test.ts`, 15):**
- **Wire-level DynamoDB check:** the real document client, using the production `DOCUMENT_MARSHALL_OPTIONS` (now exported from `clients.ts`), sends signed requests with dummy credentials to an in-memory handler that speaks the DynamoDB JSON protocol. No socket is opened.
- **S3** is mocked.
- **Plan and apply:**
  - The first publish writes exactly the planned items.
  - **A second publish plans zero writes.**
  - A changed order gets revision 2 and keeps `REV#0001`.
  - `--refresh-index` writes only the index entry.
  - A saved original is uploaded once.
  - Missing or altered originals are refused, as are synthetic records on prod and stale plans.
- **CLI options:** dry-run by default, `--apply` needs `--actor`, `--offline` cannot write, unknown options are refused.
- **CLI process with no opt-in:** it refuses before building a client, and `--offline` plans with no AWS contact.
- **P-10:** every corpus record round-trips through marshalling (direct, and published then read back by the runtime repository) with an identical `contentHash`.
- **P-09:** every record validates against OpenAPI `OrderPublic` with Ajv, both as stored and as served by `GET /v1/orders/{orderId}`.
- **P-10 on `dev` (live read-back) remains DEFERRED to M2-live.**

**IAM:**
- `CorpusPublisherPolicy` was narrowed to what the publisher calls:
  - orders `GetItem` and `PutItem`, on the table only;
  - ops `GetItem` and `PutItem` for `INDEX#` and `AUDIT#`;
  - corpus `GetObject` (HeadObject), `PutObject` and `ListBucket`.
- The unused `Query` and `UpdateItem` were removed. A test ties the policy to the CLI's SDK commands.

**Validation:** typecheck 0 errors; `npx vitest run` 57 files, 1007 passed, 20 todo; `corpus:validate` 0 errors, 0 warnings; `sam validate --lint` valid; `cfn-lint --regions ap-south-1` exit 0.

### Slice 5: owner-run scripts, smoke, local SAM, AWS-12 (20 Dec 2026)

**Owner-run scripts, written and NOT executed:**
- Each script refuses unless its `KSH_LIVE_AWS_CONFIRM=<script>` is set, refuses under `CI` or `VITEST`, requires `--profile`, and is fixed to `ap-south-1`.
- Each routes AWS calls through `aws_ro` (read-only) or `aws_rw` (changes the account), against an allow-list in `tests/m2/owner-scripts.test.ts`.
- Each was run under bash with a recording `aws` stand-in: refused (exit 2) without the confirmation and under CI or tests, and `aws` was never called.

| Script | Reads | Changes |
| --- | --- | --- |
| `scripts/audit-iam.sh` (slice 3) | stack resource, roles, attached policies, `simulate-principal-policy`, caller identity | nothing |
| `scripts/create-budget.sh` | caller identity, `describe-budget` (leaves an existing budget unchanged) | `budgets create-budget`: whole-account monthly cost budget, 10 USD dev / 25 USD prod by default, emails at 50% and 80% actual and 100% forecast; no budget actions |
| `scripts/deploy-web.sh` | stack outputs | local build and bundle check first, then `s3 sync` (hashed assets immutable, the rest `no-cache`) and one CloudFront invalidation of `/*` |

`deploy-web.sh` writes no `config.json`. The app has no runtime config and always calls the same-origin `/v1`. INFRA 8 still describes a `config.json`, to be corrected in slice 6.

**`scripts/smoke.ts` (`npm run smoke`, T-16):**
- Implements AWS-01 to AWS-07 over HTTP. These are owner-run with `--base-url` and `KSH_LIVE_AWS_CONFIRM=smoke`, and a local base URL is refused.
- AWS-12 is an offline comparison of a saved `sam list resources --output json`. SAM-generated roles, permissions, stage and layer versions are allowed, and a conditional alarm that is off is not counted as missing.
- AWS-08 to AWS-11 are reported SKIPPED, with the owner command printed.
- **A SKIPPED check never counts as passed:** exit 0 only when all 12 pass, 1 on any FAIL, 2 when anything is skipped.
- Run here with no deployment: **12 of 12 SKIPPED, 0 passed, exit 2 ("INCOMPLETE")**, no network.
- Tests (11) use stubbed HTTP:
  - a deployed-looking stub passes AWS-01 to AWS-07, and non-Lambda runtime headers make AWS-02 and AWS-07 FAIL;
  - with no sample, AWS-04 to AWS-07 are SKIPPED;
  - the resource comparison is tested both ways;
  - the CLI prints 12 SKIPPED and exits 2.

**AWS-12 (local part, `tests/m2/inventory.test.ts`):**
- INFRA 4 was rewritten from the template: every logical ID, one inventory table. The `OpsTable` TTL is now `expiresAt`, and Admin is documented with no routes.
- The INFRA 5.1 and 5.2 diagrams were redrawn, with node ids equal to logical IDs. The old diagrams showed Admin routes and Admin grants that do not exist.
- Tests require: inventory IDs = template IDs; every diagram node is a template resource (plus browser, operator and the manual secret); every function, bucket and table, the API, the distribution and the layer appear in the request-flow diagram.
- **AWS-12 live (`sam list resources`) remains DEFERRED to M2-live.**

**Local SAM:**
- `scripts/m2/local-invoke.sh`: removes credentials and config, turns telemetry off, puts the pinned esbuild on PATH, runs `sam build`, then `sam local invoke` of all three functions with `--skip-pull-image`, `--env-vars` and `events/*.json`.
- `env.local.example.json`: only template-declared variables, `local-*` names, no endpoint, account, Region or credential. The personal `env.local.json` stays git-ignored.
- `events/`: `health.json`, `admin-health.json`, `process.json`.
- `tests/m2/local-sam.test.ts` (8) checks all of this statically.
- **Run (Docker 29.10.2, SAM 1.175.0, no credentials):** build succeeded; all three functions started on the local `nodejs26.x` x86_64 image and stopped at the SAM-local refusal. Public and Admin log `request failed before the app answered … ConfigError … refused under SAM local emulation` and answer the generic 500; Process returns the same error. No image pull and no AWS request.
- **Small runtime change:** `createHttpHandler` now writes one log line when a request fails before the app answers (`failureLogEntry`). Only configuration and guard refusals include their message; any other error is logged by name only, so no ARN or data reaches the log. The response stays the generic 500. Previously such a failure left no log line. Tests: 2.
- `lambda-build.test.ts`: the real esbuild bundle test now has a 60 s timeout, because it took 5.0 s under the full parallel suite.

**INFRA 9.1** was rewritten for local SAM: commands, what a local invoke proves, why x86_64 is used locally, and which tools are not used.

**Validation:**
- typecheck 0 errors;
- `npx vitest run` 60 files, 1040 passed, 20 todo;
- `sam validate --lint` valid;
- `cfn-lint --regions ap-south-1` exit 0;
- `npm run smoke` 12 SKIPPED, exit 2;
- `scripts/m2/local-invoke.sh` as above.

---

## M5: frontend core (branch `m5-frontend`, from `main` `5969e87`; in progress, local only)

Scope (ROADMAP §3 M5 row, §3.1 step 5): Vite app, routes, upload page with in-browser PDF rasterisation, status polling, result page for all six verdicts, orders list, English copy. Exit: component tests and e2e J-1..J-5 and J-7 (Playwright) against the local dev server. AWS-01 is checked only at the first owner-run deployment. Out of scope (M6): evidence panel, order detail with provenance, Hindi, axe gate, 360 px pass, J-6 and J-8..J-10.

### Slice 1: copy, verdict presentation, API client (no new dependencies)

- `apps/web/src/locales/en/common.json`: verdict titles (FRONTEND 7), meaning and "does not mean" lines, standing notices, one plain line per reason and warning code, error, failure and status copy.
- `apps/web/src/lib/verdict.ts`: verdict colours, border patterns and icons (FRONTEND 8.1); MATCH is the only green.
- `apps/web/src/api/schemas.ts`, `client.ts`: `createApiClient()` / `apiFetch` with the same-origin `/v1` base; responses are validated with zod (`result` with the shared `VerificationResult`); every failure becomes one `ApiError` (`http`, `network`, `bad-response`) with a locale key and `Retry-After`.
- Tests: `tests/web/api-client.test.ts` (11, against `createLocalApp` through a fetch adapter: upload → create → status → MATCH, delete then 404, pause 503, rate limit 429 with Retry-After, validation 400, malformed and network failures); `tests/web/copy-and-verdicts.test.ts` (16: key sets equal the shared enums, FRONTEND 10.1-10.4, verdict map). The forbidden-claims source scan now includes `apps/web/src`; its phrase list moved unchanged to `tests/lint/forbidden.ts`.
- Mutation check: putting forbidden wording into the copy and a green colour on NOT_APPLICABLE made 4 tests fail; both changes were reverted.
- Run (Node v26.15.1): tsc 0 errors; `npx vitest run` 36 files, 667 passed, 20 todo, 0 failed; corpus 0 errors.
- Copy differed from the spec where the spec's own wording breaks the forbidden-claims lint; resolved by owner decision in slice 2 (below).


### Slice 2: dependencies and application shell (owner-approved, 19 Dec 2026)

- **Owner decisions applied:**
  - OCR stays as CLAUDE.md states: PDF text layer, Tesseract.js `eng+hin`; no Textract or PaddleOCR.
  - Wording: "This result does not determine the school's operating status." and "Saved copies can be out of date." are in the copy and in FRONTEND J-1, J-7, 7 and 10.4. The lint is unchanged, and a test checks that the old spec wordings stay rejected.
  - The correction UI moves to M6: ROADMAP M5/M6 rows, TESTING 12, FRONTEND 4.3 and M3_REVIEW_FOLLOWUPS 2 updated. J-1..J-5 and J-7 were checked: none uses corrections.
- **Dependencies:** new workspace `apps/web` (`@ksh/web`), exact pins from TD-08 and TD-11. Runtime: react, react-dom 19.3.1; react-router 8.5.5; @tanstack/react-query 5.108.9; react-hook-form 7.94.0; i18next 27.2.15 and react-i18next 18.0.3; lucide-react 1.94.0; @fontsource noto-sans 5.3.1 and devanagari 5.3.2; pdfjs-dist 6.5.438; zod 4.6.7. Dev: vite 8.4.4; @vitejs/plugin-react 6.3.1; tailwindcss and @tailwindcss/vite 4.3.5; @types/react 19.3.4 and @types/react-dom 19.3.0; @testing-library/react 16.3.3 and user-event 14.6.15; jsdom 31.3.0; msw 3.0.12; @playwright/test 1.66.1. Installed with the browser download skipped: Chromium waits for the e2e slice. Not installed yet: `@axe-core/playwright` (M6 gate) and `eslint-plugin-jsx-a11y` (ESLint deferred). Lockfile: 123 packages added; every one of the 285 earlier entries is kept at its earlier version; one copy each of vite, react and zod.
- **Shell:**
  - `AppShell`: skip link, header with the bilingual text mark and nav, footer with Privacy, About, AI-use link, disclaimer and credit, and `<main id="main">`.
  - `DisclaimerBar`: full; compact on result pages.
  - `RouteErrorBoundary`: never shows error text.
  - Routes: all of FRONTEND 2, with placeholder pages (one `h1` each) and a not-found page; providers for i18n (English only) and TanStack Query; Tailwind v4 `@theme` tokens from FRONTEND 8.1.
  - Deferred to their slices: IndexStatusBadge (landing) and the language toggle (M6, with Hindi).
- **Vite:** `/v1` is proxied to the dev server at 127.0.0.1:8787. `KSH_API_TARGET` may change the port, but a non-local target is refused. The server binds to 127.0.0.1.
- **Tests:** a Vitest `web` project (jsdom, same no-AWS preload) runs `apps/web/src/App.test.tsx` (23: landmarks, skip link first in tab order, nav and footer links, full and compact disclaimer, no cookies, one `h1` per route, 4 not-found paths, navigation, no forbidden wording rendered, error boundary, T1 environment scrub, which passed with `AWS_PROFILE=default` set). `tests/web/vite-config.test.ts` (6) covers the proxy. Mutation check: an always-full disclaimer, no `*` route and a remote proxy target made 5 + 3 tests fail; all reverted.
- **Run (Node v26.15.1):** `npm run typecheck` (root and `apps/web`) 0 errors; `npx vitest run` 38 files, 706 passed, 20 todo, 0 failed; corpus 0 errors; engine coverage 99.28 / 96.45 / 100 / 100; `npm run build:web` passed (JS 352 kB, 111 kB gzip, within the 150 kB budget).
- **Against the local backend:** with `npm run dev:server` and `npm run dev:web`, Vite served the app, and `/v1/health` (200, `adapters: memory`, `region: null`), `/v1/districts/UP-LKO/index-status` (200) and an unknown verification (404 `NOT_FOUND`) reached the dev server through the proxy. Both servers were stopped afterwards. In-browser rendering has been checked only in jsdom so far; Chromium checks come with the Playwright slice.

### Slice 3: landing page and index-freshness badge (J-1, owner-approved, 19 Dec 2026)

- **Contract followed** (OpenAPI `IndexStatus`, `app.ts` `indexStatus`): `indexedAt` is null for an empty index; `isStale` means "older than 24 hours or empty"; an unknown district gives 404. The local backend's response (via the dev server) carries exactly these fields.
- **`lib/freshness.ts`:** states `loading`, `current`, `stale`, `empty`, `error`. *Current* requires all of: no request failure, `isStale = false`, `orderCount > 0`, a parseable `indexedAt`, and an age of at most 24 h by the client clock. The client check only adds caution (a page left open, cached data); it never overrides a server `isStale`. Times show in IST (`Asia/Kolkata`) whatever the device zone.
- **`IndexStatusBadge`** (header, every page): icon + text for every state; amber caution style for stale, empty and error; a skeleton with `aria-busy` while loading; re-evaluated every minute; refetched every 5 minutes (60 s stale time). On error it says freshness is unknown and never shows a date. FRONTEND 4.1 and 5 updated: the old "hidden on error" behaviour could be mistaken for a fresh index.
- **`LandingPage`:** the promise as the only `h1`; a "Check a circular" link to `/check`; the three steps (ordered list); "What this tool will never do" (4 items, with the owner-approved operating-status and out-of-date sentences); an example card labelled "Example, not a real order". The page reads no server data, so it works with the backend down.
- **Plumbing:** an `ApiClientProvider` context (`AppProviders` takes optional `api` and `queryClient` for tests; a missing provider throws); `useIndexStatus` (TanStack Query key `['index', district]`); `test-utils.tsx`.
- **Tests (web project, 51):** `lib/freshness.test.ts` (9, including a fast-check property over 500 runs: `current` implies every condition above); `IndexStatusBadge.test.tsx` (13: loading, current with the IST text, stale from the server, stale from the client age, empty, and 6 error cases: unreachable, 500, 404, HTML, missing `isStale`, string `isStale`; decorative icon; agreement with the real `createLocalApp` response); `pages/LandingPage.test.tsx` (7: J-1 content, labelled example, disclaimer and badge, usable offline, no forbidden wording). The shell tests now use a stubbed fetch. The forbidden-claims source scan now skips `*.test.tsx` as it already skipped `*.test.ts`.
- **Mutation check:** ignoring `isStale`, dropping the client age check, treating `orderCount = 0` as current, and using data after a failed request each made a unit test **and** the property test fail. All were reverted.
- **Found and fixed:** the property test first passed with a bug planted, for two reasons. Its date range never produced ages over 24 h, and `fc.assert` (fast-check 5) returns a promise that was not awaited. Both are fixed. The **M1 property tests in `tests/golden/rules.test.ts` also do not await `fc.assert`**: a counterexample there shows up as an unhandled rejection, which still fails the Vitest run but is not tied to the test. Fixed in slice 4 as a separate test-only commit (`a4dc09f`).
- **Run (Node v26.15.1):** typecheck (root and `apps/web`) 0 errors; `npx vitest run` 41 files, 739 passed, 20 todo, 0 failed, no unhandled errors; corpus 0 errors; `npm run build:web` passed.
- **Bundle:** initial JS 482 kB, **149.8 kB gzip, at the 150 kB budget** (slice 2: 111 kB). The increase is zod: the badge validates its response with the client schemas, which import the full zod through `@ksh/shared`. Code splitting is needed before the check page adds react-hook-form (owner decision pending).

### Slice 4: code splitting and check page (J-2) (owner-approved, 20 Dec 2026)

- **M1 test fix (separate commit `a4dc09f`, test-only):** the four fast-check properties in `tests/golden/rules.test.ts` now `await fc.assert`. Confirmed first with a planted predicate bug: before the fix the test was reported as passed and the failure appeared only as an unhandled rejection; after it, the test fails by name. All 123 golden tests pass; no production code was changed.
- **Code splitting:**
  - `React.lazy` + `Suspense` for `/check`, `/check/:id`, `/orders` and `/orders/:id`; landing, about, privacy and the shell load at once. A loading status (`aria-busy`) shows inside the shell while a page chunk loads.
  - The API client is split: `api/client.ts` (core `apiFetch`, typed `ApiError`, index status) and `api/verifications.ts` (`verificationApi(client)`: upload, create, status, result, delete), so the result schemas load with the pages that use them. Behaviour is unchanged, and the slice 1 tests run against the split client.
  - A web-build-only Vite plugin (`sharedIsPure`) marks `packages/shared/src` modules side-effect-free, so the bundler drops shared modules a page does not import through the barrel. The shared package itself is unchanged.
- **Bundle (production build, gzip):**
  - Initial JS is 146.35 kB by `npm run check:web-bundle` (Node gzip, decimal kB) and 147.73 kB by Vite's report; budget 150 kB.
  - Lazy: check page 23.15 kB (react-hook-form, form, upload, extra shared modules); pdf.js 132.29 kB, loaded only when a PDF is chosen; pdf.js worker 380.09 kB (separate file); result and orders placeholders 0.14 kB each.
  - `scripts/check-web-bundle.mjs` fails when the initial JS (entry plus its static imports) is over budget or contains react-hook-form, pdf.js or the verification schemas. Making the check page eager made it fail (168.09 kB and both markers).
  - zod's check helpers moved into the initial chunk because zod is shared with the check page (+3.5 kB against slice 3's measurement after splitting); the margin is now about 2.3 kB by Vite's figure.
- **Check page (FRONTEND 4.2, J-2):**
  - File: "Take a photo" (`capture="environment"`) and "Choose a file", plus drag and drop; the type is read from the first bytes (the API's signatures); empty and over-8 MB files are refused before reading; image preview (`blob:` URL, allowed by the planned CSP).
  - PDF: pdf.js loads on demand; more than one page is refused with the page message; page 1 renders to PNG at the shared `renderScale` and is checked against the shared document limits; the original and the render are declared and uploaded (C5). The file name is never sent.
  - Form: 13 classes, 4 school types with help text, and the date (default tomorrow, India time, ±30 days, Today/Tomorrow buttons). Validated with zod through a small local resolver (no new dependency); errors are linked with `aria-describedby` and `aria-invalid`.
  - Submit: ticket → each object to its ticket target (PUT locally, multipart POST with fields first for S3; XHR for progress) → create → navigate to `/check/<id>`. Stage and percentage are shown in an `aria-live` status, with the form disabled while working. A failed create is retried with the same upload and client request id; a changed selection starts a new upload (uploads are single-use).
  - Errors: the typed `ApiError` copy (rate limit with the `Retry-After` wait, pause, network, bad response) plus an upload-failed message.
- **Local dev upload path:** the backend's upload stand-in returned absolute `http://127.0.0.1:8787` URLs, which a page on `:5173` cannot reach same-origin. `scripts/dev-server.ts` gained an opt-in `--upload-origin` (local http origins only, checked before the server starts; default unchanged). `npm run dev:server:web` uses it, and Vite proxies `/local-uploads` as well as `/v1`. No API contract change.
- **Tests:**
  - Web project: `CheckPage.test.tsx` (24: layout and no personal fields, classes and types, IST date defaults and window, validation, 4 refused files, 3 refused PDFs, end-to-end image and PDF submissions against `createLocalApp` with exact request bodies, progress and disabled state, rate limit, pause, network, upload failure, create retry with the same ids, new upload after a changed selection, wording); `check/check.test.ts` (22: signatures, 8 MiB boundary, PUT versus multipart field order, form schema).
  - Shell tests updated for lazy routes; 2 new routing tests.
  - Node: `tests/dev-server/upload-origin.test.ts` (8).
- **Against the local backend over HTTP:** with `dev:server:web` and `dev:web`, the ticket pointed at `:5173`, the PUT went through the Vite proxy (204), create returned 202, and real Tesseract.js finished (`COMPLETE`, `ocrProvider: tesseract`). `vite preview` served every lazy chunk and the pdf.js worker (200), and `/check` fell back to the app. All servers were stopped.
- **Run (Node v26.15.1):** typecheck 0 errors; `npx vitest run` 44 files, 811 passed, 20 todo, 0 failed; corpus 0 errors; engine coverage 99.28 / 96.45 / 100 / 100; `check:web-bundle` passed.
- **Not verified yet:** the pdf.js render to PNG needs a real browser canvas. jsdom has none, and under Node the browser worker URL cannot load, so a Node test of the real pdf.js path was tried and removed as meaningless. It is covered by the stubbed PDF step in component tests and is to be verified in Chrome in the Playwright slice. Upload progress events (XHR) are not exercised by tests; the transport is injected.
- **Playwright browser decision (owner, 20 Dec 2026):** use the installed Google Chrome (`channel: 'chrome'`), no browser download; recorded in TESTING_STRATEGY 3 and 10. Nothing installed; e2e setup is slice 8.

### Slice 5: progress page (J-3) (20 Dec 2026, awaiting owner review)

- **Route:** `/check/:verificationId`. The check page already navigates there after a successful create. Progress and result share this URL (FRONTEND 2: "the URL is the source of truth"), so "go to the result" means the page switches from the progress view to the result view. The result view itself is slice 6. For now, on `COMPLETE` the page loads the full resource (`GET /v1/verifications/{id}`, once) and shows a short "Your result is ready" panel with no verdict.
- **Status display:** a four-step timeline (FRONTEND J-3), driven only by the backend `status` and `stageIndex`:
  - the first step, "Uploading", shows as done;
  - `QUEUED` reads "Waiting to start" (it was "Uploading", which is wrong once the upload has finished);
  - `OCR_RUNNING`, `EXTRACTING` and `VERIFYING` mark the current step;
  - the current step is announced in an `aria-live="polite"` status;
  - "Still working…" appears after 60 s;
  - no percentage, progress bar or time estimate is shown.
- **Polling** (`lib/polling.ts`, TanStack Query `refetchInterval` as a function):
  - Only `GET .../status` is polled, every 1.5 s for the first 20 s, then every 3 s (FRONTEND 4.3).
  - Polling stops on `COMPLETE` or `FAILED`; on 404 (shows "This result has expired or was deleted"); on `VALIDATION_ERROR` or `FORBIDDEN`; on unmount or navigation (the query has no observers, and the in-flight request is aborted through its `AbortSignal`); and after delete.
  - Overlap is impossible: there is one query per id, and an interval tick while a request is in flight reuses it.
  - Each response passes through `keepNewer`, so a slower or reordered response never replaces a terminal status, an older `updatedAt` or a later stage.
  - Polling pauses while the tab is hidden (TanStack default).
- **Temporary failures:**
  - Network errors, 5xx, 429 and 503 keep the last known status visible, show the typed error copy and back off by 3 s per failure, up to 15 s. A `Retry-After` is honoured ("Checking again in about N seconds").
  - After 5 failures in a row, polling pauses and the page says the check has not been cancelled. "Check the status again" re-requests only the status.
  - Rate limits and the pause flag do not apply to status reads under the contract (API 3.4, BACKEND flags). They are handled anyway, as temporary errors with their own copy.
- **FAILED:** the alert shows the localized `failure.<code>` message (the server's free text is not shown), plus "To try again, start a new check. You will need to choose the file again", and links to `/check` and home. Nothing on this page ever posts a create or an upload. **Spec conflict, owner decision pending:** FRONTEND J-3 says "re-POST using the same upload if still valid". The M4 contract makes that impossible: uploads are single-use, a repeated `clientRequestId` returns the same failed verification, a new one gets 404 for that upload, and the full resource does not expose `uploadId`. No contract was changed. The spec carries an "as built" note.
- **Privacy action (TESTING J-3 "delete my upload"):**
  - "Delete my upload now" asks for confirmation, then calls `DELETE`.
  - It stops polling and shows "Your upload and this check were deleted".
  - The retention note says "Results are kept for 7 days, then deleted".
- **API client:** `verificationStatus` and `verification` take an optional `RequestInit`, used for the abort signal. There is no other client or contract change.
- **Tests:** `pages/ResultPage.test.tsx`, 24 tests:
  - 5 on the polling rules and stage mapping;
  - 19 on the page: initial state; intermediate statuses; "Still working…"; completion against the real local backend (full resource loaded only after `COMPLETE`, then no more polling); a check that had already finished; `FAILED` for `TIMEOUT`, `UNSUPPORTED_FILE` and `INTERNAL`; a temporary network failure; the pause after repeated failures with a status-only retry; rate limiting with `Retry-After`; the pause flag; 404; stopping after unmount and after navigation; at most one request in flight; a stale response; the slower interval after 20 s; delete against the local backend (confirm, `DELETE`, then 404); wording.
  - Two planted bugs were caught: with the stale-response guard removed, 2 tests failed; with the terminal stop removed, 5 failed.
- **Bundle:** initial JS 146.93 kB gzip by `check:web-bundle` (148.31 kB by Vite); budget 150 kB. Up 0.58 kB from slice 4, all of it the new English copy, which ships with the initial i18n bundle. Lazy chunks: progress page 2.93 kB, verification schemas 4.35 kB (now a shared chunk), check page 19.08 kB.
- **Run (Node v26.15.1):** typecheck 0 errors; `npx vitest run` 45 files, 838 passed, 20 todo, 0 failed; corpus 0 errors; `check:web-bundle` passed.
- **Still open (kept visible):**
  - The real-browser pdf.js PDF-to-PNG render and the full upload journey in Chrome are slice 8 (Playwright with `channel: 'chrome'`, no Chromium download; the pinned `@playwright/test` 1.66.1 is unchanged; nothing set up yet).
  - The initial JS budget is tight: about 3.1 kB left by the script's figure and 1.7 kB by Vite's. Each new string in the initial locale costs bytes. 150 kB stays the limit.
  - The browser still accepts one-page PDFs only (FRONTEND 4.2); multi-page upload is not decided.
  - **"Try a sample": required and not built.** FRONTEND 4.2 and the fixture display rules (second section 12, "Samples") ask for it. TESTING J-4, J-5 and J-7 use samples, and those journeys are in the M5 exit (ROADMAP M5 row). It needs the `fixture` OCR path on the dev server, so it has to be planned before the slice 8 e2e run. It is not part of this slice.
  - **"Recent checks": optional and not built.** It appears only in FRONTEND 6 (client state, persistence: "convenience only"). It is not in the ROADMAP M5 deliverables or exit, and no J-journey uses it, so it is not treated as required for M5.
  - The result view (verdicts, reasons, warnings) is slice 6.

### Slice 6: result page (20 Dec 2026)

- **Result view** (`components/result/`), shown on `/check/:id` once the status is `COMPLETE` and the full resource has loaded. Slice 5's polling is unchanged and still stops at the terminal status. The sections follow FRONTEND 4.3:
  - verdict banner (icon, title, meaning, "what this does not mean"; `CONFLICT` adds "Differs on: …");
  - reasons in plain words;
  - selection;
  - comparison table for `CONFLICT` ("Your circular says / Official order says", each row marked "Differs" in text, plus a dashed border);
  - saved order cards by role: compared-with (`MATCH`, `CONFLICT`, `NOT_APPLICABLE`, which shows what the order covers), older and newer (`SUPERSEDED`, with the relation basis), look-alike (`UNVERIFIED`);
  - applicable orders, with "We do not rank orders" and the operating-status sentence;
  - what we read, with quote and confidence text; unread fields are "not found in your document"; ambiguous fields show no value;
  - warnings, always including the school-notice line, plus exceptions "as written" and the index snapshot date with "Saved copies can be out of date";
  - delete, and "Start a new check".
- **Never presented as verified:** only `MATCH` says the read values agree with an order. `REVIEW_REQUIRED` gets retake tips and "Upload again". A `COMPLETE` resource with no result, or with an unknown verdict, is a bad response, never a verdict.
- **Data:** the full resource schema gained loose `document` and `extraction`. The extraction is validated separately, so a malformed one hides only "What we read". Order cards use the existing `GET /v1/districts/{d}/orders` (new `api/orders.ts`, loose `OrderPublic` view schema). No backend change.
- **Copy:** result, order, progress and privacy strings moved to `locales/en/result.json`, loaded with the result and orders pages. Initial JS went down (146.93 → 146.55 kB). `tests/web/copy-and-verdicts.test.ts` applies every wording rule to both files.
- **Deviations (FRONTEND as-built note):** no "Change" link (uploads are single-use). Quote popovers, rule trace and saved-copy links are M6 (evidence panel). Confidence is shown as text.
- **Tests:** `components/result/ResultView.test.tsx`, 15 tests:
  - formatting: `AFTER` versus `AT_OR_AFTER`; "10:00 to 14:00"; malformed values show "could not be shown";
  - `MATCH`, `CONFLICT`, `UNVERIFIED` and `REVIEW_REQUIRED` from the real engine through the local backend;
  - `SUPERSEDED` and `NOT_APPLICABLE` from a real result with only the verdict fields changed, because the saved corpus has no successor relation or out-of-scope order;
  - malformed extraction; missing result or unknown verdict; orders unavailable (with retry); order missing from the list; full-resource network failure (with retry); expired between status and resource; navigation.
  - Every verdict test checks the standing statements, the forbidden wording and that there is no share action.
  - `ResultPage.test.tsx` now asserts the real result view on completion.
- **Run (Node v26.15.1):** typecheck 0 errors; `npx vitest run` 46 files, 861 passed, 20 todo, 0 failed; `check:web-bundle` 146.55 kB (Vite 147.94 kB); result page chunk 9.67 kB gzip.

### Slice 7: saved orders and "Try a sample" (20 Dec 2026)

- **Scope check:**
  - "Saved orders" in the spec (FRONTEND 2, 4.4; ROADMAP M5 "orders list") means the official orders in the index, not a parent's past checks.
  - "Recent checks" (the last 5 verification ids in `localStorage`) appears only as an optional convenience in FRONTEND 6, so it is not built.
  - The order detail page and the relation timeline graphic are M6 (ROADMAP M6, TESTING J-10).
- **Saved orders `/orders`:**
  - real data from `GET /v1/districts/UP-LKO/orders`, newest first;
  - "Past order (ended 10 Jan 2023)" for Fixture B; relations named with their basis; synthetic orders labelled; leads in a separate collapsed list with "Not used for verification";
  - freshness: the same `freshness()` rules as the header badge, with a stale caution; "Saved copies can be out of date" is always shown;
  - states: loading, empty, malformed response (an error, never a partial list), network error with retry.
- **"Try a sample":**
  - Gap found: FRONTEND and TESTING 4 assume a `fixture` OCR provider for samples, but the dev server has none, and no sample files or recordings existed.
  - The smallest correct fix needed no backend change. Four synthetic images of the reconstructed fixture text, visibly marked "SAMPLE: not a real circular", were drawn with the locally installed Chrome (`scripts/m5/make-sample-images.py`; the output is reproducible, with byte-identical files on re-run).
  - Each runs through the real pipeline, including real Tesseract.js:
    - `sample-match` (Fixture A) gives `MATCH` with the open-ended and assumed-start warnings (J-4);
    - `sample-conflict` (start time 10:00) gives `CONFLICT` (J-5);
    - `sample-altered-date` (dated 15.12.2026) gives `UNVERIFIED` with a look-alike (J-7);
    - `sample-past-order` (Fixture B, checked for 2023-01-11) gives `UNVERIFIED` / `UNVERIFIED_ORDER_NOT_IN_FORCE_FOR_DATE` (J-7).
  - `tests/m5/samples-ocr.test.ts` pins all four.
  - On the check page, "Try a sample" lists the samples with their fixed selection and no expected outcome. A run fetches the same-origin file, refuses to upload unless its SHA-256 matches, then uses the normal ticket, upload and create calls.
  - Results of a sample file carry a persistent "Sample" ribbon, recognised only by the exact hash. The landing page links to the samples.
- **OCR finding (not acted on):** the English Fixture B image (`tests/m3/assets/fixture-b.en.png`, and an English sample) is read almost perfectly, but "Classes I to VIII" comes out as "Classes | to VIII", which gives `REVIEW_REQUIRED` (`REVIEW_MISSING_INSTRUCTION`). With the exact text the engine gives the expected verdicts. The past-order sample therefore uses the Hindi reconstruction (digits). Roman-numeral class ranges are an OCR calibration item for M3-7 follow-up. No engine or OCR change was made.
- **Bundle:** initial JS 146.67 kB gzip by `check:web-bundle` (Vite 148.07 kB). The sample and orders copy loads with the check, result and orders chunks. The check page chunk is 19.59 kB, orders 1.44 kB, result 2.96 kB.
- **Tests (new):**
  - `pages/OrdersPage.test.tsx` (7);
  - `pages/CheckPage.test.tsx` "try a sample" (4: listing without outcomes, a full run with exact bytes and query against the local backend, wrong bytes means nothing is uploaded, fetch failure and paused service);
  - `ResultView.test.tsx` sample ribbon (2), plus "no ribbon on a real upload";
  - `LandingPage.test.tsx` sample link (1);
  - `tests/m5/samples.test.ts` (6: files, hashes, copy, queries);
  - `tests/m5/samples-ocr.test.ts` (4, real Tesseract).
- **Run (Node v26.15.1):** typecheck 0 errors; `npx vitest run` 49 files, 887 passed, 20 todo, 0 failed; `check:web-bundle` passed.

### Slice 8: end-to-end tests and M5 acceptance (20 Dec 2026)

- **Setup:** `playwright.config.ts` and `e2e/` (`npm run e2e`).
  - The pinned `@playwright/test` 1.66.1 with `channel: 'chrome'`: the installed Google Chrome 159.0.8154.108. No Playwright browser was downloaded (no `ms-playwright` folder exists).
  - Playwright starts the local dev server (memory adapters, saved corpus, Tesseract.js, AWS variables blanked) and the Vite dev server. One worker, no retries.
  - `e2e/.results/` is git-ignored. The root `tsconfig.json` now typechecks `e2e/` and the config.
- **Journeys (TESTING 10), 16 tests:**
  - browser check (records the Chrome version);
  - J-1: promise, three steps, persistent independent-project banner on every page, index freshness from the backend, operating-status line;
  - J-2: camera and gallery, "for matching only", the only text-like field is the date (Chrome exposes it as a textbox); wrong type and over-8 MB refused before any request; two-page PDF blocked with the page message; a one-page PDF rendered by pdf.js in Chrome (preview over 500 px wide), the ticket declaring a page-1 render, the original PDF and a real PNG uploaded, the backend storing the same PDF SHA-256, then `MATCH` from the PDF text layer;
  - J-3: four-step timeline while status reads fail; network alert with "keep trying"; recovery without a second create; no status request for 6.5 s after the result; delete with confirmation, then status 404;
  - J-4: sample 1 gives `MATCH`, "classes begin after 09:30" (never "at"), both warnings, official link (new tab, `noopener noreferrer`), sample ribbon, no forbidden wording;
  - J-5: sample 2 gives `CONFLICT`, "Differs on: Start time", one highlighted row with "classes begin after 10:00" against "classes begin after 09:30";
  - J-7: sample 3 gives `UNVERIFIED` with the look-alike section; sample 4 (Fixture B, 2023-01-11) gives "No saved order is in force for the date you chose."; both say it does not mean the circular is false;
  - errors (stubbed at the browser network layer): rate limit with "about 2 minutes", pause, backend unreachable (network message, and the badge says freshness is unknown), expired result (no status request after it is shown), and saved orders loaded and then unavailable with retry.
- **Findings while writing the tests (tests corrected, no product change):**
  - Chrome exposes `<input type="date">` as a textbox.
  - The Vite dev build runs React StrictMode, which mounts the result page twice and aborts the first status request; polling is not doubled.
  - The radios are visually hidden behind their labels, so the tests click the label, as a person does.
  - XHR `Blob` bodies are captured through `page.route`.
- **Bounded waits:** two observation windows check that no request follows a terminal state (6.5 s after a result, which is two 3 s intervals; 4 s after a 404). Every other step waits on a visible condition.
- **Runs:** `npm run e2e` passed 15/15 twice in a row (about 47 s each), then 16/16 with the browser check.

### M5 acceptance (20 Dec 2026, local)

| Exit criterion (ROADMAP M5, TESTING 12) | Evidence | Status |
|---|---|---|
| e2e J-1..J-5 and J-7 against the local dev server | `npm run e2e`: 16 passed, 0 failed, in Google Chrome via `channel: 'chrome'` | Met locally |
| Component tests for every verdict, including `REVIEW_REQUIRED` with no value presented as confirmed and no correction UI | `ResultView.test.tsx` (all six verdicts; `REVIEW_REQUIRED` "none of these values is confirmed", unread fields marked); no correction UI in `apps/web/src` | Met |
| Vite app, routes, upload with PDF rasterisation, status polling, result page for all verdicts, orders list, English copy | Slices 1-7; the PDF render verified in Chrome | Met |
| Typecheck, production build, initial JS within 150 kB gzip, deferred code out of the initial bundle | tsc 0 errors; build passes; `check:web-bundle` 146.67 kB gzip, with no react-hook-form, pdf.js or verification schemas in the initial chunk | Met |
| AWS-01 at the first owner-run deployment | Not run: no deployment (local-only) | Open (owner-run, by design) |

- **Totals:** `npx vitest run` 49 files, 887 passed, 20 todo (admin 16-20, unchanged), 0 failed; corpus 0 errors.
- **Not included:** no AWS operation or paid service. No M6 feature: no evidence panel, order detail, Hindi, correction UI or language toggle.
- **Still open:**
  - The keyboard-only J-2 → J-4 run (TESTING 10, cross-cutting) is not automated yet. It is not in the M5 exit row.
  - The English Roman-numeral OCR finding (slice 7).
  - AWS-01 waits for deployment.

### Owner decisions and CI (20 Dec 2026)

- **J-3 retry (decided):** keep "Start a new check" with a fresh file and upload. Uploads stay single-use; no backend change. This matches the parent-side `REVIEW_REQUIRED` behaviour (re-upload a clearer document).
- **AWS-01 (decided):** stays pending until the first deployment. No deployment or AWS operation is authorised by M5 acceptance.
- **Dev server fix (`a14f80d`):** with plain `npm run dev:server`, the upload URL points at :8787 and the browser's CORS preflight from :5173 was refused ("The upload did not finish"). The local upload stand-in now answers CORS for `/local-uploads` from local http origins only, like the S3 bucket's CORS rule; `/v1` has no CORS headers. Checked in Chrome with a cross-origin PUT (204).
- **CI added:** `.github/workflows/ci.yml`. It runs on push to `main` and `m<N>-*` branches, and on pull requests.
  - Job `checks`: `npm ci`, typecheck, vitest, corpus, web build and bundle budget, on Node 26.15.1 and ubuntu-24.04.
  - Job `e2e`: checks for Google Chrome Stable at `/opt/google/chrome/chrome` and installs the official Google package if it is missing. It fails if the binary is not Google Chrome or if a Playwright browser download exists. It then runs `npm run e2e` (`channel: 'chrome'`). There is no Chromium fallback.
  - No secrets; the AWS variables are blanked and the metadata lookup is disabled.
  - ESLint is not run (configuration deferred).
  - **Verified locally only:** the YAML parses, every `npm run` target exists, and the Chrome step passes `bash -n`. Each command passes locally on Windows. **The workflow has not run on GitHub:** that needs a push, which is not authorised. Linux-specific failures (paths, fonts in Chrome) are possible until it runs.
---

## M4: local backend (branch `m4-backend`, from M3 closeout `8b34843`; accepted and merged into `main`)

### Acceptance and merge (owner-approved, 19 Dec 2026)

- **Accepted:** the owner approved M4 after the fresh-clone pre-merge review of `a9dfdaf` (GO). Local M4 exit criteria passed; admin 16-20 (P1) and the deployed checks (INFRA PRE-09, AWS-04..AWS-11) are deferred, as tabled below.
- **Merge:** `m4-backend` (`a9dfdaf`) merged into `main` (`6e889bb`) with a normal merge commit **`51735a9`** (`--no-ff`, no squash or rebase). It brings in 23 commits: preparation (3), M3 (12), E-2 (1), M4 (1) and the exit remediation (5). `m4-backend` is kept on GitHub. No tag was created or moved; `m1-pass` still points to `7af04aa`.
- **Fresh-clone check before the merge** (remote `m4-backend` at `a9dfdaf`, `npm ci`, Node v26.15.1): tsc 0 errors; 633 passed, 3 skipped, 20 todo, 0 failed. The 3 skipped are the real-circular OCR tests, which run only when the git-ignored owner samples exist. Engine coverage 99.28 / 96.45 / 100 / 100; corpus 0 errors.
- **On merged `main` (`51735a9`, Node v26.15.1, with the local samples):**
  - tree identical to `a9dfdaf`;
  - tsc 0 errors;
  - `npx vitest run`: 34 files, 636 passed, 20 todo (admin 16-20 statuses, not counted as passed), 0 failed;
  - engine coverage 99.28 / 96.45 / 100 / 100 (M1 baseline 99.2 / 95.87 / 100 / 100);
  - K-03 51 passed + 20 todo; K-04 12 passed; no-live-AWS guard 14 passed;
  - `corpus:validate`: 0 errors, 0 warnings.
- **Not done:** no AWS operation, deployment or cloud resource; M5 not started.

### M4 exit-criteria review (19 Dec 2026)

A read-only exit check of `5cabf2e` against the roadmap's M4 row and TESTING_STRATEGY 12 (row M4) found several mandatory criteria unmet, so the merge was refused. The owner approved the local remediation below. Commits are on `m4-backend`, local only and **not pushed**:

- `2a4da69`: Ajv 8.20.0 dev dependency (JSON Schema 2020-12).
- `06d713f`: pause flag, documented limits, single-use uploads, safe structured logging, source-link port; CS-06/08/10 and SEC-03/04/07/08 tests.
- `2341ffc`: K-03 status matrix and K-04 sample validation, both driven by OpenAPI.
- `e542c99`: dev server with real Tesseract.js reaches `COMPLETE`.

| Criterion (source) | Status | Evidence |
|---|---|---|
| Handlers for endpoints 1-12 and 15, incl. `/ready`, `index-status` (roadmap) | Passed | K-03 matrix; `tests/m4/backend.test.ts` |
| Endpoints 13-14 (roadmap: P1) | Passed (built early) | K-03 matrix |
| Admin 16-20 (roadmap and API 2: P1) | **Deferred** | 20 `todo` statuses in K-03; not counted as covered |
| `process` worker wiring, idempotency, limits (roadmap) | Passed | `backend.test.ts`, `limits-security.test.ts` |
| Flags (roadmap) | Passed for `pause` | `tests/m4/flags.test.ts` (4). Other flag keys (INFRA 11.3) not acted on |
| K-03 | Passed for the 17 P0 operations | `k03-status-matrix.test.ts`: 48 status cases + 3 structural checks, bodies schema-validated; 20 admin todos |
| K-04 | Passed | `k04-examples.test.ts` (12): 6 marked samples, invalid-sample check, 4 OpenAPI request examples |
| CS-06 (11th upload 429; 301st of the day refused) | Passed at the documented 10/h and 300/day | `limits-security.test.ts` (4 CS-06 tests) |
| CS-08 (`pause=true`) | Passed | `flags.test.ts` |
| CS-10 (no OCR text, file names, free text in logs) | Passed | `logging.test.ts` (3), sentinels + field allow-list; mutation "log raw path" -> 2 failed |
| SEC-03, SEC-04, SEC-07, SEC-08 | Passed | `limits-security.test.ts` (8 SEC tests) |
| Local worker run: sample image reaches `COMPLETE` on the dev server (roadmap) | Passed | `dev-server-tesseract.test.ts`: real HTTP, real Tesseract.js, synthetic Fixture A, MATCH |
| INFRA PRE-09, AWS-04..AWS-11 (deployed, owner-run) | **Deferred** to the first owner-run deployment (roadmap 3.1, local-first order) | none: nothing deployed |

**Behaviour fixed on the way, against existing docs:**
- The rate counter was shared across routes; it is now per route, as API 1.1 says.
- The daily cap counted upload tickets; it now counts created verifications.
- An upload could start several verifications; API 3.3 says "unused".

**Contract corrections found by K-03 and K-04:**
- `DeploymentInfo` did not allow the local values (`region: null`, `adapters: memory`).
- Evidence `officialSources.retrievedAt` and `sha256` must allow `null`: the corpus has no retrieved copies yet.
- My `correctionId` pattern was malformed.
- The `/ready` sample was incomplete JSON.

**Additive contract change:** error code `SERVICE_PAUSED` (503), and a 503 response on corrections.

**Validation (Node v26.15.1, on `e542c99`):**
- tsc 0 errors;
- `npx vitest run`: 34 files, 636 passed, 20 todo, 0 failed;
- engine coverage 99.28 / 96.45 / 100 / 100 (M1 baseline 99.2 / 95.87 / 100 / 100 held);
- `corpus:validate`: 0 errors, 0 warnings;
- API coverage: `app.ts` 93.8 %, `worker.ts` 92.3 %, `review.ts` 96.7 % statements.

Date: 2026-12-19 (IST). Local only: no AWS call, no deployment, no cloud resource. Everything runs on in-memory adapters with Tesseract.js; no AWS client is constructed.

### Implemented

- **Workflow** (`services/api/src/app.ts`, `pipeline/worker.ts`, `local.ts`): upload ticket (C5 set: original + PDF page renders) → upload → create verification (exact size, SHA-256 and magic-byte re-check; idempotent on `clientRequestId`) → queued job → M3 `readDocument` (text layer or Tesseract `eng+hin`) → `extractRules` + `groundAndMerge` (rules only) → `verify()` against the district's saved orders → result with evidence and trace persisted → status, result, OCR and evidence endpoints. BACKEND 9.1 has the step table.
- **Endpoints served locally:** 1-15 of API_SPECIFICATION 2 (admin 16-20 not built), plus `POST …/corrections` and `GET …/review`. The local upload target `PUT /local-uploads/...` stands in for the S3 presigned POST. Rate limit per hashed client address (429 + `retry-after`); daily cap (503).
- **Job lifecycle and errors:** `QUEUED → OCR_RUNNING → EXTRACTING → VERIFYING → COMPLETE`, every step a conditional transition.
  - Not a real PDF/image, or outside the limits ⇒ `FAILED` (`UNSUPPORTED_FILE`/`TOO_MANY_PAGES`, not retryable).
  - A page not read ⇒ `COMPLETE` + `REVIEW_UNREADABLE_DOCUMENT` (trace `COVERAGE`). A partial document is never verified.
  - Storage outage ⇒ re-queued once, then `FAILED(STORAGE_ERROR)`, retryable. Any other error ⇒ `FAILED(INTERNAL)` at once, with a fixed message.
  - Unfinished after 5 min ⇒ `FAILED(TIMEOUT)` on the next read; a late worker cannot overwrite it.
  - A duplicate job is ignored.
- **Human-assisted review** (BACKEND 6.11, rules H-0..H-2; owner decision 19 Dec 2026): typed `issueDate`/`orderNumber` stored as `USER_ENTERED` with `enteredBy`, `note`, time, an OCR snapshot and supersession history. Used only as a lookup anchor; a contradicting entry is not used (`REVIEW_USER_ENTRY_CONFLICT`); a definite assisted result needs the document's own instruction to agree with the saved order (else `REVIEW_USER_ENTRY_UNCONFIRMED`). The OCR-only `result` never changes; the assisted result is `review.assistedResult`.
- **Exceptions:** upload exceptions are stored in `extraction.fields.exceptions` and decided by E-1. Exceptions recorded on official orders are now decided by the new rule E-2 (`engine-1.5.0`, commit `b58e036`): a material one that may cover the parent's school type ⇒ `REVIEW_EXCEPTION_UNRESOLVED`.
- **Dev server** (`npm run dev:server`): the full API over node:http on 127.0.0.1 with Tesseract.js; `ADAPTERS=memory` and `OCR_PROVIDER=tesseract` are forced whatever the environment says.

### Contract changes (additive, documented)

- Shared enums: reason codes `REVIEW_USER_ENTRY_CONFLICT`, `REVIEW_USER_ENTRY_UNCONFIRMED`; warning `W_USER_ENTERED_VALUE_USED`; `parsedBy` `HUMAN_ENTERED` (only inside an assisted re-run). New zod: `CorrectionRequest`, `Correction`, `Review`, `OcrSnapshot`, `CORRECTABLE_FIELDS`, `CORRECTION_OUTCOMES`, `VALUE_ORIGINS`, upload set schemas (`packages/shared/src/api.ts`).
- OpenAPI: C5 `UploadRequest` (set form; the M1 single form still accepted), `UploadTicket.method/renders`, `Verification.review`, the two review paths and their schemas. K-01 extended to the new enums; a new contract test checks that every `$ref` resolves.
- DATABASE_SCHEMA: `review` attribute, `document.renderKeys/textChars/alnumRatio`, the upload item, S3 keys `uploads/<id>/original` and `uploads/<id>/p<N>.png`.
- M3-0 C5 was marked "breaking (API not built yet)"; the old form is kept, so no client breaks.
- Upload record TTL set to the documented 2 days.

### Validation (portable Node v26.15.1)

- `npx tsc -p tsconfig.json --noEmit`: 0 errors.
- `npx vitest run`: 28 files, 552 tests passed, 0 failed. New: `tests/m4/backend.test.ts`, `tests/m4/review.test.ts`, and `tests/m4/tesseract-e2e.test.ts` (real Tesseract on the synthetic Fixture A image: MATCH). The dev-server test now runs a real HTTP upload.
- Engine coverage (v8): 99.28 % statements, 96.45 % branches, 100 % functions, 100 % lines (baseline held). New API files: `app.ts` 91.6 % statements, `worker.ts` 90.4 %, `review.ts` 96.7 %.
- `npm run corpus:validate`: 2 orders, 0 errors, 0 warnings.
- Bugs the tests found and fixed:
  - `CorrectionRequest` silently dropped unknown keys (`.strict()` inside an intersection); restructured.
  - The worker retried non-transient errors, and stuck jobs were not timed out, both against BACKEND 9.
  - The index-status notice contained a forbidden phrase.

### Not done / limitations

- AWS adapters for the new ports: S3 blob store and presigned POST, the upload repository, the async-invoke job queue, the Lambda/API Gateway handler adapter. DynamoDB `putReview` is code only and has never run against AWS.
- Admin endpoints 16-20 are not built (P1, deferred). The source-file endpoint answers 200 only with a `SourceLinker` and a saved copy; locally there is neither, so it answers 404 (the 200 path is tested with an injected linker).
- An OCR engine that fails to start shows as an unreadable page (`REVIEW_UNREADABLE_DOCUMENT`), not `FAILED(OCR_UNAVAILABLE)`.
- Flags: only `pause` is acted on; the SSM flags adapter, `dailyCap` and `retainUploads` come with deployment.
- No optimistic concurrency on corrections: two simultaneous entries for one verification can lose one. The in-memory idempotency key does not expire after 24 h. There is no OCR cache (`ocrCacheHit` is always false).
- Corrections are anonymous (`enteredBy` is self-described). There is no reviewer authentication yet.
- The UI for review was planned for M5; it is now M6 (owner decision, 19 Dec 2026). Calibration thresholds stay provisional.

---

## M3: local OCR and multi-page document reading (branch `m3-ocr`; merged into `main` with M4 in `51735a9`)

Date: 2026-12-19 (IST). Design: [docs/M3_0_PDF_PAGE_DESIGN.md](docs/M3_0_PDF_PAGE_DESIGN.md) (owner-directed M3-0). Local only: no AWS call, no deployment, no cloud resource. Not merged.

### Implemented

| Module | Where | Contract |
|---|---|---|
| Text-quality checks, PDF line builder, whole-document limits | `packages/shared/src/{text-quality,pdf-lines,document-limits}.ts` | none |
| `pdf-text` provider id; page `source`, `quality`, `renderSha256` (optional) | zod `enums.ts`/`schemas.ts`, OpenAPI, API_SPECIFICATION (regenerated), DATABASE_SCHEMA | C1, C2 (additive) |
| Worker PDF text reader, every page (`pdfjs-dist` 6.5.438 legacy, text only, no fonts, no XFA, no fetches) | `services/api/src/document/pdf-text.ts` | C7 |
| PNG/JPEG header reader (magic bytes) | `services/api/src/document/image-header.ts` | none |
| Tesseract.js 7.0.0 reader + `TesseractProvider` (bundled `eng`/`hin` LSTM data, no download, no cache, 60 s start-up and page timeouts) wired into the provider factory | `services/api/src/adapters/ocr/{tesseract,factory}.ts` | none |
| Whole-document reading: limits before any OCR (CS-09), TEXT_LAYER/OCR per page, coverage rule, `OcrDocument` assembly | `services/api/src/document/assemble.ts` | C3, C9 |

Engine, verdict rules, M1 tests and the corpus are unchanged (`git diff main -- packages/engine tests/golden tests/synthetic tests/contract corpus` is empty). C5, C6, C8, C10, C11 (upload set, config defaults, frontend, storage, endpoint 9) remain M4/M5.

### Validation (portable Node v26.15.1, run from `C:\`)

```
npx tsc -p tsconfig.json --noEmit        -> exit 0
npx vitest run                           -> Test Files 18 passed (18) | Tests 393 passed (393)   (at commit c291781; current figures below)
  new: packages/shared/src/document-reading.test.ts 18, tests/m3/document.test.ts 14,
       tests/m3/tesseract.test.ts 7, tests/m3/real-samples.test.ts 2 (skipped where the samples are absent)
npm run corpus:validate                  -> 2 orders, 2 provenance supplements, 0 errors, 0 warnings
```

Mutation checks on the new safety logic (each applied, run on `tests/m3`, reverted; `diff` confirmed restored):

```
M1 remove the whole-document limit check            -> 1 failed | 20 passed
M2 disable the pre-OCR coverage-gap check           -> 2 failed | 19 passed
M3 Hindi as primary language (hin+eng)              -> 6 failed | 15 passed
M4 provider always 'tesseract'                      -> 1 failed | 20 passed
```

### OCR findings

Synthetic images (`tests/m3/assets`, reconstructed fixture text, clean renders): see design §10. With `hin+eng` Tesseract misreads Latin digits (`कक्षा 12` → `कक्षा 2` at line confidence 67, which passes the provisional field gate of 60); with `eng+hin` every digit is exact. **Owner decision (19 Dec 2026): default `eng+hin`, configurable through `TESSERACT_LANGS`** (validated at start-up, passed through the provider factory, recorded in `providerVersion`). Based on two real circulars and three synthetic pages only; re-evaluated in calibration.

Owner's official circulars (19 Dec 2026; kept git-ignored in `scripts/bench-ocr/samples/real/`, not redistributed):

| | circular1.png (DM, 17-12-2026, Fixture A's order) | circular2.jpg (DM, 10-01-2024, not in corpus) |
|---|---|---|
| Size, mean confidence (`eng+hin`) | 615 × 946 PNG, 82.4 | 700 × 1024 JPEG, 85.3 |
| Printed body text | Read almost exactly | Read almost exactly |
| Printed digits, `eng+hin` | Correct (`12`, `0522-…`) | Correct (`11`, `13`, `8`, `9`, `12`, `2024`) |
| Printed digits, `hin+eng` | `12` → `t2` | `11` → `0`, `13` → `73`, `10:00` → `000` |
| Separators in numbers | `09:30` → `0930` | `10:00` → `1000`, `13.01.2024` → `13012024` |
| Handwritten पत्रांक / दिनांक | Not read | Not read |
| Engine result as read | REVIEW_REQUIRED, `REVIEW_MISSING_ISSUE_DATE` | REVIEW_REQUIRED, `REVIEW_MISSING_ISSUE_DATE` |
| With a typed date line injected (diagnostic only) | REVIEW_REQUIRED, `REVIEW_MISSING_INSTRUCTION` | REVIEW_REQUIRED, `REVIEW_MISSING_INSTRUCTION` |
| Time per page (laptop) | ~2.0 s | ~3.7 s |

What this showed (before the extractor changes below): OCR fails safe on both real orders (no wrong definite verdict), but no real circular got an answer. Causes, in order: (1) handwritten reference number and date; (2) the M1 rule extractor's patterns fit the reconstructed wording, not the real one ("प्री-प्राइमरी से 12 तक की कक्षाओं", a sentence wrapped over three lines), so no instruction is found even with a readable date and restored colons; (3) OCR drops `:` and `.` inside times and dates; (4) the extractor took the issuer of circular2 from the प्रतिलिपि copy list (`BSA_LUCKNOW`, the order is the DM's). Items 2 and 4 were then approved by the owner and fixed (next section).

### Real-document compatibility: M1 extractor changes (owner-approved 19 Dec 2026)

Changed: `packages/engine/src/normalize/{index,lexicon}.ts`, `packages/engine/src/extract-rules/index.ts` (rules in BACKEND 5.2 N-3/N-4/N-5/N-8/N-10 and 5.3). `verify`, `ground`, the corpus, every M1 test file and the `m1-pass` tag are unchanged; no M1 test expectation was edited.

| Area | Change |
|---|---|
| Class ranges | `प्री-प्राइमरी`; `कक्षा-9`; level-first `1 से 8 तक की कक्षाएं`; `N तक की कक्षाओं` and `कक्षा-N तक` stay AMBIGUOUS (N-4); reversed/out-of-range not read |
| Times | `0930 बजे` → 09:30 only with `बजे`/`वजे`/am/pm and a valid clock time; `अपराहन`; AFTER vs AT_OR_AFTER unchanged |
| Categories | Longest phrase first with masking: `गैर सरकारी`/`प्राइवेट` → PRIVATE_RECOGNISED, not GOVERNMENT |
| Instruction type | Negated closure/online (`अवकाश नहीं`, `not be closed`) → AMBIGUOUS |
| Layout | Sentence breaks at the title line, numbered/bulleted items and the copy-list marker; copy-list sentences and named-school permissions are not general instructions |
| Issue date | Website/portal publication dates excluded; unreadable dates stay ABSENT |
| Order number | Abbreviation zeros (`ओ0एस0डी0`) are not digits; Latin OCR noise under a Hindi label → PARTIAL |
| Issuer | Addressed and copy-list offices excluded; letterhead compared with the signature line; disagreement AMBIGUOUS; nothing eligible ABSENT |

Regression tests written first and run against the unchanged extractor:

```
packages/engine/src/extract-rules/real-wording.test.ts (27 at the time)
  before the fix: 19 failed | 8 passed   (the 8 are guards and negative cases that must not change)
  after the fix:  29 passed (2 coverage cases added afterwards; one found a bug in the new "up to" form, fixed)
tests/m3/real-style-engine.test.ts (end to end through verify)
  before the fix: 4 failed | 1 passed (the negative guard)
  after the fix:  5 passed
```

Mutation checks (each applied, full suite run, reverted; `cmp` confirmed restored):

```
A addressed offices count as issuer               -> 1 failed | 430 passed
B publication date allowed as issue date          -> 1 failed | 430 passed
C negation ignored                                -> 1 failed | 430 passed
D OCR noise accepted as order number              -> 2 failed | 429 passed
E colonless digits without बजे accepted as time   -> 1 failed | 430 passed
F exceptions and copy list read as instructions   -> 1 failed | 430 passed
G signature not compared with letterhead          -> 3 failed | 428 passed
```

Validation after the changes (portable Node v26.15.1, from `C:\`):

```
npx tsc -p tsconfig.json --noEmit     -> exit 0
npx vitest run                        -> Test Files 21 passed (21) | Tests 431 passed (431)
M1 suites only (golden, synthetic, contract, lint, dev-server, engine unit, adapters) -> 13 files, 339 passed
npm run corpus:validate               -> 2 orders, 2 provenance supplements, 0 errors, 0 warnings
Engine coverage (stmts/branch/funcs/lines): 99.28 / 96.23 / 100 / 100   (M1 recorded: 99.2 / 95.87 / 100 / 100)
  extract-rules 100 / 94.76 / 100 / 100 (M1 94.26 branch) · normalize 99.37 / 96.84 / 100 / 100 (M1 95.18)
  ground 100 / 98.41 (unchanged) · verify 98.79 / 96.22 (unchanged)
All files: 92.56 / 88.99 / 90.9 / 94.58 (M1 recorded 91.6 / 88.18 / 89.13 / 93.64)
```

Calibration run on the owner's two circulars (local, `eng+hin`; samples stay git-ignored):

| | circular1.png | circular2.jpg |
|---|---|---|
| OCR read correctly | Letterhead office, title, body text, `12`, signature office, copy list | Body text, all printed digits (`8`, `9`, `12`, `11`, `13`, `2024`), signature office, copy list |
| OCR lost | Handwritten पत्रांक/दिनांक; colon of `09:30` | Letterhead banner; handwritten पत्रांक/दिनांक; separators in `10:00`, `03:00`, `13.01.2024`; `तेरह` → `तिरह` |
| Issuer | DM_LUCKNOW (letterhead line, agrees with signature) | DM_LUCKNOW (signature line; copy-list BSA/DIOS excluded; was BSA_LUCKNOW) |
| Instructions | 1: REVISED_TIMING, classes 0–12, ALL, AFTER 09:30 (matches corpus Fixture A's clause) | 1: CLOSED, classes AMBIGUOUS {0–8 or 1–8}, GOVERNMENT + PRIVATE_RECOGNISED, end date unknown; 2: REVISED_TIMING, classes 9–12, AT 10:00 to AT 15:00, categories unknown |
| Kept out | — | Named-school permission (item 5 of the copy list) |
| Unknown | Issue date, order number | Issue date, order number, effective dates |
| Verdict and why | REVIEW_REQUIRED, `REVIEW_MISSING_ISSUE_DATE`: the engine needs the issue date to anchor the order, and a handwritten date is not inferred | REVIEW_REQUIRED, `REVIEW_MISSING_ISSUE_DATE` for the same reason (the order is also not in the corpus, and its class range is AMBIGUOUS) |

Two documents are not a calibration: thresholds stay provisional and nothing here shows the extractor or OCR is calibrated.

### M3 review follow-ups (19 Dec 2026)

Details: [docs/M3_REVIEW_FOLLOWUPS.md](docs/M3_REVIEW_FOLLOWUPS.md).

- **Sample identity:** `circular2.jpg` (DM Lucknow, 10-01-2024, handwritten ref. `20/ओ0एस0डी0/2024`) is **not** Fixture B (BSA Lucknow, `7544/2022-23`, 01-01-2023). It is in no corpus record. `circular1.png` is Fixture A's order by content; byte identity is unproven (an image, not the PDF; no fixture hash recorded). No fixture fact changed. Fixture B's "dm-order" listing slug: resolved by the owner, who confirmed from the original PDF's letterhead and signature that the issuer is the BSA Lucknow; Fixture B is unchanged, and a URL slug is never issuer evidence.
- **Real-sample test:** `circular2.jpg` is now verified against an empty index, so it is never compared with Fixture B.
- **District provenance (rule change):** web addresses and e-mails are no longer district evidence; the span is the whole word. `district.test.ts`: before the fix 7 failed | 1 passed; after, 9 passed (one AMBIGUOUS guard added for coverage). Mutation "web addresses not masked" -> 6 failed | 434 passed. On the real samples the district now comes from the order text (`लखनऊ` on the letterhead or signature line), no longer from `www.lucknow.nic.in`.
- **Engine version:** `engine-1.0.0` → `engine-1.1.0`. BACKEND 6.1 requires a bump for any rule change; the M3 extractor commit had not done it.
- **Jurisdiction (owner decision, rule change, `engine-1.2.0`):** the district is read from the letterhead, operative text and signature lines; the distribution list (except signature lines) and addressed offices are masked. Two districts remaining stay `AMBIGUOUS` (review). Tests first: 7 new extractor cases and 1 end-to-end case failed before the change; 2 guards and 1 end-to-end AMBIGUOUS case pass before and after. Mutations: copy list not masked -> 7 failed; addressed offices not masked -> 1 failed; signature lines in the list masked -> 1 failed.
- **Exceptions (owner-approved C12, additive contract, `engine-1.3.0`):**
  - Optional `ExtractedDocument.exceptions` with kinds `NAMED_SCHOOL_PERMISSION`, `CATEGORY_UNCHANGED` and `NOT_COVERED`.
  - Each exception keeps its exact text, holder, scope, conditions, page, `lineIds` and whether it is in the distribution list.
  - The field is in the shared zod schema, so G-4 keeps it.
  - New rule E-1, evaluated only when the outcome would be MATCH:
    - an exception whose own confidently read dates, classes or (closed, non-named-school) categories exclude the selection leaves MATCH unchanged;
    - any other exception gives `REVIEW_REQUIRED` with the new reason code `REVIEW_EXCEPTION_UNRESOLVED`.
  - An exception never yields CONFLICT, SUPERSEDED or NOT_APPLICABLE.
  - `parishadiya` was added to the government words.
  - Tests first: 16 of the first 22 new cases failed before; the 6 that passed were guards or verdict-unchanged cases. 28 cases now (6 added for mutation and coverage gaps).
  - Mutations, all caught:
    - every exception resolved: 6 failed;
    - E-1 never reviews: 6 failed;
    - OCR confidence ignored: 1 failed;
    - named school resolved by category: 1 failed;
    - open-ended wording ignored: 1 failed;
    - exception sentences also instructions: 2 failed;
    - extra dates ignored: 1 failed.
  - Compatibility notes are in M3_REVIEW_FOLLOWUPS §3.
- **Third real sample, `new_circular2.jpg`** (owner-supplied; local copy in the git-ignored `scripts/bench-ocr/samples/real/`, SHA-256 `196eccc3…4b5954`):
  - What it is: a divisional Basic Education office letter (6th division, Lucknow, handwritten date 29-05-2023) on merging primary and upper-primary schools. It is not a closure or timing order.
  - OCR mean confidence 87.4.
  - Engine result, against both the corpus index and an empty index: REVIEW_REQUIRED (`REVIEW_MISSING_AUTHORITY`). The divisional office is not a known issuer, and the district BSA named only in the copy list was not taken as the issuer.
  - Handwritten date: OCR misread `29-05-2023` as `29-05-2022` at line confidence 64, which is above the provisional field minimum. The extractor left the date `ABSENT`, because `दिनॉक` is not an issue-date label and the line is outside the header window.
  - Extractor findings:
    - a false REVISED_TIMING instruction for classes 1–8 (keyword `संचालित`);
    - "षष्ठ मण्डल, लखनऊ" (a division) read as district Lucknow.
  - The local real-sample test now covers it, asserting no issuer, no issue date and no definite verdict.
- **M3 closeout (owner decision, `engine-1.4.0`):**
  - `संचालित` is no longer a timing keyword by itself. A stated time still makes the sentence a timing instruction, and "ऑनलाइन संचालित" is now the online instruction rather than AMBIGUOUS.
  - A city named as a division's headquarters ("षष्ठ मण्डल, लखनऊ", "लखनऊ मण्डल", "Lucknow Division") does not establish the district.
  - Word boundaries in the new rules no longer treat the danda `।` as a letter. "षष्ठ मण्डल, लखनऊ।" failed this way on the real letter before the fix.
  - Tests first: 9 new cases failed before (5 division, 1 division with district, 3 `संचालित`); the guards passed before and after. Real-sample test: `new_circular2.jpg` now has district `ABSENT` and no readable instruction type.
  - `tests/m3/assets/*.jpg|*.jpeg` are git-ignored. The owner's original `new_circular2.jpg` there is kept, untouched; the identical calibration copy (same SHA-256) stays in `scripts/bench-ocr/samples/real/`.
- **Review provenance:** the `OCR_EXTRACTED` / `USER_ENTERED` / `SOURCE_VERIFIED` distinction is kept as a requirement. All extracted data, exceptions included, is OCR-extracted, and no user-entry path exists yet.
- **Still proposals, not implemented (at M3):** the human-review workflow (M3_REVIEW_FOLLOWUPS §2; implemented in M4, see above) and the calibration plan (≥ 30 documents, held-out set, zero false definite verdicts).

Validation after these changes:

```
npx tsc -p tsconfig.json --noEmit     -> exit 0
npx vitest run                        -> Test Files 24 passed (24) | Tests 481 passed (481)   (three real samples present locally)
npm run corpus:validate               -> 2 orders, 2 provenance supplements, 0 errors, 0 warnings
Engine coverage (stmts/branch/funcs/lines): 99.26 / 96.4 / 100 / 100   (M1 recorded: 99.2 / 95.87 / 100 / 100)
```

### Not done / limitations

- Calibration (M3-7) of `OCR_MEAN_MIN_TESSERACT` / `OCR_FIELD_MIN_TESSERACT`: two real samples are not enough; thresholds stay provisional.
- Handwritten reference numbers and dates are never read, so real orders like the two samples end in REVIEW until a reviewer or a typed copy supplies them.
- Exceptions:
  - Only three wordings are recognised: a one-school permission; a category with `यथावत`/`remain unchanged`; a category with `लागू नहीं`/`shall not apply`. circular2's council-school vacation sentence is not recognised.
  - Curated `ClauseException`s are not matched with upload exceptions (R-7 stays informational).
  - A `दिनांक`-labelled date inside an exception sentence still counts as an issue-date candidate, which can make the issue date AMBIGUOUS (review).
- Division-level jurisdiction is not modelled: a division's city is ignored, so a division-wide letter has an unknown (`ABSENT`) district.
- Dates written without separators (`13012024`) are not parsed; spelled-out Hindi numbers (`तेरह`) are not parsed.
- An addressee other than the three known office titles is not recognised as addressed, so a district in it still counts (at worst `AMBIGUOUS`, review).
- "Classes I to VIII" in a sans-serif font is read as "Classes | to VIII"; not corrected (evidence is never rewritten).
- Browser side (PDF.js render, upload set) and the worker handler: M4/M5.
- tesseract.js returns no worker handle until start-up finishes, so a start-up that hangs cannot be terminated, only abandoned after the timeout.
- Vitest 5.1.2 still fails every file when run from a lowercase `c:\` working directory (pre-existing).

---

## Preparation for local-first work (branch `prep-local-first`)

Date: 2026-12-19 (IST). Owner decision: **NO-GO for M2 as documented; local-first order** (ROADMAP §3.1): T1 safety guard → local tooling → M3 → M4 (local) → M5 (local) → M2 infrastructure and one owner-run deployment. No M3 feature work has started.

### T1: fail-closed AWS guard (approved)

| Change | Where |
|---|---|
| `ADAPTERS` defaults to `memory` (was `aws`). The SAM template must set `aws` explicitly; inside Lambda a missing value falls to `memory`, which is already refused | `services/api/src/config.ts` |
| `ADAPTERS=aws` outside Lambda is refused unless the owner deliberately sets `KSH_ALLOW_LIVE_AWS=1` (exact value). Tests never set it | `services/api/src/config.ts` |
| AWS SDK clients are built only in `adapters/aws/clients.ts`, which repeats the check (`LiveAwsRefused`); a static test rejects `new …Client(` anywhere else in application code | `services/api/src/adapters/aws/clients.ts` |
| Every Vitest worker preloads `tests/setup/preload.mjs` (`execArgv --import`): AWS credential/profile variables removed, `AWS_CONFIG_FILE`/`AWS_SHARED_CREDENTIALS_FILE` pointed at a missing path (so the `aws login` profile is invisible), `AWS_EC2_METADATA_DISABLED=true`, and a socket tripwire that refuses any connection to `*.amazonaws.com`, `*.api.aws`, `*.aws.amazon.com` or metadata addresses before DNS. An attempt that no test declared fails the run as an unhandled error | `tests/setup/tripwire.mjs`, `preload.mjs`, `vitest.config.ts` |
| 14 tests | `tests/safety/no-live-aws.test.ts` |

Engine code, verdict rules, schemas and API contracts are unchanged. The positive opt-in path (`KSH_ALLOW_LIVE_AWS=1`) is deliberately **not exercised** by any test.

**Mutation checks** (each applied, run, reverted; `cmp` confirmed the files restored):

```
M1 remove the ADAPTERS=aws-outside-Lambda rule      -> 2 failed | 13 passed
M2 default ADAPTERS back to 'aws'                   -> 3 failed | 12 passed
M3 remove the client-construction guard             -> 1 failed | 14 passed
M4 preload does not install the tripwire            -> 3 failed | 11 passed
M5 preload does not scrub the environment           -> 2 failed | 12 passed   (run with AWS_PROFILE=default)
M6 a test opens an undeclared AWS connection and    -> "Unintended live AWS network request during local tests:
   swallows the socket error                            sts.amazonaws.com" unhandled error, exit 1
restored                                             -> 14 passed, exit 0
```

(M1-M3 were measured with 15 safety tests, before one test was removed: it connected to the IP literal 169.254.169.254, which cannot be pinned to localhost if the tripwire were missing. Metadata addresses remain covered by the host check and `AWS_EC2_METADATA_DISABLED`.) In every mutation run the AWS-bound test connections were pinned to localhost or used a non-existent region, so even an unguarded run sent nothing to AWS.

**Windows note (existing issue, not caused by T1).** Vitest 5.1.2 fails every test file ("Cannot read properties of undefined (reading 'config')") when started from a working directory spelled with a lower-case drive letter (`c:\...`, as some VS Code terminals report). Unchanged `main` fails the same way from `c:\` and passes from `C:\`. Run tests from `C:\...` (e.g. `cd C:/Users/.../kal-school-hai` in Git Bash). All results below were run from `C:\`.

### Validation (Node v26.15.1 / npm 11.21.3, from `C:\`)

```
 Test Files  14 passed (14)
      Tests  342 passed (342)
vitest_exit=0 tsc_exit=0
2 orders, 2 provenance supplements, 0 errors, 0 warnings   (corpus:validate --stage prod)
corpus_exit=0
```

342 = the 327 M1 tests (per-file counts unchanged) + 1 new forbidden-claims scan (it checks each source file, now including `clients.ts`) + 14 T1 safety tests. 0 skipped. All M1 accepted exceptions below remain open and unchanged.

### Local toolchain (approved installs; versions in `docs/evidence/toolchain.txt`)

| Tool | Version | How |
|---|---|---|
| Node (project validation) | **v26.15.1** / npm 11.21.3 | Official portable zip, SHA-256 matched `SHASUMS256.txt`; kept in a user folder outside PATH and put first on PATH per command. System Node v22.14.0 unchanged (the owner chooses whether to make 26 the default) |
| SAM CLI | **1.175.0** | Installed by the owner with `pip install --user aws-sam-cli` (the GitHub MSI download ran at ~45 KB/s). Not on PATH; run with `SAM_CLI_TELEMETRY=0` |
| cfn-lint | **1.64.0** (isolated venv) | The pinned version. aws-sam-cli pins its own cfn-lint, so the user-site copy is 1.58.0 and `sam validate --lint` uses that |
| Docker | 29.5.3 | Unchanged |

`sam validate --lint`, `cfn-lint … --regions ap-south-1` and `sam build`: **not run**, because no `template.yaml` exists until M2. **Environment issue (outside this project):** the pip install downgraded the shared Python package `watchdog` to 4.0.2, which conflicts with another tool installed on this machine. Recorded only; no further global Python changes were made.

### AWS interaction log

| When | What | Who | Result |
|---|---|---|---|
| 19 Dec, before the local-only rule, at the owner's request | `aws --version`; `aws sts get-caller-identity`; `aws configure get region`; `aws freetier get-account-plan-state`; two `aws agent-toolkit list-available-skills` attempts | agent | Read-only. Signed in with `aws login`; configured region `ap-south-1`; account plan **FREE** with credits. The toolkit listing failed (us-east-1 only; TLS reset). Account identifiers are not recorded here |
| Since the local-only rule (this branch) | none | — | No AWS CLI, SDK, MCP or toolkit calls; no resources created, changed or deleted |

**AWS Free-plan support for the services in the design is not verified.** M0 and M0.5 were **not completed** (ROADMAP §2 status note); the `nodejs26.x` label (PRE-08) moves to the first owner-run deployment.

### Documentation corrections (owner-approved)

- ROADMAP §2 status note (M0/M0.5 not done; benchmark JSON is synthetic), §3 M2 row split into **M2-local** and **M2-live**, `/ready` + `index-status` handlers and the deployed Tesseract smoke moved to M4, AWS-01 to M5, the reporting rule (skipped ≠ passed), new §3.1 revised execution order, addendum smoke split.
- TESTING §4 (T1 safety net), §8 CS-05 (budget removed from the template assertion), §12 rows M2-M5, §12b smoke split and SKIPPED rule, §12c status (not passed).
- INFRA §1: prerequisites renamed `PRE-01`..`PRE-12` (references updated in ROADMAP, AUDIT, COST, MASTER, TECHNOLOGY_DECISIONS); PRE-09 moved to the M4 exit.
- TECHNOLOGY_DECISIONS TD-19: the owner's OCR decision restated (embedded PDF text where usable, else `tesseract.js` `hin+eng`), and the PDF native-text design recorded as **PENDING USER APPROVAL**; upload contract and `OcrProviderId` unchanged.
- AUDIT §2.4 pricing-command review note, §5.2 T-16, §6 milestone split, §9a decision 6. BACKEND §8 `ADAPTERS` default and `KSH_ALLOW_LIVE_AWS`. MASTER §6 pointer to the revised order.
- Not changed on purpose: `docs/CLAUDE_CODE_START_PROMPT.md` (the original brief, kept as written; its `aws sso login` wording is superseded by `aws login`), the MASTER §10 `cdk bootstrap` remark (stale, harmless; not in the approved list).

---

## M1: scaffold + shared + engine + fixtures + golden tests (branch `m1-engine`)

Date: 2026-12-19 (IST). Status: **M1 passed. Merged to `main` and tagged `m1-pass` with owner approval, and pushed to GitHub.** M2 has not been started.

### Merge, tag and push (owner-approved)

| Item | Value |
|---|---|
| Validated branch head | `m1-engine` = `c8024309ef1d2ac42a95d66c4cde84613f897069` (checked before merging) |
| Pre-merge state | Working tree clean. `git fetch`: the remote `origin` (`github.com/LegendCK/kal-school-hai`) was **empty** (no branches, no tags), and there was no local `main`: the first commit had been made directly on `m1-engine`. With owner approval, `main` was created at `d82d74b` (the specification-docs commit, before any M1 code), then merged |
| Merge | `git merge --no-ff m1-engine` → merge commit **`7af04aaa57d7d43f2630176bd1ca037d98694798`** (parents `d82d74b`, `c802430`). No history rewritten. The merge tree equals `c802430`'s tree (`e1c41ac…`) |
| Tag | Annotated `m1-pass` (tag object `c32dd49d918f8fd0515e5105f03208c82227a9bb`) → `7af04aa` |
| Push | `git push origin main` (`[new branch]`) and `git push origin m1-pass` (`[new tag]`). No force. `m1-engine` itself was not pushed |
| Remote check (`git ls-remote origin`) | `refs/heads/main` = `7af04aa…`; `refs/tags/m1-pass` = `c32dd49…`, `^{}` = `7af04aa…`; remote `HEAD` = `main` |
| Secrets check before the first push | Every tracked file in all history, and every commit message, scanned for keys, private keys, tokens and email addresses: no matches. No `.env`, credentials, `node_modules`, `.aws-sam` or `samples/real` paths are tracked |

Validation of merged `main`: a fresh clone of `7af04aa`, Node v26.15.1 / npm 11.21.3:

```
commit: 7af04aaa57d7d43f2630176bd1ca037d98694798
 Test Files  13 passed (13)
      Tests  327 passed (327)
All files          |    99.2 |    95.87 |     100 |     100 |   (engine: stmts | branch | funcs | lines)
2 orders, 2 provenance supplements, 0 errors, 0 warnings
npm_ci_exit=0 vitest_exit=0 tsc_exit=0 corpus_exit=0
```

This status update is a follow-up docs commit on `main` after the tag; `m1-pass` stays on the merge commit.

### Toolchain on this machine (recorded, not assumed)

| Tool | Version found | Note |
|---|---|---|
| node (validation) | **v26.15.1** | Official portable Windows x64 build from nodejs.org, SHA-256 checked against `SHASUMS256.txt` ("OK"), used only for the clean-clone run below (TD-17: Node 26 locally) |
| npm (with Node 26) | 11.21.3 | |
| node (system) | v22.14.0 | System install; also passes the same clean-clone run (baseline) |
| npm (system) | 10.9.2 | |
| typescript | 6.0.3 | |
| vitest | 5.1.2 | |
| sam | **not installed** | Needed for M2 |
| aws CLI | **not installed** | Needed for M0.5 / M2 |
| docker | 29.5.3 | Not used yet |

### Final validation: fresh clone of `fe036eb`, Node v26.15.1

Script: clone the branch into an empty folder, put Node 26 first on `PATH`, then run `npm ci`, `npx vitest run`, `npx tsc -p tsconfig.json`, engine coverage and `npm run corpus:validate -- --stage prod`.

```
node: v26.15.1  npm: 11.21.3
commit: fe036eb254b09922b8b431c4fc271cce4af078b4
--- npx vitest run
 Test Files  13 passed (13)
      Tests  327 passed (327)
--- engine coverage
All files          |    99.2 |    95.87 |     100 |     100 |
Branches     : 95.87% ( 743/775 )
Functions    : 100% ( 167/167 )
Lines        : 100% ( 786/786 )
--- corpus:validate --stage prod
  ELIGIBLE   lko-bsa-20230101-timing-01
  ELIGIBLE   lko-dm-20261217-timing-01
2 orders, 2 provenance supplements, 0 errors, 0 warnings
npm_ci_exit=0 vitest_exit=0 tsc_exit=0 corpus_exit=0
```

The same script on Node v22.14.0 / npm 10.9.2 (same commit) gave the same results: `327 passed`, all exits 0.

**Node 26 compatibility: no issue found, so the Node 24 fallback was not needed.** One note: npm 11 does not run dependency install scripts unless they are allowed, and it skipped `esbuild@0.28.2 (postinstall: node install.js)` (`npm install-scripts ls`). Nothing depends on that postinstall: esbuild's Windows binary ships in the optional `@esbuild/win32-x64` package, and `tsx` (which runs on esbuild) ran `corpus:validate` successfully in the Node 26 clone. No `allowScripts` change was made.

Tests per file at `fe036eb` (0 failures):

```
 59 packages/engine/src/normalize/normalize.test.ts      N-1..N-10, impossible dates in every written form
 20 packages/engine/src/extract-rules/extract.test.ts    issue/effective/cited dates, authority, numbers, supersession refs
 27 packages/engine/src/ground/ground.test.ts            G-Q1..G-Q3, merge rules, provenance of grounded fields
 13 services/api/src/adapters/adapters.test.ts           CS-01..CS-03, P-10, adapters, worker request id
 34 tests/contract/contract.test.ts                      K-01, K-02, K-06
  4 tests/dev-server/dev-server.test.ts                  handler smoke over real HTTP (MASTER 6 step 5)
 13 tests/golden/extractor.test.ts                       reconstructed text -> extract -> verify; G-2/G-3; SEC-01
 31 tests/golden/index-side.test.ts                      TESTING 5.2
 13 tests/golden/provenance.test.ts                      P-01..P-08 (strict P-06), corpus validator
 38 tests/golden/rules.test.ts                           per-rule cases, relations, scope windows, properties
 21 tests/golden/upload-side.test.ts                     TESTING 5.3, all 21 cases
 16 tests/lint/boundaries.test.ts                        import boundaries, K-09, no region literals
 38 tests/lint/forbidden-claims.test.ts                  forbidden-claims lint on source and engine output
```

### Coverage (v8), before and after the remediation

Engine only: `npx vitest run --coverage --coverage.include='packages/engine/src/**' --coverage.exclude='**/*.test.ts'`

| Module | Before (stmts / branch / funcs / lines) | After |
|---|---|---|
| **Engine overall** | 92.23 / 84.44 / 92.4 / 94.8 | **99.2 / 95.87 / 100 / 100** |
| extract-rules | 87.5 / 70.79 / 84 / 91.3 | 100 / 94.26 / 100 / 100 |
| **ground** | 66.19 / 50.94 / 88.88 / 67.3 | **100 / 98.41 / 100 / 100** |
| normalize | 91.26 / 83.13 / 86.36 / 95.36 | 99.25 / 95.18 / 100 / 100 |
| verify (index + governing) | 97.51 / 92.43 / 100 / 98.98 (index) | 98.79 / 96.22 / 100 / 100 (governing.ts: 100 / 100 / 100 / 100) |

The TESTING 3 target (engine line **and** branch ≥ 95%) is met overall. Grounding is at 98.41% branches. Verification is at or above its previous level on every metric. The extract-rules module is at 94.26% branches on its own; its 7 remaining branches are defensive fallbacks (`?? null` on lines with no page, empty trimmed quotes). No coverage threshold is enforced in config yet ("enforced after M1").

All files (`npx vitest run --coverage`): 91.6 / 88.18 / 89.13 / 93.64. The gap is in the AWS/memory adapters and the OCR factory, which are M3 scope.

### Remediation pass (requested before merge): what changed and why

The new tests found four real defects. Each fix has a test that failed before it.

| Commit | Change |
|---|---|
| `445d912` fix(ground) | The orderNumber re-parser returned the trimmed quote. Labelled quotes ("Letter No. …") therefore never reproduced the value, and partial numbers were not rejected. It now uses `parseOrderNumber` (FULL → normalised; PARTIAL or elided → null, N-10). Adds 27 grounding tests |
| `cbb96db` fix(extract) | When OCR ran the header into the body without a full stop, the issue date was dropped (a class phrase in the merged sentence), replaced by a cited earlier letter's date, or reported as the cited date of a cancellation. Dates are now classed from the words on their own OCR line: effective (range, from/till/w.e.f.) or cited (a reference or cancellation word nearby). Supersession references take the number and date nearest the cancellation word and never the order's own issue date |
| `8774105` fix(verify) | **R-3 overclaim.** With school type `NOT_SURE` and a successor covering only some categories, the engine answered SUPERSEDED. R-3 requires an acting clause applicable to the query (BACKEND 6.7 "scope ∩ actingClauseScope"), so it now returns `REVIEW_SCHOOL_TYPE_NEEDED` (G-10). With the type given, the answer stays definite (GOVERNMENT → SUPERSEDED, AIDED → MATCH) |
| `4251d5d` feat(corpus) | P-06 provenance supplements (below) |
| `fe036eb` feat(api) | dev-server skeleton (below) |

### P-06 provenance: resolution

**Finding.** P-06 requires `provenance[]` to cover every material field present. The material fields are the C-rule fields, `DIFF_FIELDS`. Fixture B's list omitted `classRange`, `schoolCategories`, `instructionType`, `issueDate` and `issuerAuthority`. Fixture A's list omitted `schoolCategories`, `instructionType` and `issuerAuthority`. The original PDFs are not in the repository and were not downloaded (start prompt).

**Resolution, without editing the fixtures.**

- `corpus/provenance/<orderId>.json` (schema `ProvenanceSupplement` in `@ksh/shared`) traces each missing field. Every citation is text that must appear verbatim in a committed file: the owner's brief (`CLAUDE_CODE_START_PROMPT.md` rule 1, `MASTER_IMPLEMENTATION_PLAN.md` section 4, `DATABASE_SCHEMA.md` 8.1b "Reading"), or the wording the fixture itself transcribed (`issuingOfficeText`, `schoolScopeWording`).
- The test re-derives every recorded value from its citations with the engine's own parsers. For example, "classes 1 to 8, aided and recognised schools" → `{lo:1, hi:8}` and `[AIDED, PRIVATE_RECOGNISED]`. A citation may say nothing about a field but may never point to a different value.
- Fixture B's class range is therefore traced to three independent owner statements.
- The P-06 test is now strict: every material field must be covered by fixture provenance or a traced supplement entry.
  - An `UNKNOWN` entry needs a written limitation, and the set of UNKNOWN fields is pinned (currently empty), so nothing can be downgraded silently.
  - The supplement may not restate a fixture entry.
  - Both fixtures are now also checked to deep-equal the JSON blocks of DATABASE_SCHEMA 8.1/8.1b.
- Checked against mutations: removing B's `classRange` entry fails ("classRange has no provenance"); changing a quote fails ("quote in … to contain").
- `corpus:validate` also validates the supplements: schema, matching order, citations present; UNKNOWN entries are reported as warnings.

**Limitations (recorded in each supplement file).** No verbatim quote from the original PDF is held (`clauses[0].sourceQuote` is `null`), and `sourceDocumentChecked` is `false`: the values trace to the owner's pre-verified brief, not to the PDF text. The `aided and recognised` → `AIDED + PRIVATE_RECOGNISED` mapping remains a curator reading (UA-7).

### Dev-server skeleton

**Is it an M1 exit requirement?** ROADMAP M1 lists it under *Delivers*, and MASTER 6 step 5 gates `scripts/dev-server.ts` on "handler smoke". The TESTING 12 M1 exit row does not mention it. Because it is a stated M1 deliverable, it was built rather than deferred:

- **`scripts/dev-server.ts`** (`npm run dev:server`):
  - Binds 127.0.0.1 only.
  - Forces `ADAPTERS=memory` and `OCR_PROVIDER=fixture`, so no AWS or paid provider can be reached. The config guard still refuses memory adapters under `AWS_EXECUTION_ENV`.
  - Loads `corpus/orders` (zod-checked) into the in-memory order repository.
  - Serves `GET /v1/health` through the transport-neutral handler `services/api/src/handlers/health.ts`.
  - Every response carries `X-Request-Id`; unknown routes get the API 1 error envelope.
- **Smoke test** (`tests/dev-server/dev-server.test.ts`, 4 tests, real HTTP on a random port).
- **Manual run:**

  ```
  $ npm run dev:server -- --port 8799
  dev server on http://127.0.0.1:8799 (memory adapters, 2 corpus orders loaded)
  $ curl -i http://127.0.0.1:8799/v1/health
  HTTP/1.1 200 OK
  x-request-id: 55cf58ed-804c-4fb5-88a6-6ba029b09c8b
  {"status":"ok","engineVersion":"engine-1.0.0","deployment":{"region":null,"runtime":"node-v22.14.0","adapters":"memory","stage":"dev","requestId":"55cf58ed-…"}}
  ```

The other `/v1/*` routes arrive with the API handlers in M3/M4. This is the skeleton only.

### TESTING_STRATEGY 12, row M1

| Gate | Status | Evidence |
|---|---|---|
| Shared + engine unit and property tests | ✅ | normalize, extract, ground, rules (4 fast-check properties) |
| All of 5.2 | ✅ except FX-T03, FX-H02 (accepted deferral) | index-side.test.ts |
| All of 5.3 | ✅ | upload-side.test.ts, 21/21 |
| P-01..P-08 | ✅ **P-06 now strict** | provenance.test.ts, 13 tests |
| K-01, K-06 | ✅ (K-02 too) | contract.test.ts |
| CS-01, CS-02 | ✅ (CS-03 too) | adapters.test.ts |
| Coverage target (ROADMAP M1 exit) | ✅ engine 100% lines, 95.87% branches | coverage table above |
| dev-server skeleton (ROADMAP M1 deliverable) | ✅ | dev-server.test.ts, manual run above |

### Accepted exceptions (remaining after the remediation)

1. **FX-T03 and FX-H02 are deferred to M4/M5.**
   - FX-T03 checks *rendered UI copy* ("after 09:30"), which needs the frontend (M5).
   - FX-H02 checks `GET /v1/orders/{B}` returning `inForceToday=false`, which needs the order API handler (M4).
   - Neither can be tested honestly before those milestones exist. The engine behaviour they rely on is covered: FX-T01/T02 for AFTER vs AT, FX-H01 for B's expiry.
2. **ESLint is not configured** (10.17.0 and typescript-eslint 8.76.0 are installed).
   - Boundary rules are enforced by `tests/lint/boundaries.test.ts` instead: engine/shared import no AWS SDK, React or Node built-ins; shared does not import engine; `process.env` appears only in config; no region literals.
   - Checked against mutations: planting `import … from 'node:fs'` in `verify/governing.ts` and `'ap-south-1'` in an API file made both tests fail, and reverting restored 54/54 lint tests.
   - ESLint configuration is planned with M3.
3. **P-06 limitation:** no verbatim PDF quote; `sourceDocumentChecked=false` (see above).
4. **Coverage is not enforced as a threshold** in `vitest.config.ts` until after M1 (TESTING 3).
5. **The `process` Lambda handler does not exist yet** (rule 8 storage contract only); `TesseractProvider` is not implemented (M3).

### Deviations and interpretations (code vs. docs)

Fixtures A and B were copied verbatim by a script from DATABASE_SCHEMA 8.1/8.1b and were **not** modified. A test now pins them to those blocks.

1. **G-5c vs G-5d ordering.** G-5c counts an instruction whose type or class range is AMBIGUOUS as present, so G-5d reports `REVIEW_AMBIGUOUS_FIELD` (e.g. V-B08 "up to Class 8"). The verdict is REVIEW_REQUIRED either way.
2. **G-5d also covers `schoolCategories`** (conservative: REVIEW_REQUIRED).
3. **R-3 shadows only target clauses in force on the date** (FX-R02; consistent with R-4 and DATABASE 4.4.5). **R-3 also requires the acting clause to be known to apply**: with `NOT_SURE` and a successor covering only some categories, the result is G-10 (fix `8774105`).
4. **Time ranges.** "10:00 बजे से 2:00 बजे तक" / "from 10:00 to 2:00 PM" → `{AT}`/`{AT}`, matching Fixture B. Needs native-speaker review (UA-8).
5. **P-06** is resolved by traced supplements (see above). It is no longer a weakened check.
6. **Two-person rule:** `OWNER_PREVERIFIED_FIXTURE` stands in for a second reviewer on the fixtures only (TD-15).
7. **`Source.retrievedAt/retrievedBy` are nullable** (the fixtures have `null`).
8. **`OfficialOrder` carries `status`, `evidenceTier`, `synthetic`, `fixtureId`**, as the fixture JSON does.
9. **`verify()` input:** all four providers; the optional `alnumRatio`, `secondPassAgrees`, `dropped`, `now`, `aiExpected/aiUsed`. An invalid query throws (caller bug); data problems never throw.
10. **Open-ended / assumed-start warnings** apply to matched and governing clauses (FX-M01).
11. **AMBIGUOUS fields need ≥ 1 candidate.**
12. **`@aws-sdk/util-dynamodb` is pinned to 3.996.11** (not released on 3.1194.x; it is the version lib-dynamodb 3.1194.0 depends on).
13. **Extractor date windows stay on the date's own OCR line.** A reference that spans a line break is then missed and the date stays labelled; at worst the issue date becomes AMBIGUOUS (REVIEW_REQUIRED), never a confident wrong value.

### Not done / deferred (honest list)

- ESLint configuration (M3; boundary rules are enforced by Vitest meanwhile).
- FX-T03 (M5), FX-H02 (M4).
- Hindi forbidden-claims list `tests/lint/forbidden.hi.json` (needs native review, M6).
- `TesseractProvider` (M3), the remaining dev-server routes and API handlers (M3/M4).
- `pdf-lib`, Powertools, S3 adapters, handlers, SAM template: M2–M4.

### Not verified (needs AWS or the user)

- **M0.5 (owner-run, superseded by the local-first order):** the AWS CLI is now installed (2.44.5) and the owner signs in with `aws login` (not `aws sso login`). The region check and the `nodejs26.x` label are recorded at the first owner-run `dev` deployment. Nothing has been created in AWS.
- **M0.5b (needs you):** put the two real Lucknow PDFs in `scripts/bench-ocr/samples/real/` with a `truth.json`. That folder is git-ignored and will not be committed.
- `sam validate`, `sam build`: no `template.yaml` exists yet (M2). See *Local toolchain* above for the installed versions.

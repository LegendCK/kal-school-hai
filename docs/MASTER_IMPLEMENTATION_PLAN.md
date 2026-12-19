# MASTER_IMPLEMENTATION_PLAN.md — Kal School Hai?

> Entry point for the whole blueprint. Planning only: **no application code, migrations or AWS resources have been created.** The repository inspected at the start was empty and not under git.

## 1. The product in one paragraph

A parent uploads a photo or one-page PDF of a school circular, picks a class, school type and date, and learns how it compares with **saved copies** of official Lucknow orders: `MATCH`, `CONFLICT`, `SUPERSEDED`, `UNVERIFIED`, `REVIEW_REQUIRED` (plus `NOT_APPLICABLE`). It never says a document is fake, never says a school is open because nothing was found, and never implies real-time government verification. Verdicts come only from a deterministic engine; AI, if enabled at all, only locates quoted text.

## 2. Document map

| Document | Purpose | Key sections |
|---|---|---|
| [TECHNOLOGY_DECISIONS.md](TECHNOLOGY_DECISIONS.md) | Every choice, version pins, rejected options, unverified facts | TD-01..TD-21; §9 |
| [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) | Diagrams, components, error handling, assumptions | §3 diagrams, A-1..A-8 |
| [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) | Tables, items, value types, **fixtures A and B**, access patterns | §4, §8.1, §8.1b |
| [API_SPECIFICATION.md](API_SPECIFICATION.md) + [openapi/openapi.yaml](openapi/openapi.yaml) | 20 operations, errors, limits | §9 is generated from the YAML |
| [BACKEND_SPECIFICATION.md](BACKEND_SPECIFICATION.md) | Modules, OCR providers, extraction, **rule catalogue** (G, S, A, C, R, T, U), config | §4, §6, §6.9 |
| [FRONTEND_SPECIFICATION.md](FRONTEND_SPECIFICATION.md) | Routes, journeys J-1..J-10, components, copy, accessibility, fixture display rules | §2, §12 |
| [INFRASTRUCTURE_DEPLOYMENT.md](INFRASTRUCTURE_DEPLOYMENT.md) | SAM resources, IAM, deployment, alarms, rollback | §1, §3, §5, §9 |
| [TESTING_STRATEGY.md](TESTING_STRATEGY.md) | Test pyramid, **fixture matrix**, contract, cost, security tests | §5, §8, §12 |
| [COST_AND_SECURITY.md](COST_AND_SECURITY.md) | Service classification, **limits**, threat model, cost estimate | §2, §3, §4, §5 |
| [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) | Milestones M0..M8, cut order, submission checklist | §2, §3 |
| [M3_0_PDF_PAGE_DESIGN.md](M3_0_PDF_PAGE_DESIGN.md) | Multi-page PDF reading: text layer per page, Tesseract for the rest, whole-document limits, affected contracts | §2–§6 |
| [M3_REVIEW_FOLLOWUPS.md](M3_REVIEW_FOLLOWUPS.md) | Real samples vs corpus fixtures, human-review proposal, exceptions-field proposal (C12), district provenance, calibration plan | §1–§5 |
| [AWS_COMPLIANCE_AUDIT.md](AWS_COMPLIANCE_AUDIT.md) | Winter Hacks "Build with AWS" audit: verdicts, **region comparison**, request flows, tasks T-01..T-20, checks AWS-01..AWS-12, **3-minute demo script** | §1, §2, §4, §6, §7 |

## 3. Binding decisions (read these first)

| # | Decision | Where |
|---|---|---|
| 1 | One IaC tool: **AWS SAM** (`template.yaml`). No Amplify (Gen 3 or Gen 2), CDK or Terraform | TD-02 |
| 2 | **One Indian region, a deployment parameter** (default Mumbai after the audit comparison); S3 + CloudFront + HTTP API + 3 Lambdas (Node.js 26) + 3 DynamoDB tables | TD-01, 03, 04, 05; AUDIT §2 |
| 3 | **No paid third-party API.** OCR defaults to free `tesseract.js`; `fixture` provider for samples/tests | TD-06, TD-20 |
| 4 | Textract and Bedrock are **optional, off by default**, behind flags and absent IAM; fallback goes to Tesseract only | TD-06, TD-07, COST §3.4 |
| 5 | Deterministic pure engine decides every verdict; AI never decides authenticity, status, overrides or supersession | TD-07, BACKEND §6 |
| 6 | Fixtures A and B are **pre-verified ground truth**, not re-researched | TD-15, DATABASE §8 |
| 7 | Time constraints keep their operator (`AFTER` ≠ `AT_OR_AFTER`); missing end date stays `null`; partial order number is never normalised | TD-21, BACKEND T-1..T-4, N-9, N-10, C-6 |
| 8 | A and B have no relation and never conflict or supersede | BACKEND R-10, TESTING FX-R01/R02 |
| 9 | Supersession only from curator-recorded relations, labelled when `CURATOR_INFERENCE` | BACKEND §6.7 |
| 10 | TypeScript 6.0.3 (not 7.1.2) because of `typescript-eslint` | TD-09 |

## 4. The two fixtures at a glance

| | A: DM Lucknow, 17 Dec 2026 | B: Basic Education Officer, 1 Jan 2023 |
|---|---|---|
| Nature | Timing restriction, not a closure | Temporary timing change, not a closure |
| Scope | Pre-primary to 12, all schools, all boards | Classes 1–8, aided and recognised schools, all boards |
| Time rule | Classes begin **after** 09:30; closing time not stated | 10:00 to 14:00 |
| Validity | Start not stated (taken from issue date, warned); **end not stated** (`null`, warned) | 2 to 10 Jan 2023 inclusive (expired) |
| Reference | Handwritten, prefix `406` only | `7544/2022-23` |
| Exception | — | Parishadiya winter vacations unchanged (informational) |
| Source | `lucknow.nic.in` Latest News; PDF URL in DATABASE §8.1 | `lucknow.nic.in` document page; PDF URL in DATABASE §8.1b |

## 5. Repository layout (to be created in M1)

See BACKEND_SPECIFICATION §1. Workspaces: `packages/shared` (`@ksh/shared`), `packages/engine` (`@ksh/engine`), `services/api` (`@ksh/api`), `apps/web` (`@ksh/web`), `infra`, plus `corpus/`, `scripts/`, `tests/` and `docs/`.

## 6. Implementation sequence

Each step names the document that specifies it and the test gate (TESTING §12). **The order of work was revised on 19 Dec 2026** (local-first: steps 7–9 before step 6, then one owner-run deployment); see [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) §3.1. Step numbers and milestone IDs are unchanged.

| Step | Work | Spec | Gate |
|---|---|---|---|
| 0 | **M0** facts and feasibility (60 min): billing facts, budget, region comparison, local Tesseract look, optional PDF save | ROADMAP §2 | notes recorded |
| 1 | `git init`, `.gitignore`, npm workspaces, TypeScript 6.0.3, ESLint with import-boundary rules, Vitest | BACKEND §1, TD-17 | `npm test` runs |
| 2 | `@ksh/shared`: enums, zod schemas for `OfficialOrder` (with `TimeConstraint`, `exceptions`, `provenance`), `ExtractedDocument`, `VerificationResult`, `OcrDocument`, authorities registry | DATABASE §3–§6, OpenAPI | K-01, K-06, P-08 |
| 3 | Fixtures A and B as `corpus/orders/*.json`; corpus validator | DATABASE §8 | P-01..P-07 |
| 4 | `@ksh/engine`: normalise (N-1..N-10), rules (G, S, A, C, R, T, U), assembler with warnings | BACKEND §5–§6 | all of TESTING §5.2/§5.3 |
| 5 | In-memory adapters and `scripts/dev-server.ts`; `fixture` OCR provider | BACKEND §3 | handler smoke |
| 6 | SAM template (no paid IAM), alarms, flags; `sam deploy` to `dev`; `deploy-web.sh`; `corpus:publish`; AWS-proof smoke | INFRA §4–§9, AUDIT §6 | CS-04, CS-05, AWS-01..AWS-12 |
| 7 | `TesseractProvider`, extractor, grounding; calibrate thresholds; Lambda smoke | BACKEND §4–§5, TD-06 | extractor suites, CS-03/07/09 |
| 8 | Handlers and `process` pipeline; idempotency, limits, flags | API, BACKEND §7–§9 | K-03/K-04, CS-06/08/10 |
| 9 | Frontend core and result screens | FRONTEND | e2e J-1..J-5, J-7 |
| 10 | Evidence UI, provenance card, Hindi, accessibility | FRONTEND §12 | e2e J-6, J-8..J-10, axe |
| 11 | Hardening, `prod` deploy, smoke | INFRA §8, TESTING §11 | SEC-01..SEC-10 |
| 12 | README, write-up, AI disclosure, ≤ 3-minute video | ROADMAP §6 | checklist |

## 7. Traceability: journey → API → data → tests

| Journey | API operations | Tables / objects | Frontend | Backend rules | Tests |
|---|---|---|---|---|---|
| J-1 First visit | 3 `index-status` | `ops` `INDEX#` | Landing, banner | — | e2e J-1 |
| J-2 Upload | 4 `POST /uploads`, 5 `POST /verifications` | `verifications` (`UPL#`, `IDEM#`, `VER#`), `data` bucket | Upload, class/category/date form, PDF rasteriser | Upload steps 1–7, limits | CS-06, SEC-03/04 |
| J-3 Waiting | 6 `status`, 8 `DELETE` | `verifications`, `data` | Timeline, polling | OCR, extract, verify | e2e J-3 |
| J-4 MATCH | 7 `GET result`, 15 source file | `orders`, `verifications` | Result, provenance | A-2, C-1..C-3, R-1..R-5, T-1..T-4 | V-A01, FX-C/T/M |
| J-5 CONFLICT | 7, 10 `evidence` | same | Diff table | C-5, T-2/T-3 | V-A02..A05, V-A07 |
| J-6 SUPERSEDED | 7, 11, 14 | `orders` relations | Timeline | R-3..R-5, relations | synthetic pair, FX-R02 |
| J-7 UNVERIFIED | 7 | `orders` | Look-alike hint | A-0, U-1..U-4, R-5 | V-A08, V-B04, V-X01/02 |
| J-8 REVIEW | 7, 9 `ocr` | `verifications`, `ocr` cache | Reason list | G-1..G-10 | gate tests, SEC-01 |
| J-9 NOT_APPLICABLE | 7, 11 | `orders` | Scope explanation, exception chip | S-1, R-1, R-7 | FX-S01, V-B07 |
| J-10 Browse | 11 list, 12 order, 13/14 (P1) | `orders` + `gsi1` | Orders list, detail | R-6, R-9 | FX-H01/H02, P-01..P-12 |

## 8. Cross-document consistency rules (checked in the final pass)

1. Every enum in `openapi.yaml` equals the zod enums specified in BACKEND/DATABASE (K-01).
2. Every reason code and warning in BACKEND §6.9 appears in OpenAPI.
3. Every table, key and attribute named in BACKEND/INFRA exists in DATABASE.
4. Every endpoint in the API index has a handler row in BACKEND and a priority in the ROADMAP.
5. Every journey has a route in FRONTEND, an endpoint in the API and a test in TESTING.
6. Every alarm in INFRA §9 and every cap in COST §3 has an assertion in TESTING §8.
7. Every rule ID cited anywhere exists in BACKEND §6.

## 9. Unresolved assumptions and blockers

No item below blocks starting M0/M1.

| # | Item | Type | Effect if wrong | Owner / when |
|---|---|---|---|---|
| UA-1 | `tesseract.js` 7.0.0 runs in the chosen Lambda runtime (arm64, bundled WASM and data, 2048 MB) | Unverified | Deployed OCR unavailable; demo falls back to samples plus local OCR | **M0.5b benchmark** (TESTING §12c), then the deployed Tesseract smoke (INFRA PRE-09, M4 exit) |
| UA-2 | Tesseract Hindi accuracy on real notice photos | Unmeasured | More `REVIEW_REQUIRED` results (safe); weaker demo | M0.3, M3 |
| UA-3 | `nodejs26.x` deploys and runs in Mumbai (documented as supported) | Tier 1 documented, tier 2 local SAM build ok, tier 3 Mumbai deploy pending | `nodejs26.x` is primary (owner decision); switch to `nodejs24.x` via a parameter only on an actual build/deploy failure | M0.5 / M2 |
| UA-4 | Account plan, credits and free-tier terms | Unknown | Cost model may differ | M0.1 |
| UA-5 | Textract eligibility, Mumbai price, Bedrock model/price | Unverified, **optional** | None for the core journey | Only if a human enables them |
| UA-6 | `lastObservedOnOfficialSiteAt`, verbatim `sourceQuote`, `sha256` for the fixtures were not supplied | Missing data (kept `null`) | UI shows "original not saved by this project"; no invented values | Optional human follow-up |
| UA-7 | Mapping "aided and recognised" → `AIDED`+`PRIVATE_RECOGNISED` and "parishadiya" → `GOVERNMENT` is a curator reading | Interpretation | Wording stored in `schoolScopeWording`; shown to users | Owner to confirm |
| UA-8 | Hindi copy and Hindi operator words | Needs native review | Possible awkward wording | M6 |
| UA-9 | `jsdom` 31.3.0 and `msw` 3.0.12 compatibility with Vitest 5.1.2 | Version existence only | Swap for `happy-dom` or `fetch` stubs | M1 smoke |
| UA-10 | Mermaid diagrams not machine-validated | Unchecked | A diagram may need a syntax fix | M1 render check |
| UA-11 | Terms of use for archiving government documents (A-7) | Unreviewed | Keep links to official pages; save copies only if allowed | Team |
| UA-12 | Deadline read as end of 20 Dec IST (A-8) | Interpretation | Schedule | Team |

## 10. Exact first milestone

**M0 (60 minutes), then M1.** M1 is "scaffold + shared + engine + both fixtures + the full fixture-driven golden test matrix, with no AWS". Its done-definition is TESTING §12, row M1. Do not start M2 (infrastructure) until M1's engine tests pass, except for the early `cdk bootstrap` and Budget creation in M0.

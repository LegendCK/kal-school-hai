# DEVELOPMENT_ROADMAP.md — Kal School Hai?

> Planning only. Nothing here has been built. Time figures are **effort estimates for a small student team**, not measurements. Deadline: **midnight IST at the end of 20 Dec 2026** (interpretation A-8). Today is Sat 19 Dec 2026.

## 1. Where we start

* The repository is empty and not a git repository (inspected). It is a new project; `git init` is the first task of M1.
* The two Lucknow fixtures are **given and pre-verified** (TD-15). No corpus-verification gate remains.
* The default OCR path is **free** (`tesseract.js`); Textract and Bedrock are optional and off. The whole product can be demonstrated without any paid service.

## 2. Recommended first milestone (exact)

**First: M0, "Facts and feasibility", time-boxed to 60 minutes. Then M1.** M0 produces no product code; it settles the only facts that could change the plan. It is *not* a verification of the fixtures.

| # | M0 task | Time | Done when |
|---|---|---|---|
| 0.1 | Open Billing/Cost Explorer. Record: Free or Paid plan, credits and expiry, and whether a Budget can be created (P-10) | 10 min | Written note |
| 0.2 | Create the AWS Budget (P-7) and the alerts email (P-6) | 10 min | Budget visible; email confirmed |
| 0.3 | Local OCR feasibility: on a laptop, run `tesseract.js` 7.0.0 (`hin+eng`) on a rasterised page of Fixture A's PDF and on a clean typed sample; note whether "09:30", the date and the class range survive | 25 min | Observations recorded (confidence, what was read, what was not). **Decision:** default OCR stays `tesseract`; if hopeless on Hindi, the demo relies on `fixture` samples plus English/typed notices, and the write-up says so |
| 0.4 | (Optional, 10 min) Save both original PDFs, compute SHA-256, keep under `tests/calibration/` with a provenance note; they enable real-image calibration and fill `sha256` later | 10 min | Files and hashes saved |
| 0.5b | **OCR feasibility benchmark (gate)** per [TESTING_STRATEGY.md](TESTING_STRATEGY.md) §12c; sets `ProcessFunction` memory. Runs in parallel with M1; blocks only the OCR-dependent part of M2 | 2–3 h | `docs/evidence/ocr-benchmark.md`; criteria 1–5 met, or an alternative adapter chosen |
| 0.5 | **Region decision (Mumbai `ap-south-1` per owner decision; `ap-south-2` optional):** run `scripts/verify-region.sh ap-south-1 ap-south-2` (opt-in status, resource types, runtime label, price and latency probes) and record the choice. Toolchain: Node ≥ 24, `aws` CLI, SAM CLI ≥ 1.175.0, Docker, SSO login | 15 min | Decision written; `sam --version` ok |

Not in M0: Textract or Bedrock checks (optional, skipped by default), anything that costs money.

**Then M1 (the first development milestone):** repository scaffold, `@ksh/shared`, `@ksh/engine` and the full fixture-driven golden tests, **with no AWS at all**. Reasons: it removes the biggest product risk (wrong verdict logic) first, it needs no credentials, it gives the other milestones typed contracts, and it is fully testable offline.

## 3. Milestones

Priority: **P0** required for submission, **P1** strongly wanted, **P2** only if time remains.

| ID | Milestone | Effective hours | Pri | Depends on | Delivers | Exit criteria |
|---|---|---|---|---|---|---|
| M0 | Facts and feasibility | 1.0 | P0 | — | §2 notes | Plan confirmed or amended |
| M1 | Scaffold + shared + engine + fixtures + golden tests (no AWS) | 3.0 | P0 | M0 | `git init`, npm workspaces, ESLint/TS 6.0.3/Vitest, `@ksh/shared` (zod, enums incl. `TimeConstraint`), `@ksh/engine` (normalise, extract-rules, ground, gates, anchors, compare, resolve, time rules), fixtures A and B as JSON, local in-memory adapters, `dev-server` skeleton | TESTING §12 M1 row: all §5.2 and §5.3 cases, P-01..P-08, K-01, K-06, CS-01, CS-02 green; coverage target met |
| M2 | Infrastructure + corpus publish | 2.0 | P0 | M1 (shared types), M0.5 | SAM `template.yaml`: buckets, 3 tables, 3 Lambdas, HTTP API, CloudFront, CloudFront Function, alarms, SSM flags; `create-budget.sh`; `deploy-web.sh`; AWS-proof smoke; `corpus:validate/publish`; fixtures A, B loaded to `dev` | CS-04, CS-05; `GET /v1/health`, `/ready`, `index-status` live on `dev`; P-09, P-10 on `dev`; **P-9 Tesseract Lambda smoke test** result recorded; P-8 (`nodejs26.x`) resolved |
| M3 | OCR providers + extraction | 2.0 | P0 | M1; M2 for the Lambda check | `TesseractProvider`, `FixtureProvider`, provider factory, PDF-to-PNG rasterisation (browser side spec), rule extractor, optional Bedrock locator behind flags, `OcrDocument` cache | Extractor and grounding suites; CS-03, CS-07, CS-09; calibration report with `OCR_MEAN_MIN_TESSERACT` and `OCR_FIELD_MIN_TESSERACT` set |
| M4 | Pipeline API | 2.5 | P0 | M2, M3 | Handlers for endpoints 1–12 and 15 (P0), then 13–14 and admin 16–20 (P1); `process` Lambda wiring; idempotency; limits; flags | TESTING §12 M4 row; contract tests K-03, K-04; `dev` smoke: sample image reaches `COMPLETE` |
| M5 | Frontend core | 3.0 | P0 | M1 (types), M4 (or the dev-server) | Vite app, routes, upload page (with PDF rasterisation), status polling, result page for all verdicts, orders list, EN copy | e2e J-1..J-5 and J-7 against the local dev server; component tests |
| M6 | Evidence UI, i18n, accessibility | 2.0 | P0/P1 | M5 | Evidence panel (highlighted quotes, diff, trace), order detail with provenance and exception notes, Hindi strings (marked for native review), axe fixes, 360 px layout | e2e J-6, J-8, J-9, J-10 and the EN ⇄ HI run; axe gate; forbidden-claims lint (EN and HI) |
| M7 | Hardening + e2e + deploy `prod` | 1.5 | P0 | M4..M6 | Security tests, rate-limit and cap tests, observability check, `prod` deploy, `prod` smoke, alarms verified | TESTING §12 M7 row |
| M8 | Submission assets | 2.0 | P0 | M7 (can start earlier) | Public repo README, architecture diagram, write-up, **AI-tool disclosure**, demo video ≤ 3 min, screenshots | Clean-clone `npm ci && npm test && npm run test:e2e` passes without credentials; checklist in §6 |

Total ≈ **17 effective hours** (15 for M0–M7 plus 2 for assets). Overruns are likely; §5 is the cut order.

## 4. Dependency and flow

```mermaid
flowchart LR
  M0[M0 facts 1h] --> M1[M1 shared + engine + golden 3h]
  M1 --> M2[M2 infra + corpus 2h]
  M1 --> M3[M3 OCR + extraction 2h]
  M2 --> M3
  M2 --> M4[M4 pipeline API 2.5h]
  M3 --> M4
  M1 --> M5[M5 frontend core 3h]
  M4 --> M5
  M5 --> M6[M6 evidence UI + i18n 2h]
  M4 --> M7[M7 hardening + prod 1.5h]
  M6 --> M7
  M7 --> M8[M8 submission 2h]
```

Parallelisation for a team of 2–4 (suggested split, not a requirement):

| Person | Start | Then |
|---|---|---|
| A (engine/backend) | M1 | M3 → M4 |
| B (infra) | M0.5, then M2 once `@ksh/shared` exists (start with the stack skeleton on day one) | M4 wiring → M7 |
| C (frontend) | Design tokens and static screens against mocked API (typed from OpenAPI) | M5 → M6 |
| D (content/video) | Hindi copy review, sample documents, README | M8 |

A solo builder follows the milestone order.

## 5. Scope control

### 5.1 Must have (P0 demo path)

Upload an image or one-page PDF → status → result with a verdict, evidence quotes, the official source link, the plain-language explanation of what the verdict does and does not mean → order list with Fixtures A and B. Works with the free OCR provider and with samples.

### 5.2 Cut order when time is short (cut from the bottom of this list first)

1. Optional providers (Textract, Bedrock): **never built unless time is spare and a human approves** (COST §9).
2. Admin HTTP endpoints 16–20 (replace with the `corpus:publish` script).
3. `/history`, `/superseding` endpoints and their pages (13–14).
4. Integration tests against `dev`; keep unit, golden, e2e.
5. Hindi UI polish beyond the key screens (keep the result page and disclaimers in Hindi).
6. Order-detail evidence trace panel (keep the diff and quotes).
7. `OCR` page for line-level view (endpoint 9).

Never cut: the deterministic engine, the golden tests, the forbidden-claims lint, the disclaimers, budget and caps, the AI-tool disclosure.

## 6. Submission checklist (hackathon requirements)

| Requirement | Plan |
|---|---|
| Team of 1–4 students | Team confirms eligibility |
| Public repository | Create on GitHub, MIT or similar licence; include the fixtures' provenance notes; do not commit secrets (`.env` ignored) |
| Demo video ≤ 3 min | Script: problem (30 s) → fixture A sample → conflict example → unverified example → architecture glimpse (30 s) |
| Write-up | Problem, architecture, trust principles (no authenticity claims), cost posture (free default), limits |
| AI-tool disclosure | List where AI assistance was used (this documentation set, code assistance) and that AI is **not** used to decide verdicts |
| AWS usage | S3, CloudFront, API Gateway, Lambda, DynamoDB, CloudWatch via AWS SAM, with the AWS-proof demo of [AWS_COMPLIANCE_AUDIT.md](AWS_COMPLIANCE_AUDIT.md) §7 |
| Submit before the deadline | Aim to submit ≥ 3 hours early; keep a "last good" tag |

## 7. Risks and contingencies

| Risk | Trigger | Contingency |
|---|---|---|
| Tesseract unusable on Hindi photos | M0.3 or M3 calibration poor | Demo with `fixture` samples and clean typed/English notices; result for poor reads is `REVIEW_REQUIRED` (by design); write-up states the limitation honestly |
| `tesseract.js` fails the M0.5b benchmark | Criteria 1–5 not met after focused troubleshooting; evaluate an alternative OCR adapter | Keep OCR in the dev server for the video; deployed site serves samples and corpus browsing; consider browser-side OCR as a post-hackathon option |
| `nodejs26.x` not deployable | P-8 | `nodejs24.x` (one line) |
| SAM/CloudFront deploy slow or stuck | M2 | Deploy early (first deploy in the first half of day 2); keep stack small |
| Time overrun | Any milestone > 150% estimate | Apply §5.2 cuts immediately; do not borrow from M8 |
| Hindi copy not reviewed | No native reviewer | Ship English as primary, Hindi labelled "needs review" internally and conservative in wording |
| Cost surprise | Budget alert | `pause=true`, inspect Cost Explorer |
| Wrong verdict on stage | Any | Verdict engine tested by fixture matrix; show only fixture-backed examples in the video |

## 8. Definition of done (project level)

* All P0 endpoints and journeys J-1..J-5, J-7 work on `prod`, **without** Textract or Bedrock.
* `npm ci && npm test && npm run test:e2e` passes on a clean clone without AWS credentials.
* No paid service enabled: Cost Explorer shows only metered Lambda, API, storage and logs lines.
* Documents in this directory still match the code (a final pass compares them to `openapi.yaml` and the zod schemas, TESTING K-01..K-08).

## Addendum: AWS compliance tasks

Tasks T-01..T-20 in [AWS_COMPLIANCE_AUDIT.md](AWS_COMPLIANCE_AUDIT.md) §5.2 are assigned to milestones there: T-01/T-02 in M0.5 (region decision and runtime label), T-03..T-09, T-13..T-17 in M2, T-10/T-11/T-18 in M3/M4, T-12 in M5, T-19/T-20 in M8 (demo evidence). The AWS-01..AWS-12 smoke is the M2 exit gate. Recording happens only from the deployed CloudFront URL.

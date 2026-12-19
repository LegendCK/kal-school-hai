# IMPLEMENTATION_STATUS.md

What has actually been run, with its output. A check is marked done only when a command in this file shows it passing. Specs describing a check do not count.

Evidence tiers (start prompt rule 5): **(1)** external documentation · **(2)** local tool verification · **(3)** actual AWS deployment. **Everything below is tier 2 or lower. Nothing has been deployed and no AWS API has been called.**

---

## M1: scaffold + shared + engine + fixtures + golden tests (branch `m1-engine`)

Date: 2026-12-19 (IST). Status: **M1 test gate passed locally**. The open items are listed under "Not done / deferred".

### Toolchain on this machine (recorded, not assumed)

| Tool | Version found | Note |
|---|---|---|
| node | v22.14.0 | TD-17 prefers Node 26 locally (≥ 24 acceptable). **22.14 is below that.** Vitest 5.1.2's engine range (`^22.12 \|\| ^24 \|\| >=26`) accepts it. Lambda runtime choice is unaffected |
| npm | 10.9.2 | |
| typescript | 6.0.3 | `npx tsc --version` |
| vitest | 5.1.2 | `npx vitest --version` → `vitest/5.1.2 win32-x64 node-v22.14.0` |
| sam | **not installed** | `sam: command not found`. Needed for M2 |
| aws CLI | **not installed** | `aws: command not found`. Needed for M0.5 / M2 |
| docker | 29.5.3 | Present; not used yet |

### Commands run and their output

All of the following ran in a **fresh `git clone` of each commit** (`npm ci && npx vitest run && npx tsc -p tsconfig.json`), not only in the working tree:

| Commit | `npx vitest run` | `npx tsc` |
|---|---|---|
| `1f2f031` feat(shared) | `Test Files 1 passed (1)` · `Tests 34 passed (34)` | exit 0 |
| `9089e9f` feat(engine) | `Test Files 9 passed (9)` · `Tests 232 passed (232)` | exit 0 |
| `528ebf3` feat(api) | `Test Files 10 passed (10)` · `Tests 252 passed (252)` | exit 0 |

`npm ci` in each clone: `added 198 packages`. `npm install` (working tree): `found 0 vulnerabilities`.

Tests per file at `528ebf3` (`npx vitest run --reporter=verbose`, 0 failures):

```
 48 packages/engine/src/normalize/normalize.test.ts   N-1..N-10
 13 services/api/src/adapters/adapters.test.ts         CS-01..CS-03, P-10, adapters, worker request id
 34 tests/contract/contract.test.ts                     K-01, K-02, K-06
 13 tests/golden/extractor.test.ts                     reconstructed text -> extract -> verify; G-2/G-3; SEC-01; grounding
 31 tests/golden/index-side.test.ts                    TESTING 5.2 (FX-C/B/S/T/W/M/H/R)
 11 tests/golden/provenance.test.ts                    P-01..P-08, corpus validator
 29 tests/golden/rules.test.ts                         per-rule cases, relations, properties (fast-check)
 21 tests/golden/upload-side.test.ts                   TESTING 5.3 (V-A01..V-A10, V-B01..V-B08, V-X01..V-X03)
 16 tests/lint/boundaries.test.ts                      import boundaries, K-09, no region literals
 36 tests/lint/forbidden-claims.test.ts                forbidden-claims lint on source and engine output
```

Corpus validator: `npx tsx scripts/corpus-validate.ts --stage prod`

```
Eligibility report (stage prod):
  ELIGIBLE   lko-bsa-20230101-timing-01
  ELIGIBLE   lko-dm-20261217-timing-01

2 orders, 0 errors, 0 warnings
exit=0
```

Coverage: `npx vitest run --coverage` (v8):

```
All files          |   86.81 |    80.15 |   83.85 |   89.96 |   (stmts | branch | funcs | lines)
 .../extract-rules |    87.5 |    70.79 |      84 |    91.3 |
 ...ine/src/ground |   66.19 |    50.94 |   88.88 |    67.3 |
 .../src/normalize |   91.79 |    83.13 |   86.36 |   95.71 |
 ...ine/src/verify |   97.58 |    92.85 |     100 |   98.98 |
 ...ges/shared/src |   87.75 |    78.06 |   97.14 |   95.43 |
```

The engine target in TESTING 3 is ≥ 95% line and branch, "enforced after M1". **It is not met:** grounding (67% lines) and the extractor's branches are the main gaps. No coverage threshold is enforced yet.

### TESTING_STRATEGY 12, row M1

| Gate | Status | Evidence |
|---|---|---|
| Shared + engine unit and property tests | ✅ | normalize.test.ts, rules.test.ts (4 fast-check properties, 200–500 runs each) |
| All of 5.2 | ✅ except FX-T03, FX-H02 | index-side.test.ts. **FX-T03** (rendered copy says "after 09:30") and **FX-H02** (`GET /v1/orders/{B}` with `inForceToday=false`) need the UI and the API handler. **Deferred to M4/M5, not done** |
| All of 5.3 | ✅ | upload-side.test.ts, all 21 cases |
| P-01..P-08 | ✅ (P-06 interpreted, see deviations) | provenance.test.ts |
| K-01, K-06 | ✅ (K-02 too) | contract.test.ts |
| CS-01, CS-02 | ✅ (CS-03 too) | adapters.test.ts |

### Rule 8 (worker request id)

`markWorkerStarted` (in-memory and DynamoDB adapters) stores the id it is given as `processing.lambdaRequestId`. The write is conditional on `status = QUEUED`, so a redelivered event cannot overwrite it. A unit test checks that the stored id equals the worker's own `context.awsRequestId` and differs from the enqueuing request's id. **The `process` Lambda handler that passes `context.awsRequestId` does not exist yet (M3/M4).** This is the storage contract only.

### Deviations and interpretations (code vs. docs)

Fixtures A and B were copied verbatim by a script from DATABASE_SCHEMA 8.1/8.1b and were **not** modified.

1. **G-5c vs G-5d ordering.** G-5c counts an instruction whose type or class range is AMBIGUOUS as present, so G-5d reports `REVIEW_AMBIGUOUS_FIELD` (e.g. V-B08 "up to Class 8") instead of `REVIEW_MISSING_INSTRUCTION`. The verdict is REVIEW_REQUIRED either way.
2. **G-5d also covers `schoolCategories`** (ambiguous categories cannot be compared). This is conservative: the result is REVIEW_REQUIRED.
3. **R-3 shadows only target clauses that are in force on the date.** Needed for FX-R02 (a curator relation A SUPERSEDES B must change no verdict). It is consistent with R-4 (which exists for expired clauses) and with DATABASE 4.4.5 ("can never shadow anything").
4. **Time ranges.** "10:00 बजे से 2:00 बजे तक" and "from 10:00 to 2:00 PM" give `{AT start}`/`{AT end}`, matching Fixture B's ground truth. N-9 does not list "तक/to" as an operator; this mapping needs native-speaker review (UA-8).
5. **P-06.** The fixture provenance lists do not include `instructionType`/`classRange`/`schoolCategories` (B has no `classRange` entry). The test checks that provenance covers the reference number and every stated time or date field, and that each entry has `basis` and `ocrConfidence`. **Spec vs. data inconsistency, flagged for the owner. Fixtures left unchanged.**
6. **Two-person rule.** Both fixtures have `enteredBy == reviewedBy`. Eligibility therefore accepts `OWNER_PREVERIFIED_FIXTURE` in place of a second reviewer (TD-15). Every other order needs `reviewedBy ≠ enteredBy`.
7. **`Source.retrievedAt/retrievedBy` are nullable** (the fixtures have `null`; DATABASE 4.3 marks them required).
8. **`OfficialOrder` carries `status`, `evidenceTier`, `synthetic`, `fixtureId`**, as the fixture JSON does (DATABASE 4.2 lists them at item level).
9. **`verify()` input.** `ocr.provider` accepts all four providers (BACKEND 6.1 lists two, which looks like a typo). The optional inputs `alnumRatio` (G-1), `secondPassAgrees` (G-7), `dropped` (G-8), `now` (staleness, `generatedAt`) and `aiExpected/aiUsed` were added. An invalid `query` throws, because it is a caller bug. Data problems never throw.
10. **Open-ended / assumed-start warnings** are raised for matched clauses and for governing clauses (needed for FX-M01, which is an index-side check).
11. **AMBIGUOUS fields need ≥ 1 candidate** (a two-digit year has a single 20yy reading).
12. **`@aws-sdk/util-dynamodb` is pinned to 3.996.11.** It is not released on the 3.1194.x line; 3.996.11 is the version `@aws-sdk/lib-dynamodb@3.1194.0` depends on.
13. **Import-boundary rules are a Vitest test** (`tests/lint/boundaries.test.ts`), not ESLint `no-restricted-imports`. ESLint 10.17.0 and typescript-eslint 8.76.0 are installed but **not configured yet**.

### Not done / deferred (honest list)

- ESLint configuration (rules are currently enforced by Vitest lint tests).
- `scripts/dev-server.ts` skeleton (ROADMAP M1 deliverable). Not started; moved to M3/M4 together with the handlers.
- FX-T03, FX-H02 (need UI/API).
- Engine coverage ≥ 95% (numbers above).
- Hindi forbidden-claims list `tests/lint/forbidden.hi.json` (needs native review, M6).
- `TesseractProvider` (M3; the factory throws "not implemented yet (milestone M3)" if selected).
- `pdf-lib`, Powertools, S3 adapters, handlers, SAM template: M2–M4.

### Not verified (needs AWS or the user)

- **M0.5 (needs you):** install the AWS CLI and SAM CLI, then sign in with `aws sso login` (or `aws configure`) in your own terminal. Never paste secrets into chat. Then run the region comparison and the `nodejs26.x` probe stack. Nothing has been created in AWS.
- **M0.5b (needs you):** put the two real Lucknow PDFs in `scripts/bench-ocr/samples/real/` with a `truth.json`. That folder is git-ignored and will not be committed.
- `sam --version`, `sam validate`, `sam build`: SAM is not installed here. Not run.

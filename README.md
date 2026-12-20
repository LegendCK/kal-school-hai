# Kal School Hai?

Compares a photo or PDF of a Lucknow school circular with **saved copies** of official orders. It answers with one of: `MATCH`, `CONFLICT`, `SUPERSEDED`, `UNVERIFIED`, `REVIEW_REQUIRED`, or `NOT_APPLICABLE`, and shows the evidence for it: both values for every difference, the line read from the document, and the saved order it was compared with.

**Not an official government service.** It never says a document is fake, never says a school is open or closed, and does not check with the government in real time. Every verdict comes from a deterministic rule engine; AI never decides one. This result does not determine the school's operating status. Saved copies can be out of date.

Built for WeMakeDevs × AWS Winter Hacks 2026. The specification is in [docs/](docs/MASTER_IMPLEMENTATION_PLAN.md). What has actually been built and tested is in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Deployment status

**The application is not deployed to AWS.** It runs on one computer. There are two ways to run it:

| Mode | `ADAPTERS` | Data | Functions | Needs |
|---|---|---|---|---|
| A, local | `memory` (default) | In the local server's memory | The dev server (Node) | Node.js only |
| B, local functions with AWS data | `sam-aws-data` | The **real** Amazon S3, DynamoDB and SSM Parameter Store, Mumbai Region | The Lambda handlers under AWS SAM CLI in Docker, on this computer | AWS sign-in, SAM CLI, Docker |

In both modes the text is read on the computer with Tesseract.js (English and Hindi). No Lambda function, API Gateway, CloudFront distribution or CloudFormation stack exists in AWS. The full deployment design (`template.yaml`) is validated locally and kept for later.

## Architecture

```mermaid
flowchart LR
  P[Parent's browser<br/>React app, 127.0.0.1:5173] -->|/v1 API| A[Public API handler<br/>SAM local API :3000<br/>or dev server :8787]
  P -->|presigned POST<br/>file + page images| S3[(Amazon S3<br/>private bucket)]
  A -->|Event invoke<br/>local endpoint only| W[Process handler<br/>SAM local Lambda :3001]
  W -->|Tesseract.js eng+hin<br/>PDF text layer| W
  W --> E[Deterministic engine<br/>@ksh/engine]
  A & W --> D[(Amazon DynamoDB<br/>orders, verifications, ops)]
  A & W --> S3
  A --> M[(SSM Parameter Store<br/>flags, IP-hash secret)]
```

In Mode B the boxes in brackets are the real AWS services, reached with the temporary credentials of one least-privilege role (`ksh-localdev-app`). In Mode A they are in-memory adapters. Mode B refuses to start in a deployed Lambda, on a wrong account, Region or role, without temporary credentials, or without the local Lambda endpoint. Its clients can only reach those three services in the Mumbai Region, and the Lambda client can only reach the local SAM endpoint. See [docs/M2_HYBRID_PLAN.md](docs/M2_HYBRID_PLAN.md).

## Quick start (Mode A, no AWS)

```bash
npm ci
npm run dev:server:web -- --rate-per-hour 100   # terminal 1: backend on 127.0.0.1:8787
npm run dev:web                                 # terminal 2: open http://127.0.0.1:5173
```

## Mode B (Windows, Git Bash)

```bash
aws login              # your own sign-in, once per session
npm run aws:setup      # once: creates the localdev bucket, tables, parameters and role (safe to re-run)
npm run aws:start      # SAM build, local Lambda and API, web app; open http://127.0.0.1:5173
npm run aws:status     # what is up, health and readiness
npm run aws:check      # one bounded integration pass against the real S3, DynamoDB and SSM
npm run aws:stop       # stops everything aws:start started (AWS resources stay)
npm run aws:reset      # demo reset: removes checks, uploads and counters; keeps orders and resources
```

## Checks

```bash
npm run -s typecheck && npm run -s lint
npx vitest run                    # unit, golden, contract, web and lint tests (no AWS: clients are mocked)
npm run -s corpus:validate        # saved orders and provenance
npm run -s build:web && npm run -s check:web-bundle   # initial JS within 150 kB gzip
npm run test:e2e                  # journeys in the installed Google Chrome, Mode A
npm run test:e2e:modeb            # the same journeys against a running Mode B (npm run aws:start first)
```

Layout: `packages/shared` (zod schemas), `packages/engine` (normalisation, rule extractor, verifier), `services/api` (handlers, pipeline, adapters), `apps/web` (React app), `corpus/` (saved orders; `corpus/demo` holds two clearly labelled SYNTHETIC orders), `scripts/sam-aws-data` (Mode B), `tests/`, `e2e/`.

AI assistance: the documentation and code were written with help from an AI coding assistant. No verdict is decided by AI.

# Kal School Hai?

**Is there school tomorrow?** Parents in Lucknow get school-timing circulars forwarded on WhatsApp every winter. Some are old, some are edited, some don't apply to their child's class. Kal School Hai? compares a photo or PDF of a circular with saved copies of official orders and shows what matches, what differs, and why.

Built for WeMakeDevs × AWS Winter Hacks 2026.

## What it does

1. Upload a circular, or try one of the labelled samples.
2. Choose the class, the school type and the date.
3. Get one of six results with its evidence: **MATCH**, **CONFLICT**, **SUPERSEDED**, **UNVERIFIED**, **REVIEW_REQUIRED** or **NOT_APPLICABLE**.

Results come from a deterministic rule engine, not AI. Text is read on the computer with Tesseract.js, in English and Hindi. The app never calls a document fake and never says whether a school is open: this result does not determine the school's operating status. Saved copies can be out of date.

## How it runs

```mermaid
flowchart LR
  B[React app] --> A[API handler] --> W[Worker: Tesseract.js + rule engine]
  B --> S3[(S3)]
  A & W --> D[(DynamoDB)]
  A --> P[(SSM)]
```

The Lambda handlers run **locally** under AWS SAM CLI. The data lives in the **real** Amazon S3, DynamoDB and SSM in the Mumbai Region. **The app is not deployed to AWS.** The full deployment design is in [`template.yaml`](template.yaml). It can also run fully offline, with in-memory storage.

## Run it

```bash
npm ci

# Offline (no AWS needed)
npm run dev:server:web    # terminal 1
npm run dev:web           # terminal 2 → http://127.0.0.1:5173

# With AWS data services (Windows, Git Bash; needs AWS CLI, SAM CLI, Docker)
aws login
npm run aws:setup         # once
npm run aws:start         # → http://127.0.0.1:5173
npm run aws:stop
```

Other commands: `aws:status`, `aws:check` (integration check), `aws:reset` (demo reset).

## Test

```bash
npm test                  # unit, integration and contract tests
npm run test:e2e          # browser journeys in Chrome
```

## Project layout

| Folder | Contents |
|---|---|
| `apps/web` | React app |
| `services/api` | API, worker, AWS and local adapters |
| `packages/engine` | Rule engine |
| `packages/shared` | Shared schemas |
| `corpus/` | Saved orders, plus two labelled SYNTHETIC demo orders |
| `scripts/sam-aws-data` | Setup, start, check and reset scripts |
| `docs/` | Specifications. Build and test record: [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) |

Written with help from an AI coding assistant. No verdict is decided by AI.

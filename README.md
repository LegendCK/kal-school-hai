# Kal School Hai?

Compares a photo or PDF of a Lucknow school circular with **saved copies** of official orders. It answers with one of: `MATCH`, `CONFLICT`, `SUPERSEDED`, `UNVERIFIED`, `REVIEW_REQUIRED`, or `NOT_APPLICABLE`.

**Not an official government service.** It never says a document is fake, never says a school is open or closed, and does not check with the government in real time. Every verdict comes from a deterministic rule engine; AI never decides one.

Built for WeMakeDevs × AWS Winter Hacks 2026. The specification is in [docs/](docs/MASTER_IMPLEMENTATION_PLAN.md). What has actually been built and tested is in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

```bash
npm ci
npx vitest run        # unit, golden, contract and lint tests (no AWS, no paid services)
npx tsc -p tsconfig.json
npm run corpus:validate   # fixtures + provenance supplements
npm run dev:server        # local skeleton on 127.0.0.1:8787, in-memory adapters (GET /v1/health)
```

Layout: `packages/shared` (zod schemas), `packages/engine` (normalisation, rule extractor, verifier), `services/api` (config, ports, adapters), `corpus/orders` (Fixtures A and B), `tests/`.

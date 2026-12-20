// corpus:publish (BACKEND 7.2). Usage:
//   npm run corpus:publish -- --stage dev --offline                 plan against an empty target; no network at all
//   npm run corpus:publish -- --stage dev                           plan against the deployed stack (reads only)
//   npm run corpus:publish -- --stage dev --apply --actor <name>    write the plan
// Options: --include-demo also publishes the SYNTHETIC demo orders in corpus/demo (stage dev only; Mode B demo data).
// --refresh-index re-stamps indexedAt even when nothing changed (one write per district). indexedAt records a
// successful review/revalidation of the official corpus, so use the flag only after that review, never routinely.
//
// Dry-run is the default; nothing is written without --apply. Every mode except --offline contacts the live AWS
// account, so it needs the owner's deliberate KSH_ALLOW_LIVE_AWS=1 (the guarded client factories refuse otherwise)
// and is OWNER-RUN ONLY: never in CI, tests or by an agent. The AWS Region comes from the operator's AWS
// environment (AWS_REGION / profile); there is no Region literal here. Table and bucket names default to the
// template's names and can be overridden with TABLE_ORDERS, TABLE_OPS and BUCKET_CORPUS.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoOpsRepository, DynamoOrderRepository, createDocumentClient, createS3Client } from '@ksh/api';
import { istDate } from '@ksh/shared';
import { applyPlan, emptyTarget, formatPlan, planPublish, readCorpus, type PublishTarget, type PublishWriter, type Stage } from './lib/corpus-publish.js';

export interface AwsNames {
  ordersTable: string;
  opsTable: string;
  corpusBucket: string;
  stage: Stage;
}

const notFound = (e: unknown) => {
  const x = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return x?.name === 'NotFound' || x?.name === 'NoSuchKey' || x?.$metadata?.httpStatusCode === 404;
};

/** Target and writer over DynamoDB and S3, reusing the runtime repositories so items have the runtime's shape. */
export function awsPublishPorts(doc: DynamoDBDocumentClient, s3: S3Client, names: AwsNames, now: () => string): { target: PublishTarget; writer: PublishWriter } {
  const orders = new DynamoOrderRepository(doc, names.ordersTable);
  const ops = new DynamoOpsRepository(doc, names.opsTable);
  return {
    target: {
      getOrder: async (id) => {
        const s = await orders.get(id);
        return s ? { revision: s.revision, contentHash: s.contentHash } : null;
      },
      getSourceSha256: async (key) => {
        try {
          const r = await s3.send(new HeadObjectCommand({ Bucket: names.corpusBucket, Key: key }));
          return r.Metadata?.sha256 ?? null;
        } catch (e) {
          if (notFound(e)) return null;
          throw e;
        }
      },
      getIndexMeta: (d) => ops.getIndexMeta(d),
    },
    writer: {
      putSource: async (key, bytes, sha256) => {
        await s3.send(
          new PutObjectCommand({
            Bucket: names.corpusBucket,
            Key: key,
            Body: bytes,
            ContentType: key.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
            ServerSideEncryption: 'AES256',
            ChecksumSHA256: Buffer.from(sha256, 'hex').toString('base64'),
            Metadata: { sha256 },
          }),
        );
      },
      putOrder: (order, expectedRevision) => orders.put(order, expectedRevision, { stage: names.stage, now: now() }),
      audit: (rec) => ops.audit(rec),
      putIndexMeta: (d, meta) => ops.putIndexMeta(d, meta),
    },
  };
}

export function parseArgs(argv: string[]) {
  const has = (f: string) => argv.includes(f);
  const val = (f: string) => {
    const i = argv.indexOf(f);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const known = new Set(['--stage', '--apply', '--offline', '--refresh-index', '--actor', '--include-demo']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) continue;
    if (!known.has(a)) throw new Error(`unknown option ${a}`);
    if (a === '--stage' || a === '--actor') i++;
  }
  const stage = val('--stage');
  if (stage !== 'dev' && stage !== 'prod') throw new Error('--stage dev|prod is required');
  const apply = has('--apply');
  const offline = has('--offline');
  if (apply && offline) throw new Error('--apply cannot be combined with --offline');
  const actor = val('--actor');
  if (apply && !actor) throw new Error('--apply needs --actor <name> for the audit records');
  const includeDemo = has('--include-demo');
  if (includeDemo && stage !== 'dev') throw new Error('--include-demo is for --stage dev only');
  return { stage: stage as Stage, apply, offline, refreshIndex: has('--refresh-index'), actor: actor ?? null, includeDemo };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = join(import.meta.dirname, '..');
  try {
    const args = parseArgs(process.argv.slice(2));
    // The full validation (schema, provenance supplements, eligibility report) must pass first.
    const v = spawnSync(process.execPath, [...process.execArgv, join(root, 'scripts', 'corpus-validate.ts'), '--stage', args.stage], { stdio: 'inherit' });
    if (v.status !== 0) throw new Error('corpus:validate failed; nothing planned');
    const now = new Date().toISOString();
    const input = readCorpus(root, args.stage, istDate(new Date()), { demo: args.includeDemo });
    const sha = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim() || 'unknown';
    let target = emptyTarget;
    let writer: PublishWriter | null = null;
    if (!args.offline) {
      const guard = { ADAPTERS: 'aws' as const, AWS_EXECUTION_ENV: undefined, KSH_ALLOW_LIVE_AWS: process.env.KSH_ALLOW_LIVE_AWS, AWS_SAM_LOCAL: process.env.AWS_SAM_LOCAL };
      // The guard runs first: without the owner's KSH_ALLOW_LIVE_AWS=1 this throws before any client exists.
      const doc = createDocumentClient(guard);
      const s3 = createS3Client(guard);
      const names: AwsNames = {
        stage: args.stage,
        ordersTable: process.env.TABLE_ORDERS ?? `ksh-${args.stage}-orders`,
        opsTable: process.env.TABLE_OPS ?? `ksh-${args.stage}-ops`,
        corpusBucket: process.env.BUCKET_CORPUS ?? '',
      };
      if (!names.corpusBucket) throw new Error('BUCKET_CORPUS is required (stack output CorpusBucketName)');
      const ports = awsPublishPorts(doc, s3, names, () => now);
      target = ports.target;
      writer = ports.writer;
    }
    const plan = await planPublish(input, target, { stage: args.stage, now, corpusRevision: sha, refreshIndex: args.refreshIndex });
    console.log(formatPlan(plan));
    if (!args.apply) {
      console.log(args.offline ? '\nOffline plan (empty target, no AWS contact). Nothing written.' : '\nDry run. Nothing written. Re-run with --apply --actor <name> to write.');
    } else if (plan.steps.length === 0) {
      console.log('\nNothing to write.');
    } else {
      const r = await applyPlan(plan, input, writer!, { actor: args.actor!, runId: randomUUID(), now });
      console.log(`\nApplied ${r.applied} step(s).`);
    }
  } catch (e) {
    console.error(`corpus:publish: ${(e as Error).message}`);
    process.exit(1);
  }
}

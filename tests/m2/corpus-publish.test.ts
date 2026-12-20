// M2 slice 4: corpus:publish, P-09 and P-10, without AWS.
// DynamoDB: the real DynamoDBDocumentClient (production marshalling options) sends real, signed requests to an
// in-memory request handler that speaks the DynamoDB JSON protocol, so items go through the full marshall ->
// serialize -> deserialize -> unmarshall path with no socket opened. Dummy credentials, non-existent region.
// S3: aws-sdk-client-mock. The T1 tripwire would stop anything that tried to leave the machine.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DOCUMENT_MARSHALL_OPTIONS, DynamoOrderRepository, contentHash, createLocalApp, loadConfig, MemoryOrderRepository } from '@ksh/api';
import { OfficialOrder } from '@ksh/shared';
import { awsPublishPorts, parseArgs } from '../../scripts/corpus-publish.js';
import { CorpusInvalid, applyPlan, checkCorpus, emptyTarget, planPublish, readCorpus, type CorpusInput } from '../../scripts/lib/corpus-publish.js';
import { check, SPEC_ID } from '../contract/openapi.js';

const ROOT = join(import.meta.dirname, '..', '..');
const RAW = readdirSync(join(ROOT, 'corpus', 'orders'))
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(ROOT, 'corpus', 'orders', f), 'utf8')) as Record<string, unknown>);
const TODAY = '2026-12-20';
const NOW = '2026-12-20T06:00:00.000Z';
const NAMES = { stage: 'dev' as const, ordersTable: 'ksh-dev-orders', opsTable: 'ksh-dev-ops', corpusBucket: 'ksh-dev-corpus-test' };

// ---------- in-memory DynamoDB (JSON protocol) ----------
type AV = Record<string, Record<string, unknown>>;
function fakeDynamo() {
  const items = new Map<string, AV>();
  const ops: string[] = [];
  const keyOf = (table: string, item: AV) => `${table}|${(item.pk as { S: string }).S}|${(item.sk as { S: string }).S}`;
  const reply = (status: number, body: unknown) => ({
    response: { statusCode: status, headers: { 'content-type': 'application/x-amz-json-1.0' }, body: Readable.from([Buffer.from(JSON.stringify(body))]) },
  });
  const condFails = (table: string, put: { Item: AV; ConditionExpression?: string; ExpressionAttributeValues?: AV }) => {
    const existing = items.get(keyOf(table, put.Item));
    if (!put.ConditionExpression) return false;
    if (put.ConditionExpression === 'attribute_not_exists(pk)') return Boolean(existing);
    if (put.ConditionExpression === 'revision = :r') return !existing || (existing.revision as { N: string }).N !== (put.ExpressionAttributeValues![':r'] as { N: string }).N;
    throw new Error(`fake DynamoDB: unsupported condition ${put.ConditionExpression}`);
  };
  const requestHandler = {
    handle: async (req: { headers: Record<string, string>; body: string | Uint8Array }) => {
      const target = Object.entries(req.headers).find(([k]) => k.toLowerCase() === 'x-amz-target')![1];
      const op = target.split('.')[1]!;
      ops.push(op);
      const body = JSON.parse(typeof req.body === 'string' ? req.body : new TextDecoder().decode(req.body));
      if (op === 'GetItem') {
        const it = items.get(keyOf(body.TableName, body.Key));
        return reply(200, it ? { Item: it } : {});
      }
      if (op === 'PutItem') {
        if (condFails(body.TableName, body)) return reply(400, { __type: 'com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException', message: 'The conditional request failed' });
        items.set(keyOf(body.TableName, body.Item), body.Item);
        return reply(200, {});
      }
      if (op === 'TransactWriteItems') {
        const puts = (body.TransactItems as { Put: { TableName: string; Item: AV } }[]).map((t) => t.Put);
        if (puts.some((p) => condFails(p.TableName, p))) return reply(400, { __type: 'com.amazonaws.dynamodb.v20120810#TransactionCanceledException', message: 'Transaction cancelled' });
        for (const p of puts) items.set(keyOf(p.TableName, p.Item), p.Item);
        return reply(200, {});
      }
      throw new Error(`fake DynamoDB: unsupported operation ${op}`);
    },
  };
  const doc = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: 'test-region-1', credentials: { accessKeyId: 'AKIDLOCALTEST', secretAccessKey: 'local-test-secret' }, requestHandler: requestHandler as never, maxAttempts: 1 }),
    { marshallOptions: { ...DOCUMENT_MARSHALL_OPTIONS } },
  );
  return { doc, items, ops, writes: () => ops.filter((o) => o !== 'GetItem').length };
}

// ---------- S3 (mocked) ----------
const s3m = mockClient(S3Client);
const objects = new Map<string, Record<string, string>>();
beforeEach(() => {
  objects.clear();
  s3m.on(HeadObjectCommand).callsFake(async (i: { Key: string }) => {
    const m = objects.get(i.Key);
    if (!m) throw Object.assign(new Error('NotFound'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });
    return { Metadata: m };
  });
  s3m.on(PutObjectCommand).callsFake(async (i: { Key: string; Metadata: Record<string, string> }) => {
    objects.set(i.Key, i.Metadata);
    return {};
  });
});
afterEach(() => s3m.reset());

const input = (raw = RAW, files: Record<string, Uint8Array> = {}): CorpusInput => checkCorpus(raw, 'dev', TODAY, (k) => files[k] ?? null);
const setup = () => {
  const ddb = fakeDynamo();
  const ports = awsPublishPorts(ddb.doc, new S3Client({}), NAMES, () => NOW);
  return { ddb, ...ports };
};
const plan = (i: CorpusInput, target: Parameters<typeof planPublish>[1], refreshIndex = false) => planPublish(i, target, { stage: 'dev', now: NOW, corpusRevision: 'abc1234', refreshIndex });
// Each publish run has its own id (the CLI uses a random UUID); audit keys include it, so runs never collide.
let runs = 0;
beforeEach(() => {
  runs = 0;
});
const apply = (p: Awaited<ReturnType<typeof plan>>, i: CorpusInput, w: Parameters<typeof applyPlan>[2]) => applyPlan(p, i, w, { actor: 'operator-test', runId: `run-${++runs}`, now: NOW });

describe('corpus:publish plan and apply (mocked AWS)', () => {
  it('first publish plans every order and the index entry, and apply writes exactly that', async () => {
    const { ddb, target, writer } = setup();
    const i = input();
    const p = await plan(i, target);
    expect(p.steps.map((s) => s.kind)).toEqual(['order', 'order', 'index']);
    expect(p.writes).toEqual({ dynamodbItems: 7, s3Objects: 0 });
    expect(ddb.writes()).toBe(0); // planning only reads
    await apply(p, i, writer);
    expect(ddb.ops.filter((o) => o === 'TransactWriteItems')).toHaveLength(2);
    expect(ddb.ops.filter((o) => o === 'PutItem')).toHaveLength(3); // 2 audit + 1 index
    expect([...ddb.items.keys()].sort()).toEqual(
      [
        ...RAW.flatMap((r) => [`ksh-dev-orders|ORDER#${r.orderId}|CURRENT`, `ksh-dev-orders|ORDER#${r.orderId}|REV#0001`]),
        'ksh-dev-ops|AUDIT#202612|2026-12-20T06:00:00.000Z#run-1-1',
        'ksh-dev-ops|AUDIT#202612|2026-12-20T06:00:00.000Z#run-1-2',
        'ksh-dev-ops|INDEX#UP-LKO|META',
      ].sort(),
    );
    const meta = unmarshall(ddb.items.get('ksh-dev-ops|INDEX#UP-LKO|META') as never);
    expect(meta).toMatchObject({ orderCount: RAW.length, verdictEligibleCount: 2, corpusRevision: 'abc1234', indexedAt: NOW, publishedBy: 'operator-test' });
  });

  it('M2 exit criterion: a second publish with unchanged inputs plans zero writes', async () => {
    const { ddb, target, writer } = setup();
    const i = input();
    await apply(await plan(i, target), i, writer);
    const before = ddb.writes();
    const again = await plan(input(), target);
    expect(again.steps).toEqual([]);
    expect(again.writes).toEqual({ dynamodbItems: 0, s3Objects: 0 });
    expect(again.unchanged).toEqual({ orders: RAW.map((r) => String(r.orderId)).sort(), sources: [], districts: ['UP-LKO'] });
    expect(await apply(again, i, writer)).toEqual({ applied: 0 });
    expect(ddb.writes()).toBe(before);
  });

  it('a changed order gets the next revision; the old revision stays; the index is re-stamped', async () => {
    const { ddb, target, writer } = setup();
    await apply(await plan(input(), target), input(), writer);
    const changed = RAW.map((r, n) => (n === 0 ? { ...r, titleEn: `${String(r.titleEn)} (corrected)` } : r));
    const i2 = input(changed);
    const p = await plan(i2, target);
    expect(p.steps).toEqual([
      expect.objectContaining({ kind: 'order', orderId: RAW[0]!.orderId, fromRevision: 1, toRevision: 2 }),
      expect.objectContaining({ kind: 'index', reason: 'orders or saved files changed' }),
    ]);
    await apply(p, i2, writer);
    expect(ddb.items.has(`ksh-dev-orders|ORDER#${RAW[0]!.orderId}|REV#0001`)).toBe(true);
    expect(ddb.items.has(`ksh-dev-orders|ORDER#${RAW[0]!.orderId}|REV#0002`)).toBe(true);
    expect((await plan(i2, target)).steps).toEqual([]);
  });

  it('--refresh-index re-stamps only the index entry', async () => {
    const { target, writer } = setup();
    await apply(await plan(input(), target), input(), writer);
    const p = await plan(input(), target, true);
    expect(p.steps).toEqual([expect.objectContaining({ kind: 'index', reason: '--refresh-index' })]);
    expect(p.writes).toEqual({ dynamodbItems: 1, s3Objects: 0 });
  });

  it('saved originals are uploaded once, with their sha256, before the orders that cite them', async () => {
    const { target, writer } = setup();
    const bytes = new TextEncoder().encode('%PDF-1.7 synthetic test bytes');
    const sha = createHash('sha256').update(bytes).digest('hex');
    const raw = RAW.map((r, n) => (n === 0 ? { ...r, sources: (r.sources as Record<string, unknown>[]).map((s) => ({ ...s, fileKey: 'orders/test/notice.pdf', sha256: sha })) } : r));
    const i = input(raw, { 'orders/test/notice.pdf': bytes });
    const p = await plan(i, target);
    expect(p.steps[0]).toEqual({ kind: 'source', key: 'orders/test/notice.pdf', sha256: sha, before: null });
    await apply(p, i, writer);
    const put = s3m.commandCalls(PutObjectCommand)[0]!.args[0].input;
    expect(put).toMatchObject({ Bucket: NAMES.corpusBucket, Key: 'orders/test/notice.pdf', ServerSideEncryption: 'AES256', ContentType: 'application/pdf', Metadata: { sha256: sha } });
    expect((await plan(i, target)).steps).toEqual([]);
  });

  it('refuses a corpus with a missing or altered saved original, and synthetic records on prod', () => {
    const raw = RAW.map((r, n) => (n === 0 ? { ...r, sources: (r.sources as Record<string, unknown>[]).map((s) => ({ ...s, fileKey: 'orders/x.pdf', sha256: 'a'.repeat(64) })) } : r));
    expect(() => input(raw)).toThrow(/missing local file/);
    expect(() => input(raw, { 'orders/x.pdf': new Uint8Array([1]) })).toThrow(/sha256 mismatch/);
    expect(() => checkCorpus([{ ...RAW[0]!, synthetic: true }], 'prod', TODAY, () => null)).toThrow(CorpusInvalid);
    expect(() => checkCorpus([{ ...RAW[0]!, orderId: undefined }], 'dev', TODAY, () => null)).toThrow(CorpusInvalid);
  });

  it('a plan made before someone else published is refused at apply (revision condition)', async () => {
    const { target, writer } = setup();
    const stale = await plan(input(), target);
    await apply(await plan(input(), target), input(), writer);
    await expect(apply(stale, input(), writer)).rejects.toThrow();
  });

  it('the repository reading the corpus from disk sees exactly the committed records', () => {
    expect(readCorpus(ROOT, 'dev', TODAY).orders.map((o) => o.orderId)).toEqual(RAW.map((r) => r.orderId));
  });

  it('offline planning uses an empty target and never needs AWS', async () => {
    const p = await plan(input(), emptyTarget);
    expect(p.writes.dynamodbItems).toBe(RAW.length * 3 + 1);
  });
});

describe('corpus:publish CLI options (dry-run by default)', () => {
  it('dry-run unless --apply; --apply needs --actor; --offline cannot write; unknown options are refused', () => {
    expect(parseArgs(['--stage', 'dev'])).toEqual({ stage: 'dev', apply: false, offline: false, refreshIndex: false, actor: null, includeDemo: false });
    expect(parseArgs(['--stage', 'dev', '--include-demo'])).toMatchObject({ includeDemo: true });
    expect(() => parseArgs(['--stage', 'prod', '--include-demo'])).toThrow(/dev only/);
    expect(parseArgs(['--stage', 'prod', '--apply', '--actor', 'op'])).toMatchObject({ apply: true, actor: 'op' });
    expect(() => parseArgs(['--stage', 'dev', '--apply'])).toThrow(/--actor/);
    expect(() => parseArgs(['--stage', 'dev', '--apply', '--actor', 'op', '--offline'])).toThrow(/--offline/);
    expect(() => parseArgs(['--stage', 'test'])).toThrow(/--stage/);
    expect(() => parseArgs(['--stage', 'dev', '--force'])).toThrow(/unknown option/);
  });

  it('without the owner opt-in the CLI refuses before building any AWS client; --offline plans with no AWS contact', () => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', BUCKET_CORPUS: 'b', AWS_EC2_METADATA_DISABLED: 'true' };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    const run = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', 'corpus-publish.ts'), ...args], { cwd: ROOT, env, encoding: 'utf8' });
    const live = run(['--stage', 'dev']);
    expect(live.status).toBe(1);
    expect(live.stderr).toMatch(/KSH_ALLOW_LIVE_AWS=1/);
    const offline = run(['--stage', 'dev', '--offline']);
    expect(offline.status).toBe(0);
    expect(offline.stdout).toMatch(/writes planned: 7 DynamoDB items, 0 S3 objects/);
    expect(offline.stdout).toMatch(/Nothing written/);
  }, 60_000);
});

describe('P-10: every corpus record round-trips through DynamoDB marshalling with an identical contentHash', () => {
  it('direct marshall/unmarshall with the production options', () => {
    for (const r of RAW) {
      const o = OfficialOrder.parse(r);
      const back = unmarshall(marshall({ order: o }, DOCUMENT_MARSHALL_OPTIONS)) as { order: unknown };
      expect(contentHash(back.order), String(r.orderId)).toBe(contentHash(o));
    }
  });

  it('published through the document client and read back by the runtime repository', async () => {
    const { ddb, target, writer } = setup();
    await apply(await plan(input(), target), input(), writer);
    const repo = new DynamoOrderRepository(ddb.doc, NAMES.ordersTable);
    for (const r of RAW) {
      const o = OfficialOrder.parse(r);
      const stored = await repo.get(String(r.orderId));
      expect(stored, String(r.orderId)).not.toBeNull();
      expect(stored!.contentHash).toBe(contentHash(o));
      expect(contentHash(stored!.order)).toBe(contentHash(o));
      expect(OfficialOrder.parse(stored!.order)).toEqual(o);
    }
  });
});

describe('P-09: corpus records validate against OpenAPI OrderPublic (Ajv)', () => {
  const ref = `${SPEC_ID}#/components/schemas/OrderPublic`;

  it('each record, as published (with verdictEligible and revision), validates', async () => {
    const { ddb, target, writer } = setup();
    await apply(await plan(input(), target), input(), writer);
    for (const r of RAW) {
      const item = unmarshall(ddb.items.get(`ksh-dev-orders|ORDER#${r.orderId}|CURRENT`) as never) as { order: Record<string, unknown>; verdictEligible: boolean; revision: number };
      expect(check(ref, { ...item.order, verdictEligible: item.verdictEligible, revision: item.revision }), String(r.orderId)).toBe('');
    }
  });

  it('each record, as served by GET /v1/orders/{orderId}, validates', async () => {
    const orders = new MemoryOrderRepository();
    for (const r of RAW) await orders.put(OfficialOrder.parse(r), 0, { stage: 'dev', now: NOW });
    const local = await createLocalApp({ config: loadConfig({}), orders, reader: { read: async () => ({ pages: [] }) } as never, localUploadBase: 'http://127.0.0.1:1' });
    for (const r of RAW) {
      const res = await local.app.handle({ method: 'GET', path: `/v1/orders/${r.orderId}`, query: new URLSearchParams(), body: null, ip: '127.0.0.1', requestId: 'p09' });
      expect(res.status).toBe(200);
      const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
      expect(check(ref, body), String(r.orderId)).toBe('');
    }
  });
});

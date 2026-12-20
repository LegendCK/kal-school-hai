// Mode B integration check against the REAL S3, DynamoDB and SSM (in the project Region) and the running local app
// (npm run aws:start). Run through `npm run aws:check`, which supplies the dedicated role's temporary credentials.
// Bounded: one pass, three checks through the app, test records cleaned up afterwards. Prints no credentials or
// secret values. This is NOT a deployed-Lambda test: the functions run under SAM Local.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadConfig } from '../../services/api/src/config.js';
import { createDocumentClient, createLambdaClient, createS3Client, createSsmClient } from '../../services/api/src/adapters/aws/clients.js';
import { DynamoOrderRepository, DynamoVerificationRepository } from '../../services/api/src/adapters/aws/dynamo.js';
import { S3BlobStore, S3UploadSigner } from '../../services/api/src/adapters/aws/s3.js';
import { SsmFlags, readSecureParameter } from '../../services/api/src/adapters/aws/ssm.js';
import { DynamoUploadRepository } from '../../services/api/src/adapters/aws/uploads.js';
import { ConditionFailed } from '../../services/api/src/adapters/ports.js';
import { InvokeCommand } from '@aws-sdk/client-lambda';

const ROOT = join(import.meta.dirname, '..', '..');
const API = 'http://127.0.0.1:3000';
const ORIGIN = 'http://127.0.0.1:5173';
const envFile = process.argv[2];
if (!envFile) throw new Error('usage: check.ts <env.sam-aws-data.json>');
const p = (JSON.parse(readFileSync(envFile, 'utf8')) as { Parameters: Record<string, string> }).Parameters;

// The host side of Mode B: the same settings as the containers, with the local opt-in and the host's endpoint.
const config = loadConfig({ ...p, ADAPTERS: 'sam-aws-data', KSH_ALLOW_AWS_DATA: '1', KSH_LOCAL_LAMBDA_ENDPOINT: 'http://127.0.0.1:3001', AWS_REGION: p.KSH_EXPECTED_REGION, AWS_EC2_METADATA_DISABLED: 'true' });
const doc = createDocumentClient(config);
const s3 = createS3Client(config);
const ssm = createSsmClient(config);
const bucket = p.BUCKET_DATA!;

const results: { area: string; check: string; ok: boolean; note?: string }[] = [];
async function check(area: string, name: string, fn: () => Promise<string | void>) {
  try {
    const note = await fn();
    results.push({ area, check: name, ok: true, ...(note ? { note } : {}) });
  } catch (e) {
    results.push({ area, check: name, ok: false, note: (e as Error).message.slice(0, 300) });
  }
}
// Responses and stored records are read loosely here: the check asserts on the fields it needs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${API}${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : null });
  const text = await r.text();
  return { status: r.status, body: text ? (JSON.parse(text) as Loose) : null };
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function postUpload(target: { url: string; fields: Record<string, string> }, bytes: Uint8Array, type: string) {
  const form = new FormData();
  for (const [k, v] of Object.entries(target.fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(bytes)], { type }), 'upload');
  return fetch(target.url, { method: 'POST', body: form, headers: { origin: ORIGIN } });
}

/** One full check through the app: upload ticket, presigned POST into S3, verification, local processing, result. */
async function runSample(file: string, query: Record<string, unknown>) {
  const bytes = new Uint8Array(readFileSync(join(ROOT, 'apps/web/public/samples', file)));
  const t = await api('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: bytes.byteLength, sha256: sha(bytes) }, renders: [] });
  assert(t.status === 201 || t.status === 200, `POST /v1/uploads -> ${t.status} ${JSON.stringify(t.body)}`);
  const up = await postUpload(t.body, bytes, 'image/png');
  assert(up.status === 204 || up.status === 201 || up.status === 200, `presigned POST -> ${up.status} ${await up.text()}`);
  const cors = up.headers.get('access-control-allow-origin');
  const clientRequestId = randomUUID();
  const v = await api('POST', '/v1/verifications', { uploadId: t.body.uploadId, clientRequestId, uiLanguage: 'en', query: { districtCode: 'UP-LKO', ...query } });
  assert(v.status === 202, `POST /v1/verifications -> ${v.status} ${JSON.stringify(v.body)}`);
  const id = v.body.verificationId as string;
  const t0 = Date.now();
  let status = '';
  while (Date.now() - t0 < 240_000) {
    const s = await api('GET', `/v1/verifications/${id}/status`);
    status = s.body?.status;
    if (status === 'COMPLETE' || status === 'FAILED') break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { id, uploadId: t.body.uploadId as string, status, cors, seconds: Math.round((Date.now() - t0) / 1000), url: t.body.url as string, key: t.body.fields.key as string };
}

const cleanup: string[] = [];

// ---------------- SSM
await check('SSM', 'runtime flags read (/ksh/localdev/flags)', async () => {
  const f = await new SsmFlags(ssm, p.FLAGS_PARAM!).get();
  assert(f.pause === false, 'pause flag should be false');
  return `pause=${f.pause}`;
});
await check('SSM', 'SecureString read and decrypted (value not shown)', async () => {
  const v = await readSecureParameter(ssm, p.IP_HASH_SECRET_PARAM!);
  assert(/^[0-9a-f]{64}$/.test(v), 'unexpected secret shape');
  return 'length 64, hex';
});
await check('SSM', 'the role cannot read another parameter', async () => {
  try {
    await readSecureParameter(ssm, '/ksh/dev/ip-hash-secret');
  } catch (e) {
    const n = (e as { name?: string }).name ?? '';
    assert(/AccessDenied/i.test(n) || /not authorized/i.test((e as Error).message), `expected AccessDenied, got ${n}`);
    return 'AccessDenied';
  }
  throw new Error('read succeeded');
});

// ---------------- DynamoDB tickets (direct, with the app's repository)
await check('DynamoDB', 'upload ticket put, get, single use, delete', async () => {
  const uploads = new DynamoUploadRepository(doc, p.TABLE_VERIFICATIONS!);
  const uploadId = `upl_${randomUUID().replace(/-/g, '').slice(0, 22)}`;
  const now = new Date();
  const rec = { uploadId, createdAt: now.toISOString(), expiresAt: Math.floor(now.getTime() / 1000) + 600, ticketExpiresAt: Math.floor(now.getTime() / 1000) + 600, usedBy: null, original: { contentType: 'image/png', sizeBytes: 1, sha256: '0'.repeat(64) }, renders: [] };
  await uploads.put(rec as never);
  const got = await uploads.get(uploadId, now);
  assert(got?.uploadId === uploadId, 'ticket not read back');
  await uploads.markUsed(uploadId, 'ver_check000000000000000001');
  let second = 'allowed';
  try {
    await uploads.markUsed(uploadId, 'ver_check000000000000000002');
  } catch (e) {
    if (e instanceof ConditionFailed) second = 'refused';
  }
  assert(second === 'refused', 'a used ticket was accepted again');
  await uploads.delete(uploadId);
  assert((await uploads.get(uploadId, now)) === null, 'ticket not deleted');
  return 'second use refused (conditional update)';
});
await check('DynamoDB', 'saved orders through gsi1 (district query) and by id', async () => {
  const orders = new DynamoOrderRepository(doc, p.TABLE_ORDERS!);
  const list = await orders.listByDistrict('UP-LKO');
  assert(list.length === 4, `expected 4 orders, got ${list.length}`);
  const one = await orders.get('lko-dm-20261217-timing-01');
  assert(one?.order.orderId === 'lko-dm-20261217-timing-01', 'order by id missing');
  return `${list.length} orders (2 saved + 2 SYNTHETIC)`;
});

// ---------------- S3 (direct)
await check('S3', 'object put, get, private to unsigned requests, delete', async () => {
  const blobs = new S3BlobStore(s3, bucket);
  const prefix = `uploads/check-${randomUUID()}/`;
  await blobs.put(`${prefix}x.bin`, new TextEncoder().encode('check'));
  const back = await blobs.get(`${prefix}x.bin`);
  assert(back && new TextDecoder().decode(back) === 'check', 'object not read back');
  const anon = await fetch(`https://${bucket}.s3.${p.KSH_EXPECTED_REGION}.amazonaws.com/${prefix}x.bin`);
  assert(anon.status === 403, `unsigned GET returned ${anon.status}`);
  await blobs.deletePrefix(prefix);
  assert((await blobs.get(`${prefix}x.bin`)) === null, 'object not deleted');
  return 'unsigned GET -> 403';
});
await check('S3', 'presigned POST refuses a wrong content type (policy enforced by S3)', async () => {
  const signer = new S3UploadSigner(s3, bucket);
  const key = `uploads/check-${randomUUID()}/original`;
  const t = await signer.sign(key, { contentType: 'image/png', maxBytes: 10, expiresInSeconds: 60 });
  const r = await postUpload({ url: t.url, fields: { ...t.fields, 'Content-Type': 'text/plain' } }, new TextEncoder().encode('x'), 'text/plain');
  assert(r.status === 403, `expected 403, got ${r.status}`);
  return '403 (policy condition)';
});

// ---------------- Local Lambda (direct invoke, Event)
await check('Local Lambda', 'asynchronous invoke (Event) to SAM local endpoint', async () => {
  const lambda = createLambdaClient(config);
  const r = await lambda.send(new InvokeCommand({ FunctionName: 'ProcessFunction', InvocationType: 'Event', Payload: new TextEncoder().encode('{"probe":true}') }));
  assert(r.StatusCode === 202, `StatusCode ${r.StatusCode}`);
  return '202 from 127.0.0.1:3001';
});

// ---------------- Full workflow through the app (SAM local API -> SAM local Lambda -> real data services)
const verifications = new DynamoVerificationRepository(doc, p.TABLE_VERIFICATIONS!);
await check('Workflow', 'Sample 2: upload to S3, local processing, CONFLICT stored in DynamoDB and returned', async () => {
  const r = await runSample('sample-conflict.png', { targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' });
  cleanup.push(r.id);
  assert(r.cors === ORIGIN, `S3 CORS header ${r.cors}`);
  assert(new URL(r.url).hostname === `${bucket}.s3.${p.KSH_EXPECTED_REGION}.amazonaws.com`, `upload went to ${r.url}`);
  assert(r.status === 'COMPLETE', `status ${r.status}`);
  const res = await api('GET', `/v1/verifications/${r.id}`);
  assert(res.body?.result?.verdict === 'CONFLICT', `verdict ${res.body?.result?.verdict}`);
  const stored = (await verifications.get(r.id, new Date())) as Loose;
  assert(stored?.status === 'COMPLETE' && stored.result?.verdict === 'CONFLICT', 'DynamoDB item does not hold the result');
  const ocr = stored.document?.ocrKey ? await new S3BlobStore(s3, bucket).get(stored.document.ocrKey) : null;
  assert(ocr && ocr.byteLength > 0, 'OCR output not in S3');
  const ev = await api('GET', `/v1/verifications/${r.id}/evidence`);
  assert(ev.status === 200, `evidence ${ev.status}`);
  const order = await api('GET', '/v1/orders/lko-dm-20261217-timing-01');
  assert(order.status === 200 && order.body?.orderId === 'lko-dm-20261217-timing-01', `order ${order.status}`);
  const again = await api('POST', '/v1/verifications', { uploadId: r.uploadId, clientRequestId: randomUUID(), uiLanguage: 'en', query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' } });
  assert(again.status === 404, `reusing the upload ticket gave ${again.status}`);
  return `${r.seconds}s to COMPLETE; result, OCR output, evidence and saved order read back; ticket reuse -> 404`;
});
await check('Workflow', 'Sample 7: REVIEW_REQUIRED, typed date gives an assisted MATCH (original kept)', async () => {
  const r = await runSample('sample-missing-date.png', { targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' });
  cleanup.push(r.id);
  assert(r.status === 'COMPLETE', `status ${r.status}`);
  const res = await api('GET', `/v1/verifications/${r.id}`);
  assert(res.body?.result?.verdict === 'REVIEW_REQUIRED', `verdict ${res.body?.result?.verdict}`);
  const c = await api('POST', `/v1/verifications/${r.id}/corrections`, { field: 'issueDate', value: '2026-12-17' });
  assert(c.status === 200 || c.status === 201, `corrections ${c.status} ${JSON.stringify(c.body)}`);
  const review = await api('GET', `/v1/verifications/${r.id}/review`);
  assert(review.body?.assistedResult?.verdict === 'MATCH', `assisted ${review.body?.assistedResult?.verdict}`);
  assert(review.body?.result?.verdict === 'REVIEW_REQUIRED', 'original result changed');
  return `${r.seconds}s; assisted MATCH, original REVIEW_REQUIRED`;
});
await check('Workflow', 'unsupported file: bytes that are not the declared PNG are refused', async () => {
  const bytes = new TextEncoder().encode('%PDF-1.4 not a png');
  const t = await api('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: bytes.byteLength, sha256: sha(bytes) }, renders: [] });
  assert(t.status === 201 || t.status === 200, `uploads ${t.status}`);
  const up = await postUpload(t.body, bytes, 'image/png');
  assert(up.status < 300, `presigned POST ${up.status}`);
  const v = await api('POST', '/v1/verifications', { uploadId: t.body.uploadId, clientRequestId: randomUUID(), uiLanguage: 'en', query: { districtCode: 'UP-LKO', targetDate: '2026-12-21', classLevel: 5, schoolCategory: 'GOVERNMENT' } });
  assert(v.status === 415 || v.status === 400 || v.status === 422, `expected a refusal, got ${v.status} ${JSON.stringify(v.body)}`);
  return `${v.status} ${v.body?.error?.code ?? ''}`;
});

// ---------------- Cleanup through the app's own delete (record and uploaded files)
await check('Cleanup', 'test checks deleted (DELETE /v1/verifications/{id}); record and uploads gone', async () => {
  for (const id of cleanup) {
    const d = await api('DELETE', `/v1/verifications/${id}`);
    assert(d.status === 204 || d.status === 200, `delete ${id} -> ${d.status}`);
    const g = await api('GET', `/v1/verifications/${id}`);
    assert(g.status === 404, `after delete ${id} -> ${g.status}`);
  }
  return `${cleanup.length} deleted`;
});

const width = Math.max(...results.map((r) => r.check.length));
console.log(`\nMode B integration check (real S3, DynamoDB, SSM in ${p.KSH_EXPECTED_REGION}; functions under SAM Local)\n`);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.area.padEnd(12)} ${r.check.padEnd(width)}  ${r.note ?? ''}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

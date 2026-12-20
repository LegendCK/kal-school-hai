// T-16: the AWS-proof smoke script, tested without any deployment. HTTP is a stub; nothing leaves the machine.
// The rule under test: a check that cannot run is SKIPPED with its reason, and a SKIPPED check is never a pass.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { compareResources, parseSamResources, runSmoke, summarize, templateLogicalIds, type CheckResult, type SmokeOptions } from '../../scripts/smoke.js';

const ROOT = join(import.meta.dirname, '..', '..');
const IDS = templateLogicalIds(ROOT);
const REGION = 'test-region-1';
const base = (o: Partial<SmokeOptions> = {}): SmokeOptions => ({ baseUrl: null, confirmed: false, sample: null, query: null, deployedIds: null, templateIds: IDS, pollMs: 1, timeoutMs: 200, ...o });

const res = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers });

/** A stub of a deployed stack's responses; `runtime` lets a test pretend to be the local dev server. */
function deployed(runtime = 'AWS_Lambda_nodejs26.x') {
  const aws = { 'apigw-requestid': 'a1', 'x-ksh-region': REGION, 'x-ksh-runtime': runtime, 'x-amz-cf-id': 'cf1' };
  return vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const m = init?.method ?? 'GET';
    if (u.hostname.endsWith('.amazonaws.com')) return new Response(null, { status: 204, headers: { 'x-amz-request-id': 's3-1' } });
    if (u.pathname === '/') return new Response('<html></html>', { status: 200, headers: { 'x-amz-cf-id': 'cf1' } });
    if (u.pathname === '/v1/health') return res(200, { status: 'ok', deployment: { adapters: 'aws', region: REGION } }, aws);
    if (u.pathname === '/v1/ready') return res(200, { status: 'ready' }, aws);
    if (u.pathname === '/v1/uploads' && m === 'POST') return res(201, { uploadId: 'upl_AAAAAAAAAAAAAAAAAAAAAA', url: `https://bucket.s3.${REGION}.amazonaws.com/`, method: 'POST', fields: { key: 'k' } }, aws);
    if (u.pathname === '/v1/verifications' && m === 'POST') return res(202, { verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA' }, { ...aws, 'x-ksh-request-id': 'api-1' });
    if (u.pathname.endsWith('/status')) return res(200, { status: 'COMPLETE' }, aws);
    if (u.pathname.startsWith('/v1/verifications/')) return res(200, { processing: { lambdaRequestId: 'worker-1', runtime, region: REGION, ocrProvider: 'tesseract' }, result: { verdict: 'MATCH' } }, aws);
    return res(404, { error: { code: 'NOT_FOUND' } });
  });
}
const sample = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), contentType: 'image/png' as const };
const query = { districtCode: 'UP-LKO', classLevel: 5, schoolCategory: 'PRIMARY', targetDate: '2026-12-18' };
const byId = (r: CheckResult[]) => Object.fromEntries(r.map((x) => [x.id, x.status]));

describe('smoke: SKIPPED is never a pass', () => {
  it('with no deployment every one of the 12 checks is SKIPPED with a reason, and nothing is fetched', async () => {
    const f = vi.fn();
    const r = await runSmoke(base(), f);
    expect(r.map((x) => x.id)).toEqual(Array.from({ length: 12 }, (_, i) => `AWS-${String(i + 1).padStart(2, '0')}`));
    expect(r.every((x) => x.status === 'SKIPPED' && x.detail.length > 10)).toBe(true);
    expect(f).not.toHaveBeenCalled();
    expect(summarize(r)).toMatchObject({ passed: 0, skipped: 12, exitCode: 2 });
    expect(summarize(r).verdict).toMatch(/INCOMPLETE.*not a pass/);
  });

  it('a base URL without the owner confirmation fetches nothing', async () => {
    const f = vi.fn();
    const r = await runSmoke(base({ baseUrl: 'https://d111111abcdef8.cloudfront.net' }), f);
    expect(f).not.toHaveBeenCalled();
    expect(r.every((x) => x.status === 'SKIPPED')).toBe(true);
  });

  it('eleven passes and one skip is INCOMPLETE (exit 2), any failure is FAILED (exit 1), only 12 passes is 0', () => {
    const mk = (s: CheckResult['status'][]) => s.map((status, i) => ({ id: `AWS-${i + 1}`, status, detail: '' }));
    expect(summarize(mk([...Array(11).fill('PASS'), 'SKIPPED']))).toMatchObject({ exitCode: 2, passed: 11 });
    expect(summarize(mk([...Array(10).fill('PASS'), 'SKIPPED', 'FAIL']))).toMatchObject({ exitCode: 1 });
    expect(summarize(mk(Array(12).fill('PASS')))).toMatchObject({ exitCode: 0 });
    expect(summarize(mk(Array(11).fill('PASS')))).toMatchObject({ exitCode: 2 });
  });
});

describe('smoke: check logic against stubbed responses', () => {
  it('a deployed-looking stack passes AWS-01..AWS-07; credential checks stay SKIPPED', async () => {
    const r = await runSmoke(base({ baseUrl: 'https://d1.cloudfront.net', confirmed: true, sample, query }), deployed());
    expect(byId(r)).toMatchObject({ 'AWS-01': 'PASS', 'AWS-02': 'PASS', 'AWS-03': 'PASS', 'AWS-04': 'PASS', 'AWS-05': 'PASS', 'AWS-06': 'PASS', 'AWS-07': 'PASS' });
    for (const id of ['AWS-08', 'AWS-09', 'AWS-10', 'AWS-11', 'AWS-12']) expect(byId(r)[id], id).toBe('SKIPPED');
    expect(summarize(r).exitCode).toBe(2);
  });

  it('responses from a non-Lambda runtime fail AWS-02 and AWS-07 instead of passing', async () => {
    const r = await runSmoke(base({ baseUrl: 'https://d1.cloudfront.net', confirmed: true, sample, query }), deployed(`node-v26.15.1`));
    expect(byId(r)['AWS-02']).toBe('FAIL');
    expect(byId(r)['AWS-07']).toBe('FAIL');
    expect(summarize(r).exitCode).toBe(1);
  });

  it('without a sample, the upload and processing checks are SKIPPED, not passed', async () => {
    const r = await runSmoke(base({ baseUrl: 'https://d1.cloudfront.net', confirmed: true }), deployed());
    for (const id of ['AWS-04', 'AWS-05', 'AWS-06', 'AWS-07']) expect(byId(r)[id], id).toBe('SKIPPED');
  });
});

describe('smoke AWS-12: sam list resources against the template', () => {
  const generated = ['PublicApiFunctionRole', 'AdminApiFunctionRole', 'ProcessFunctionRole', 'PublicApiFunctionHealthPermission', 'HttpApiApiGatewayDefaultStage', 'ProcessFunctionEventInvokeConfig', 'OcrRuntimeLayer3f2a9c1b0d'];
  const deployedIds = [...IDS.filter((x) => x !== 'OcrRuntimeLayer' && x !== 'BedrockFallbackAlarm'), ...generated];

  it('template resources plus SAM-generated ones pass (a conditional alarm that is off is not missing)', () => {
    expect(compareResources(IDS, deployedIds)).toMatchObject({ status: 'PASS' });
  });

  it('a missing or an undeclared resource fails', () => {
    expect(compareResources(IDS, deployedIds.filter((x) => x !== 'OpsTable'))).toMatchObject({ status: 'FAIL', detail: expect.stringContaining('OpsTable') });
    expect(compareResources(IDS, [...deployedIds, 'StrayBucket'])).toMatchObject({ status: 'FAIL', detail: expect.stringContaining('StrayBucket') });
  });

  it('parses the JSON printed by sam list resources', () => {
    expect(parseSamResources(JSON.stringify([{ LogicalResourceId: 'OrdersTable', PhysicalResourceId: 'ksh-dev-orders' }]))).toEqual(['OrdersTable']);
    expect(() => parseSamResources('{}')).toThrow();
  });
});

describe('smoke CLI with no deployment', () => {
  it('prints 12 SKIPPED checks and exits 2 (incomplete), with no network', () => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '' };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    const r = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', 'smoke.ts')], { cwd: ROOT, env, encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stdout.match(/^SKIPPED/gm)).toHaveLength(12);
    expect(r.stdout).toMatch(/0 passed, 0 failed, 12 skipped\. INCOMPLETE/);
  }, 60_000);

  it('refuses a local base URL', () => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '' };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    const r = spawnSync(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', 'smoke.ts'), '--base-url', 'http://127.0.0.1:8787'], { cwd: ROOT, env, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/not a local server/);
  }, 60_000);
});

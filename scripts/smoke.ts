// AWS-proof smoke checks AWS-01..AWS-12 (AWS_COMPLIANCE_AUDIT 6, T-16). Usage:
//   npm run smoke                                                    no deployment: every check SKIPPED, no network
//   npm run smoke -- --sam-resources resources.json                  AWS-12 only, from a saved `sam list resources --output json`
//   KSH_LIVE_AWS_CONFIRM=smoke npm run smoke -- --base-url https://<distribution>.cloudfront.net \
//       [--sample <png> --query '{"districtCode":"UP-LKO","classLevel":5,"schoolCategory":"PRIMARY","targetDate":"2026-12-18"}'] \
//       [--sam-resources resources.json]
//
// A check whose capability is not deployed, or that needs owner credentials, is reported as SKIPPED with its reason.
// A SKIPPED check is never counted as passed: the run passes (exit 0) only when all twelve checks ran and passed;
// any FAIL exits 1; otherwise (something skipped) it exits 2, "incomplete". HTTP checks contact the deployed stack, so
// they are OWNER-RUN ONLY and need KSH_LIVE_AWS_CONFIRM=smoke; they never run in CI, tests or by an agent.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';

export type Status = 'PASS' | 'FAIL' | 'SKIPPED';
export interface CheckResult {
  id: string;
  status: Status;
  detail: string;
}

export interface SmokeOptions {
  baseUrl: string | null;
  confirmed: boolean;
  sample: { bytes: Uint8Array; contentType: 'image/png' | 'image/jpeg' } | null;
  query: Record<string, unknown> | null;
  /** Logical IDs from `sam list resources`, or null when no file was given. */
  deployedIds: string[] | null;
  templateIds: string[];
  /** Polling for AWS-06 (defaults: every 3 s for 90 s). */
  pollMs?: number;
  timeoutMs?: number;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Owner-run credential checks: the script prints the command; it never runs AWS CLI calls itself. */
const CREDENTIAL_CHECKS: Record<string, string> = {
  'AWS-08': 'aws dynamodb get-item --table-name ksh-<s>-verifications --key \'{"pk":{"S":"VER#<id>"},"sk":{"S":"V"}}\'',
  'AWS-09': 'aws s3api head-object --bucket <DataBucketName> --key ocr/<sha>.json',
  'AWS-10': 'KSH_LIVE_AWS_CONFIRM=audit-iam scripts/audit-iam.sh --profile <p> --stack <stack>',
  'AWS-11': 'aws budgets describe-budgets --account-id <acct>; aws lambda get-function-concurrency --function-name ksh-<s>-process',
};

/** Resources SAM adds at deploy time beside the template's own logical IDs. */
const SAM_GENERATED = /^(PublicApiFunction|AdminApiFunction|ProcessFunction)(Role|[A-Za-z0-9]*Permission|EventInvokeConfig|Aliaslive|Version[0-9a-f]*)$|^HttpApi(ApiGatewayDefaultStage|Stage)$|^OcrRuntimeLayer[0-9a-f]+$/;

export function compareResources(templateIds: string[], deployedIds: string[]): CheckResult {
  const deployed = new Set(deployedIds);
  const missing = templateIds.filter((id) => !deployed.has(id) && !(id === 'OcrRuntimeLayer' && deployedIds.some((d) => /^OcrRuntimeLayer[0-9a-f]+$/.test(d))));
  const undeclared = deployedIds.filter((id) => !templateIds.includes(id) && !SAM_GENERATED.test(id));
  // A conditional resource (BedrockFallbackAlarm) is absent when its condition is off; that is not a mismatch.
  const realMissing = missing.filter((id) => id !== 'BedrockFallbackAlarm');
  if (realMissing.length || undeclared.length) {
    return { id: 'AWS-12', status: 'FAIL', detail: `missing: [${realMissing.join(', ')}]; undeclared: [${undeclared.join(', ')}]` };
  }
  return { id: 'AWS-12', status: 'PASS', detail: `${templateIds.length - missing.length} template resources deployed; no undeclared resource` };
}

export async function runSmoke(opts: SmokeOptions, fetchImpl: Fetch): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const skip = (id: string, detail: string) => results.push({ id, status: 'SKIPPED', detail });
  const record = (id: string, ok: boolean, detail: string) => results.push({ id, status: ok ? 'PASS' : 'FAIL', detail });
  const live = opts.baseUrl !== null && opts.confirmed;
  const noDeploy = opts.baseUrl === null ? 'no deployment given (--base-url); M2-live is deferred' : 'not confirmed (KSH_LIVE_AWS_CONFIRM=smoke is owner-only)';

  let region: string | null = null;
  let verificationId: string | null = null;
  let postRequestId: string | null = null;

  const get = async (path: string, init?: RequestInit) => fetchImpl(new URL(path, opts.baseUrl!).href, { redirect: 'manual', ...init });

  // AWS-01: the site through CloudFront.
  if (!live) skip('AWS-01', noDeploy);
  else {
    const r = await get('/');
    record('AWS-01', r.status === 200 && r.headers.has('x-amz-cf-id'), `GET / -> ${r.status}, x-amz-cf-id ${r.headers.has('x-amz-cf-id') ? 'present' : 'absent'}`);
  }

  // AWS-02: health through CloudFront, served by API Gateway and Lambda nodejs, aws adapters.
  if (!live) skip('AWS-02', noDeploy);
  else {
    const r = await get('/v1/health');
    const body = (await r.json().catch(() => null)) as { deployment?: { adapters?: string; region?: string } } | null;
    region = body?.deployment?.region ?? null;
    const runtime = r.headers.get('x-ksh-runtime') ?? '';
    const ok =
      r.status === 200 &&
      r.headers.has('apigw-requestid') &&
      r.headers.get('x-ksh-region') !== null &&
      r.headers.get('x-ksh-region') === region &&
      runtime.startsWith('AWS_Lambda_nodejs') &&
      body?.deployment?.adapters === 'aws';
    record('AWS-02', ok, `status ${r.status}, runtime ${runtime || '-'}, region ${region ?? '-'}, adapters ${body?.deployment?.adapters ?? '-'}`);
  }

  // AWS-03: readiness of the three tables and the data bucket.
  if (!live) skip('AWS-03', noDeploy);
  else {
    const r = await get('/v1/ready');
    const body = (await r.json().catch(() => null)) as { status?: string } | null;
    record('AWS-03', r.status === 200 && body?.status === 'ready', `status ${r.status}, ${JSON.stringify(body)}`);
  }

  // AWS-04..AWS-07: upload to S3 and process on Lambda (need a sample and a query).
  const flow = !live ? noDeploy : !opts.sample || !opts.query ? 'needs --sample <image> and --query <json>' : null;
  type Ticket = { uploadId: string; url: string; method: string; fields: Record<string, string> };
  let ticket: Ticket | null = null;
  if (flow) skip('AWS-04', flow);
  else {
    const sha256 = createHash('sha256').update(opts.sample!.bytes).digest('hex');
    const r = await get('/v1/uploads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contentType: opts.sample!.contentType, sizeBytes: opts.sample!.bytes.byteLength, sha256 }) });
    ticket = (await r.json().catch(() => null)) as Ticket | null;
    const host = ticket ? new URL(ticket.url).hostname : '';
    const ok = r.status === 201 && ticket?.method === 'POST' && region !== null && host.endsWith(`.s3.${region}.amazonaws.com`);
    record('AWS-04', ok, `status ${r.status}, upload host ${host || '-'}`);
    if (!ok) ticket = null;
  }

  if (flow || !ticket) skip('AWS-05', flow ?? 'AWS-04 did not give an S3 upload ticket');
  else {
    const form = new FormData();
    for (const [k, v] of Object.entries(ticket.fields)) form.append(k, v);
    form.append('file', new Blob([opts.sample!.bytes as Uint8Array<ArrayBuffer>], { type: opts.sample!.contentType }));
    const r = await fetchImpl(ticket.url, { method: 'POST', body: form });
    const ok = r.status === 204 && r.headers.has('x-amz-request-id');
    record('AWS-05', ok, `S3 POST -> ${r.status}, x-amz-request-id ${r.headers.has('x-amz-request-id') ? 'present' : 'absent'}`);
    if (!ok) ticket = null;
  }

  if (flow || !ticket) skip('AWS-06', flow ?? 'no uploaded sample');
  else {
    const r = await get('/v1/verifications', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uploadId: ticket.uploadId, clientRequestId: randomUUID(), uiLanguage: 'en', query: opts.query }) });
    postRequestId = r.headers.get('x-ksh-request-id');
    const created = (await r.json().catch(() => null)) as { verificationId?: string } | null;
    verificationId = created?.verificationId ?? null;
    let status = '';
    const deadline = Date.now() + (opts.timeoutMs ?? 90_000);
    while (r.status === 202 && verificationId && Date.now() < deadline) {
      const s = (await (await get(`/v1/verifications/${verificationId}/status`)).json().catch(() => null)) as { status?: string } | null;
      status = s?.status ?? '';
      if (status === 'COMPLETE' || status === 'FAILED') break;
      await new Promise((res) => setTimeout(res, opts.pollMs ?? 3000));
    }
    record('AWS-06', r.status === 202 && status === 'COMPLETE', `POST -> ${r.status}; final status ${status || '-'}`);
    if (status !== 'COMPLETE') verificationId = null;
  }

  if (flow || !verificationId) skip('AWS-07', flow ?? 'no completed verification');
  else {
    const v = (await (await get(`/v1/verifications/${verificationId}`)).json().catch(() => null)) as {
      processing?: { lambdaRequestId?: string; runtime?: string; region?: string; ocrProvider?: string };
      result?: { verdict?: string };
    } | null;
    const p = v?.processing;
    const ok = Boolean(p?.lambdaRequestId) && p?.lambdaRequestId !== postRequestId && (p?.runtime ?? '').startsWith('AWS_Lambda_') && p?.region === region && p?.ocrProvider === 'tesseract';
    record('AWS-07', ok, `lambdaRequestId ${p?.lambdaRequestId ? 'present' : 'absent'}, runtime ${p?.runtime ?? '-'}, region ${p?.region ?? '-'}, ocr ${p?.ocrProvider ?? '-'}, verdict ${v?.result?.verdict ?? '-'} (the Logs Insights part needs owner credentials)`);
  }

  for (const [id, cmd] of Object.entries(CREDENTIAL_CHECKS)) skip(id, `needs owner credentials; owner runs: ${cmd}`);

  // AWS-12: offline comparison of a saved `sam list resources` output with the template.
  if (!opts.deployedIds) skip('AWS-12', 'needs --sam-resources <file> from `sam list resources --stack-name ksh-<s> --output json` (owner-run after deployment); the documented inventory is checked locally by tests/m2/inventory.test.ts');
  else results.push(compareResources(opts.templateIds, opts.deployedIds));

  return results.sort((a, b) => a.id.localeCompare(b.id));
}

export function summarize(results: CheckResult[]): { passed: number; failed: number; skipped: number; exitCode: 0 | 1 | 2; verdict: string } {
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const skipped = results.filter((r) => r.status === 'SKIPPED').length;
  if (failed) return { passed, failed, skipped, exitCode: 1, verdict: 'FAILED' };
  if (skipped || passed !== 12) return { passed, failed, skipped, exitCode: 2, verdict: `INCOMPLETE: ${skipped} skipped (a skipped check is not a pass)` };
  return { passed, failed, skipped, exitCode: 0, verdict: 'PASSED: all 12 checks' };
}

/** Logical IDs from `sam list resources --output json` (an array of {LogicalResourceId, PhysicalResourceId}). */
export function parseSamResources(json: string): string[] {
  const data = JSON.parse(json) as { LogicalResourceId?: string }[];
  if (!Array.isArray(data)) throw new Error('expected the JSON array printed by sam list resources --output json');
  return data.map((r) => r.LogicalResourceId).filter((x): x is string => typeof x === 'string');
}

export function templateLogicalIds(root: string): string[] {
  // Intrinsic tags (!Ref, !Sub, ...) are kept as plain values: only the Resources keys are needed here.
  const anyTag = ['Ref', 'Sub', 'GetAtt', 'If', 'Equals', 'Or', 'And', 'Not', 'Select', 'Join', 'Split', 'Condition', 'FindInMap', 'Base64'].flatMap((n) => [
    { tag: `!${n}`, resolve: (v: unknown) => v },
    { tag: `!${n}`, collection: 'seq' as const, resolve: (v: unknown) => v },
    { tag: `!${n}`, collection: 'map' as const, resolve: (v: unknown) => v },
  ]);
  const t = parse(readFileSync(join(root, 'template.yaml'), 'utf8'), { customTags: anyTag as never }) as { Resources: Record<string, unknown> };
  return Object.keys(t.Resources).sort();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = join(import.meta.dirname, '..');
  const argv = process.argv.slice(2);
  const val = (f: string) => {
    const i = argv.indexOf(f);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  try {
    const baseUrl = val('--base-url') ?? null;
    if (baseUrl !== null) {
      const u = new URL(baseUrl);
      if (u.protocol !== 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('--base-url must be the deployed https distribution address, not a local server');
    }
    const samplePath = val('--sample');
    const sample = samplePath ? { bytes: new Uint8Array(readFileSync(samplePath)), contentType: (/\.jpe?g$/i.test(samplePath) ? 'image/jpeg' : 'image/png') as 'image/png' | 'image/jpeg' } : null;
    const q = val('--query');
    const resources = val('--sam-resources');
    const results = await runSmoke(
      {
        baseUrl,
        confirmed: process.env.KSH_LIVE_AWS_CONFIRM === 'smoke' && !process.env.CI && !process.env.VITEST,
        sample,
        query: q ? (JSON.parse(q) as Record<string, unknown>) : null,
        deployedIds: resources ? parseSamResources(readFileSync(resources, 'utf8')) : null,
        templateIds: templateLogicalIds(root),
      },
      (url, init) => fetch(url, init),
    );
    for (const r of results) console.log(`${r.status.padEnd(7)} ${r.id}  ${r.detail}`);
    const s = summarize(results);
    console.log(`\n${s.passed} passed, ${s.failed} failed, ${s.skipped} skipped. ${s.verdict}`);
    process.exit(s.exitCode);
  } catch (e) {
    console.error(`smoke: ${(e as Error).message}`);
    process.exit(1);
  }
}

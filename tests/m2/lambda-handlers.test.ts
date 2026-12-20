// M2 slice 1: Lambda entry points (API Gateway HTTP API v2 and the async worker invoke) and the AWS wiring.
// SDK calls are mocked; no AWS credentials exist in this environment (T1) and none are needed.
import { S3Client } from '@aws-sdk/client-s3';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AwsWiringError,
  LiveAwsRefused,
  S3UploadSigner,
  createAwsRuntime,
  ConfigError,
  createHttpHandler,
  createProcessHandler,
  failureLogEntry,
  loadConfig,
  once,
  toAppRequest,
  type AppRequest,
  type HttpApiEvent,
  type HttpResponse,
  type PageImageReader,
} from '@ksh/api';

const s3m = mockClient(S3Client);
const ddbm = mockClient(DynamoDBDocumentClient);
const lambdam = mockClient(LambdaClient);
const ssmm = mockClient(SSMClient);
afterEach(() => {
  s3m.reset();
  ddbm.reset();
  lambdam.reset();
  ssmm.reset();
  vi.restoreAllMocks();
});

const ctx = (id = 'req-public-1') => ({ awsRequestId: id });
const event = (method: string, rawPath: string, extra: Partial<HttpApiEvent> = {}): HttpApiEvent => ({ rawPath, requestContext: { http: { method, sourceIp: '203.0.113.9' } }, ...extra });
const stub: PageImageReader = { async readPage(page) { return { page, widthPx: 1, heightPx: 1, lines: [] }; } };

function fakeRuntime(handle: (req: AppRequest) => Promise<HttpResponse>) {
  const flush = vi.fn(async () => {});
  return { rt: { app: { handle: vi.fn(handle) }, queue: { flush }, region: 'test-region-1', runtime: 'AWS_Lambda_nodejs26.x' }, flush };
}
const ok = async (req: AppRequest): Promise<HttpResponse> => ({ status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'x-request-id': req.requestId }, body: { path: req.path } });

describe('HTTP API v2 event translation', () => {
  it('maps method, path, query, source IP, request id and a base64 body', () => {
    const req = toAppRequest(event('post', '/v1/uploads', { rawQueryString: 'a=1&b=two', body: Buffer.from('{"x":1}').toString('base64'), isBase64Encoded: true }), 'rid');
    expect(req).toMatchObject({ method: 'POST', path: '/v1/uploads', ip: '203.0.113.9', requestId: 'rid' });
    expect(req.query.get('b')).toBe('two');
    expect(new TextDecoder().decode(req.body!)).toBe('{"x":1}');
  });

  it('a plain body is read as UTF-8; no body is null', () => {
    expect(new TextDecoder().decode(toAppRequest(event('POST', '/p', { body: '{"é":1}' }), 'r').body!)).toBe('{"é":1}');
    expect(toAppRequest(event('GET', '/p'), 'r').body).toBeNull();
  });
});

describe('createHttpHandler', () => {
  it('returns the app response with x-ksh-request-id, x-ksh-region and x-ksh-runtime, then flushes the queue', async () => {
    const { rt, flush } = fakeRuntime(ok);
    const r = await createHttpHandler(async () => rt, () => true)(event('GET', '/v1/health'), ctx('lambda-req-7'));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ path: '/v1/health' });
    expect(r.headers).toMatchObject({ 'x-request-id': 'lambda-req-7', 'x-ksh-request-id': 'lambda-req-7', 'x-ksh-region': 'test-region-1', 'x-ksh-runtime': 'AWS_Lambda_nodejs26.x' });
    expect(r.isBase64Encoded).toBe(false);
    expect(flush).toHaveBeenCalledOnce();
  });

  it('a 204 has an empty body', async () => {
    const { rt } = fakeRuntime(async (req) => ({ status: 204, headers: { 'x-request-id': req.requestId }, body: null }));
    expect((await createHttpHandler(async () => rt, () => true)(event('DELETE', '/v1/verifications/x'), ctx())).body).toBe('');
  });

  it('paths the function does not serve get 404 without reaching the app', async () => {
    const { rt } = fakeRuntime(ok);
    const r = await createHttpHandler(async () => rt, (p) => !p.startsWith('/v1/admin/'))(event('POST', '/v1/admin/orders'), ctx('r1'));
    expect(r.statusCode).toBe(404);
    expect(JSON.parse(r.body)).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'r1' } });
    expect(rt.app.handle).not.toHaveBeenCalled();
  });

  it('an unexpected error is a generic 500 (no internals) and the queue is still flushed', async () => {
    const { rt, flush } = fakeRuntime(async () => {
      throw new Error('table ksh-dev-verifications exploded');
    });
    const r = await createHttpHandler(async () => rt, () => true)(event('GET', '/v1/health'), ctx('r2'));
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('ksh-dev');
    expect(JSON.parse(r.body).error).toEqual({ code: 'INTERNAL', message: 'Something went wrong', requestId: 'r2' });
    expect(flush).toHaveBeenCalledOnce();
  });

  it('a failed cold start answers 500 and is retried on the next invocation (once)', async () => {
    const { rt } = fakeRuntime(ok);
    const build = vi.fn().mockRejectedValueOnce(new Error('ssm down')).mockResolvedValue(rt);
    const handler = createHttpHandler(once(build), () => true);
    expect((await handler(event('GET', '/v1/health'), ctx())).statusCode).toBe(500);
    expect((await handler(event('GET', '/v1/health'), ctx())).statusCode).toBe(200);
    expect((await handler(event('GET', '/v1/health'), ctx())).statusCode).toBe(200);
    expect(build).toHaveBeenCalledTimes(2);
  });
});

describe('start-up failures are logged, the response stays generic', () => {
  it('a configuration or guard refusal is logged with its message; any other error by name only', () => {
    expect(failureLogEntry(new ConfigError('Invalid configuration: ADAPTERS: refused under SAM local emulation'), 'r1')).toEqual({
      msg: 'request failed before the app answered',
      lambdaRequestId: 'r1',
      error: 'ConfigError',
      detail: 'Invalid configuration: ADAPTERS: refused under SAM local emulation',
    });
    expect(failureLogEntry(new LiveAwsRefused('refused'), 'r2')).toMatchObject({ error: 'LiveAwsRefused', detail: 'refused' });
    const leaky = Object.assign(new Error('arn:aws:ssm:test-region-1:123456789012:parameter/secret value=abc'), { name: 'AccessDeniedException' });
    const e = failureLogEntry(leaky, 'r3');
    expect(e).toEqual({ msg: 'request failed before the app answered', lambdaRequestId: 'r3', error: 'AccessDeniedException' });
    expect(JSON.stringify(e)).not.toMatch(/arn:|123456789012|abc/);
  });

  it('the handler writes one log line for a failed cold start and answers the generic 500', async () => {
    const log = vi.fn();
    const handler = createHttpHandler(async () => {
      throw new ConfigError('Invalid configuration: TABLE_ORDERS missing');
    }, () => true, log);
    const r = await handler(event('GET', '/v1/health'), ctx('r9'));
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('TABLE_ORDERS');
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]![0]).toMatchObject({ lambdaRequestId: 'r9', error: 'ConfigError' });
  });
});

describe('createProcessHandler (worker entry)', () => {
  it("passes the worker's own context.awsRequestId to the pipeline and flushes any retry invoke", async () => {
    const process = vi.fn(async () => {});
    const flush = vi.fn(async () => {});
    const r = await createProcessHandler(async () => ({ process, queue: { flush } }))({ verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA' }, ctx('worker-req-9'));
    expect(r).toEqual({ status: 'done' });
    expect(process).toHaveBeenCalledWith('ver_AAAAAAAAAAAAAAAAAAAAAA', 'worker-req-9');
    expect(flush).toHaveBeenCalledOnce();
  });

  it.each([{}, { verificationId: 'x' }, { verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA', extra: 1 }, null, 'ver_AAAAAAAAAAAAAAAAAAAAAA'])('ignores a malformed event %#', async (e) => {
    const build = vi.fn();
    const log = vi.fn();
    expect(await createProcessHandler(build, log)(e, ctx('w'))).toEqual({ status: 'ignored' });
    expect(build).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith({ msg: 'process event ignored', lambdaRequestId: 'w' });
  });
});

const LAMBDA_ENV = {
  ADAPTERS: 'aws',
  AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x',
  AWS_REGION: 'test-region-1',
  STAGE: 'dev',
  TABLE_ORDERS: 'ksh-dev-orders',
  TABLE_VERIFICATIONS: 'ksh-dev-verifications',
  TABLE_OPS: 'ksh-dev-ops',
  BUCKET_DATA: 'ksh-dev-data',
  BUCKET_CORPUS: 'ksh-dev-corpus',
  PROCESS_FUNCTION_NAME: 'ksh-dev-process',
  IP_HASH_SECRET_PARAM: '/ksh/dev/ip-hash-secret',
};

describe('createAwsRuntime fails closed', () => {
  it('refuses the default memory configuration and a local aws configuration without the opt-in', async () => {
    await expect(createAwsRuntime(loadConfig({}))).rejects.toBeInstanceOf(LiveAwsRefused);
    await expect(createAwsRuntime({ ...loadConfig({}), ADAPTERS: 'aws' })).rejects.toBeInstanceOf(LiveAwsRefused);
    expect(ssmm.calls()).toHaveLength(0);
  });

  it('refuses a missing resource name, naming it', async () => {
    const { TABLE_OPS: _omit, ...env } = LAMBDA_ENV;
    await expect(createAwsRuntime(loadConfig(env), { reader: stub })).rejects.toThrow(new AwsWiringError('Missing configuration: TABLE_OPS'));
  });

  it('only the free Tesseract.js engine can be wired (no silent provider switch)', async () => {
    await expect(createAwsRuntime(loadConfig({ ...LAMBDA_ENV, OCR_PROVIDER: 'fixture' }), { reader: stub })).rejects.toBeInstanceOf(AwsWiringError);
  });

  it('a missing IP-hash secret stops the cold start', async () => {
    ssmm.on(GetParameterCommand).rejects(Object.assign(new Error('ParameterNotFound'), { name: 'ParameterNotFound' }));
    await expect(createAwsRuntime(loadConfig(LAMBDA_ENV), { reader: stub })).rejects.toThrow();
  });

  it('the Lambda entry modules build nothing at import, and in this (memory) environment answer 500', async () => {
    const pub = await import('../../services/api/src/handlers/public.js');
    const adm = await import('../../services/api/src/handlers/admin.js');
    const proc = await import('../../services/api/src/handlers/process.js');
    expect(ssmm.calls()).toHaveLength(0);
    expect((await pub.handler(event('GET', '/v1/health'), ctx())).statusCode).toBe(500);
    expect((await adm.handler(event('GET', '/v1/admin/orders'), ctx())).statusCode).toBe(500);
    await expect(proc.handler({ verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA' }, ctx())).rejects.toBeInstanceOf(LiveAwsRefused);
    expect([...ssmm.calls(), ...ddbm.calls(), ...s3m.calls(), ...lambdam.calls()]).toHaveLength(0);
  });
});

describe('AWS wiring end to end (mocked SDK)', () => {
  async function runtime() {
    ssmm.on(GetParameterCommand, { Name: '/ksh/dev/ip-hash-secret', WithDecryption: true }).resolves({ Parameter: { Value: 'test-secret' } });
    ssmm.on(GetParameterCommand, { Name: '/ksh/dev/flags' }).resolves({ Parameter: { Value: '{"pause":false}' } });
    const config = loadConfig(LAMBDA_ENV);
    const rt = await createAwsRuntime(config, { reader: stub });
    return createHttpHandler(async () => ({ ...rt, region: config.AWS_REGION ?? null, runtime: config.AWS_EXECUTION_ENV! }), (p) => !p.startsWith('/v1/admin/'));
  }

  it('GET /v1/health reports adapters "aws", the region and the Lambda runtime', async () => {
    const r = await (await runtime())(event('GET', '/v1/health'), ctx('h1'));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body).deployment).toEqual({ region: 'test-region-1', runtime: 'AWS_Lambda_nodejs26.x', adapters: 'aws', stage: 'dev', requestId: 'h1' });
    expect(r.headers['x-ksh-runtime']).toMatch(/^AWS_Lambda_nodejs/);
  });

  it('POST /v1/uploads stores the UPL# ticket in the verifications table and answers with presigned POST targets', async () => {
    const sign = vi.spyOn(S3UploadSigner.prototype, 'sign').mockImplementation(async (key) => ({ url: 'https://ksh-dev-data.s3.example/', fields: { key, Policy: 'p' } }));
    ddbm.on(UpdateCommand).resolves({ Attributes: { count: 1 } });
    ddbm.on(GetCommand).resolves({});
    ddbm.on(PutCommand).resolves({});
    const original = { contentType: 'application/pdf', sizeBytes: 2000, sha256: createHash('sha256').update('x').digest('hex'), pageCount: 1 };
    const renders = [{ page: 1, sizeBytes: 900, sha256: 'b'.repeat(64) }];
    const r = await (await runtime())(event('POST', '/v1/uploads', { body: JSON.stringify({ original, renders }) }), ctx('u1'));
    expect(r.statusCode).toBe(201);
    const t = JSON.parse(r.body);
    expect(t).toMatchObject({ method: 'POST', url: 'https://ksh-dev-data.s3.example/', maxBytes: 2000, fields: { key: `uploads/${t.uploadId}/original` } });
    expect(t.renders).toEqual([{ page: 1, url: 'https://ksh-dev-data.s3.example/', fields: { key: `uploads/${t.uploadId}/p1.png`, Policy: 'p' }, method: 'POST', maxBytes: 900 }]);
    expect(sign.mock.calls).toEqual([
      [`uploads/${t.uploadId}/original`, { contentType: 'application/pdf', maxBytes: 2000, expiresInSeconds: 600 }],
      [`uploads/${t.uploadId}/p1.png`, { contentType: 'image/png', maxBytes: 900, expiresInSeconds: 600 }],
    ]);
    const put = ddbm.commandCalls(PutCommand)[0]!.args[0].input;
    expect(put).toMatchObject({ TableName: 'ksh-dev-verifications', Item: { pk: `UPL#${t.uploadId}`, sk: 'U' } });
  });

  it('the local upload stand-in does not exist when deployed', async () => {
    const r = await (await runtime())(event('PUT', '/local-uploads/upl_AAAAAAAAAAAAAAAAAAAAAA/original'), ctx());
    expect(r.statusCode).toBe(404);
  });

  it('a signer failure is a generic 500', async () => {
    vi.spyOn(S3UploadSigner.prototype, 'sign').mockRejectedValue(new Error('no credentials'));
    ddbm.on(UpdateCommand).resolves({ Attributes: { count: 1 } });
    ddbm.on(GetCommand).resolves({});
    ddbm.on(PutCommand).resolves({});
    const original = { contentType: 'image/png', sizeBytes: 10, sha256: 'c'.repeat(64) };
    const r = await (await runtime())(event('POST', '/v1/uploads', { body: JSON.stringify({ original, renders: [] }) }), ctx());
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('credentials');
  });

  it('reads go to the orders table (district orders list)', async () => {
    ddbm.on(QueryCommand).resolves({ Items: [] });
    ddbm.on(GetCommand).resolves({});
    const r = await (await runtime())(event('GET', '/v1/districts/UP-LKO/orders'), ctx());
    expect(r.statusCode).toBe(200);
    expect(ddbm.commandCalls(QueryCommand).every((c) => c.args[0].input.TableName === 'ksh-dev-orders')).toBe(true);
    expect(ddbm.commandCalls(QueryCommand).length).toBeGreaterThan(0);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import type { OcrDocument, VerificationRecord } from '@ksh/shared';
import { A, B } from '../../../../tests/helpers.js';
import { ConfigError, loadConfig } from '../config.js';
import { contentHash } from './canonical.js';
import { DynamoOrderRepository, DynamoVerificationRepository } from './aws/dynamo.js';
import { MemoryOrderRepository, MemoryVerificationRepository } from './memory/index.js';
import { ConditionFailed } from './ports.js';
import { createOcrProvider, FixtureProvider, withFallback, type ProviderLoaders } from './ocr/factory.js';

const loaders = () => {
  const fake = (id: 'tesseract' | 'textract' | 'bedrock-vision') => ({ id, read: vi.fn(async () => ({ provider: id }) as never) });
  return { tesseract: vi.fn(() => fake('tesseract')), textract: vi.fn(() => fake('textract')), bedrockVision: vi.fn(() => fake('bedrock-vision')) } satisfies ProviderLoaders;
};

describe('cost and provider safety', () => {
  it('CS-01 defaults never construct Textract or Bedrock', () => {
    const cfg = loadConfig({});
    expect(cfg.OCR_PROVIDER).toBe('tesseract');
    expect(cfg.ENABLE_TEXTRACT).toBe(false);
    expect(cfg.ENABLE_BEDROCK).toBe(false);
    expect(cfg.BEDROCK_ENABLED).toBe(false);
    const l = loaders();
    const p = createOcrProvider(cfg, l);
    expect(p.id).toBe('tesseract');
    expect(l.textract).toHaveBeenCalledTimes(0);
    expect(l.bedrockVision).toHaveBeenCalledTimes(0);
    createOcrProvider(loadConfig({ OCR_PROVIDER: 'fixture' }), l);
    expect(l.textract).toHaveBeenCalledTimes(0);
    expect(l.bedrockVision).toHaveBeenCalledTimes(0);
  });

  it('CS-02 OCR_PROVIDER=textract without ENABLE_TEXTRACT fails at startup with a clear error', () => {
    expect(() => loadConfig({ OCR_PROVIDER: 'textract' })).toThrow(ConfigError);
    expect(() => loadConfig({ OCR_PROVIDER: 'textract' })).toThrow(/ENABLE_TEXTRACT=true/);
    expect(() => loadConfig({ OCR_PROVIDER: 'bedrock-vision' })).toThrow(/ENABLE_BEDROCK=true/);
    expect(() => loadConfig({ BEDROCK_ENABLED: 'true' })).toThrow(/ENABLE_BEDROCK=true/);
    expect(loadConfig({ OCR_PROVIDER: 'textract', ENABLE_TEXTRACT: 'true' }).OCR_PROVIDER).toBe('textract');
  });

  it('CS-03 a failing paid provider falls back to tesseract only', async () => {
    const l = loaders();
    const failing = { id: 'textract' as const, read: vi.fn(async () => Promise.reject(new Error('AccessDenied'))) };
    l.textract.mockReturnValue(failing as never);
    const p = createOcrProvider(loadConfig({ OCR_PROVIDER: 'textract', ENABLE_TEXTRACT: 'true', OCR_PROVIDER_FALLBACK: 'tesseract' }), l);
    const doc = await p.read({ s3Key: 'k', mimeType: 'image/png', pages: 1, sha256: 'x' });
    expect(doc.provider).toBe('tesseract');
    expect(l.bedrockVision).toHaveBeenCalledTimes(0);
    await expect(withFallback(failing as never, null).read({ s3Key: 'k', mimeType: 'image/png', pages: 1, sha256: 'x' })).rejects.toThrow();
  });

  it('memory adapters are refused inside Lambda', () => {
    expect(() => loadConfig({ ADAPTERS: 'memory', AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x' })).toThrow(/refused inside AWS Lambda/);
    expect(loadConfig({ ADAPTERS: 'memory' }).ADAPTERS).toBe('memory');
  });

  it('fixture provider returns recorded OCR by sha256', async () => {
    const doc: OcrDocument = { schemaVersion: '1', provider: 'fixture', providerVersion: 't', createdAt: 'x', meanConfidence: null, pages: [] };
    const p = new FixtureProvider(new Map([['abc', doc]]));
    expect(await p.read({ s3Key: 'k', mimeType: 'image/png', pages: 1, sha256: 'abc' })).toBe(doc);
    await expect(p.read({ s3Key: 'k', mimeType: 'image/png', pages: 1, sha256: 'nope' })).rejects.toThrow();
  });
});

const record = (over: Partial<VerificationRecord> = {}): VerificationRecord => ({
  verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA',
  uploadId: 'upl_AAAAAAAAAAAAAAAAAAAAAA',
  status: 'QUEUED',
  attempts: 0,
  failure: null,
  query: { districtCode: 'UP-LKO', classLevel: 5, schoolCategory: 'GOVERNMENT', targetDate: '2026-12-19' },
  uiLanguage: 'en',
  document: {},
  extraction: null,
  result: null,
  processing: null,
  engineVersion: 'engine-1.0.0',
  schemaVersion: '1',
  createdAt: '2026-12-19T06:00:00.000Z',
  updatedAt: '2026-12-19T06:00:00.000Z',
  startedAt: null,
  completedAt: null,
  expiresAt: Math.floor(Date.parse('2026-12-26T06:00:00Z') / 1000),
  ...over,
});

describe('in-memory repositories', () => {
  it('orders: revisions, no-op on unchanged content, revision mismatch', async () => {
    const repo = new MemoryOrderRepository();
    const opts = { stage: 'test' as const, now: '2026-12-19T00:00:00Z' };
    expect(await repo.put(A(), 0, opts)).toEqual({ revision: 1, changed: true });
    expect(await repo.put(A(), 1, opts)).toEqual({ revision: 1, changed: false });
    await expect(repo.put(A(), 0, opts)).rejects.toBeInstanceOf(ConditionFailed);
    await repo.put({ ...A(), notes: 'changed' }, 1, opts);
    expect((await repo.history(A().orderId)).map((r) => r.revision)).toEqual([1, 2]);
    await repo.put(B(), 0, opts);
    expect((await repo.listByDistrict('UP-LKO')).map((s) => s.order.issueDate)).toEqual(['2023-01-01', '2026-12-17']);
    expect((await repo.get(A().orderId))?.verdictEligible).toBe(true);
  });

  it('verifications: idempotent create, expired items not found', async () => {
    const repo = new MemoryVerificationRepository();
    expect(await repo.create(record(), 'req-1')).toEqual({ verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA', created: true });
    expect(await repo.create(record({ verificationId: 'ver_BBBBBBBBBBBBBBBBBBBBBB' }), 'req-1')).toEqual({ verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA', created: false });
    expect(await repo.get('ver_AAAAAAAAAAAAAAAAAAAAAA', new Date('2026-12-20T00:00:00Z'))).not.toBeNull();
    expect(await repo.get('ver_AAAAAAAAAAAAAAAAAAAAAA', new Date('2026-12-27T00:00:00Z'))).toBeNull();
  });

  it("worker start stores the worker's own awsRequestId, not the enqueuing request's id; redelivery is refused", async () => {
    const repo = new MemoryVerificationRepository();
    await repo.create(record(), 'req-1');
    const enqueuingRequestId = 'api-request-id-1111';
    const workerContext = { awsRequestId: 'worker-request-id-2222' };
    await repo.markWorkerStarted('ver_AAAAAAAAAAAAAAAAAAAAAA', { lambdaRequestId: workerContext.awsRequestId, startedAt: '2026-12-19T06:00:01Z', region: 'test-region', runtime: 'test', ocrProvider: 'fixture' });
    const v = await repo.get('ver_AAAAAAAAAAAAAAAAAAAAAA', new Date('2026-12-19T07:00:00Z'));
    expect(v?.processing?.lambdaRequestId).toBe(workerContext.awsRequestId);
    expect(v?.processing?.lambdaRequestId).not.toBe(enqueuingRequestId);
    expect(v?.status).toBe('OCR_RUNNING');
    await expect(
      repo.markWorkerStarted('ver_AAAAAAAAAAAAAAAAAAAAAA', { lambdaRequestId: 'second', startedAt: 'x', region: 'r', runtime: 'r', ocrProvider: 'fixture' }),
    ).rejects.toBeInstanceOf(ConditionFailed);
    expect((await repo.get('ver_AAAAAAAAAAAAAAAAAAAAAA', new Date('2026-12-19T07:00:00Z')))?.processing?.lambdaRequestId).toBe(workerContext.awsRequestId);
  });
});

describe('DynamoDB adapters (aws-sdk-client-mock; no AWS calls)', () => {
  const ddb = mockClient(DynamoDBDocumentClient);
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'test-region-1', credentials: { accessKeyId: 'x', secretAccessKey: 'x' } }));

  it('P-10 fixture records round-trip through DynamoDB marshalling with identical contentHash', () => {
    for (const o of [A(), B()]) {
      const back = unmarshall(marshall(o, { removeUndefinedValues: true, convertClassInstanceToMap: true }));
      expect(contentHash(back)).toBe(contentHash(o));
    }
  });

  it('orders.listByDistrict queries gsi1 with the district key', async () => {
    ddb.reset();
    ddb.on(QueryCommand).resolves({ Items: [] });
    await new DynamoOrderRepository(doc, 'orders').listByDistrict('UP-LKO');
    const input = ddb.commandCalls(QueryCommand)[0]!.args[0].input;
    expect(input).toMatchObject({ TableName: 'orders', IndexName: 'gsi1', KeyConditionExpression: 'gsi1pk = :d', ExpressionAttributeValues: { ':d': 'DISTRICT#UP-LKO' } });
  });

  it('orders.put writes REV#0001 and CURRENT (with gsi1 keys) in one transaction', async () => {
    ddb.reset();
    ddb.on(GetCommand).resolves({});
    ddb.on(TransactWriteCommand).resolves({});
    const r = await new DynamoOrderRepository(doc, 'orders').put(A(), 0, { stage: 'test', now: '2026-12-19T00:00:00Z' });
    expect(r).toEqual({ revision: 1, changed: true });
    const items = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems!;
    expect(items.map((i) => i.Put!.Item!.sk)).toEqual(['REV#0001', 'CURRENT']);
    expect(items[1]!.Put!.Item).toMatchObject({ pk: 'ORDER#lko-dm-20261217-timing-01', gsi1pk: 'DISTRICT#UP-LKO', gsi1sk: 'ISSUE#2026-12-17#lko-dm-20261217-timing-01', verdictEligible: true });
    expect(items[0]!.Put!.Item!.gsi1pk).toBeUndefined();
  });

  it('verifications.create writes VER# and IDEM# with not-exists conditions', async () => {
    ddb.reset();
    ddb.on(TransactWriteCommand).resolves({});
    await new DynamoVerificationRepository(doc, 'verifications').create(record(), 'req-1');
    const items = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems!;
    expect(items.map((i) => [i.Put!.Item!.pk, i.Put!.ConditionExpression])).toEqual([
      ['VER#ver_AAAAAAAAAAAAAAAAAAAAAA', 'attribute_not_exists(pk)'],
      ['IDEM#req-1', 'attribute_not_exists(pk)'],
    ]);
  });

  it('verifications.markWorkerStarted is conditional on QUEUED and stores the given worker id', async () => {
    ddb.reset();
    ddb.on(UpdateCommand).resolves({});
    await new DynamoVerificationRepository(doc, 'verifications').markWorkerStarted('ver_AAAAAAAAAAAAAAAAAAAAAA', {
      lambdaRequestId: 'worker-id',
      startedAt: 't',
      region: 'r',
      runtime: 'rt',
      ocrProvider: 'tesseract',
    });
    const input = ddb.commandCalls(UpdateCommand)[0]!.args[0].input;
    expect(input.ConditionExpression).toBe('#s = :queued');
    expect(input.ExpressionAttributeValues![':p']).toMatchObject({ lambdaRequestId: 'worker-id' });
    ddb.reset();
    ddb.on(UpdateCommand).rejects(Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' }));
    await expect(
      new DynamoVerificationRepository(doc, 'verifications').markWorkerStarted('ver_AAAAAAAAAAAAAAAAAAAAAA', { lambdaRequestId: 'w', startedAt: 't', region: 'r', runtime: 'rt', ocrProvider: 'tesseract' }),
    ).rejects.toBeInstanceOf(ConditionFailed);
  });
});

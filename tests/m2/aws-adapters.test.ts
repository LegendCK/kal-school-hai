// M2 slice 1: AWS adapters for the existing ports. Every SDK call is mocked (aws-sdk-client-mock); presigning is a
// local computation with dummy credentials and a non-existent region. Nothing here needs or reads AWS credentials,
// and the T1 tripwire would stop any request that tried to leave the machine.
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UploadRecord } from '@ksh/shared';
import { ConditionFailed, DynamoUploadRepository, LambdaQueue, S3BlobStore, S3SourceLinker, S3UploadSigner, SsmFlags, StorageError, readSecureParameter } from '@ksh/api';

const s3m = mockClient(S3Client);
const ddbm = mockClient(DynamoDBDocumentClient);
const lambdam = mockClient(LambdaClient);
const ssmm = mockClient(SSMClient);
afterEach(() => {
  s3m.reset();
  ddbm.reset();
  lambdam.reset();
  ssmm.reset();
});

const err = (name: string) => Object.assign(new Error(name), { name });
/** A client that can sign locally: dummy credentials, a region that does not exist. It never sends a request here. */
const signingS3 = () => new S3Client({ region: 'test-region-1', credentials: { accessKeyId: 'AKIDLOCALTEST', secretAccessKey: 'local-test-secret' } });
const body = (b: Uint8Array) => ({ transformToByteArray: async () => b }) as never;

describe('S3BlobStore (data bucket)', () => {
  const store = () => new S3BlobStore(new S3Client({}), 'data-bucket');

  it('put writes to the bucket with SSE-S3', async () => {
    s3m.on(PutObjectCommand).resolves({});
    await store().put('uploads/upl_x/original', new Uint8Array([1, 2]));
    const input = s3m.commandCalls(PutObjectCommand)[0]!.args[0].input;
    expect(input).toMatchObject({ Bucket: 'data-bucket', Key: 'uploads/upl_x/original', ServerSideEncryption: 'AES256' });
  });

  it('get returns the bytes, null for a missing key, and StorageError for anything else', async () => {
    s3m.on(GetObjectCommand, { Key: 'a' }).resolves({ Body: body(new Uint8Array([7])) });
    s3m.on(GetObjectCommand, { Key: 'missing' }).rejects(err('NoSuchKey'));
    s3m.on(GetObjectCommand, { Key: 'broken' }).rejects(err('SlowDown'));
    expect(await store().get('a')).toEqual(new Uint8Array([7]));
    expect(await store().get('missing')).toBeNull();
    await expect(store().get('broken')).rejects.toBeInstanceOf(StorageError);
  });

  it('a failed write is a StorageError (retried by the worker)', async () => {
    s3m.on(PutObjectCommand).rejects(err('InternalError'));
    await expect(store().put('k', new Uint8Array([1]))).rejects.toBeInstanceOf(StorageError);
  });

  it('deletePrefix pages through the listing and deletes each page', async () => {
    s3m
      .on(ListObjectsV2Command)
      .resolvesOnce({ Contents: [{ Key: 'uploads/u/original' }], IsTruncated: true, NextContinuationToken: 't1' })
      .resolvesOnce({ Contents: [{ Key: 'uploads/u/p1.png' }], IsTruncated: false });
    s3m.on(DeleteObjectsCommand).resolves({});
    await store().deletePrefix('uploads/u/');
    expect(s3m.commandCalls(ListObjectsV2Command).map((c) => c.args[0].input)).toEqual([
      { Bucket: 'data-bucket', Prefix: 'uploads/u/', ContinuationToken: undefined },
      { Bucket: 'data-bucket', Prefix: 'uploads/u/', ContinuationToken: 't1' },
    ]);
    expect(s3m.commandCalls(DeleteObjectsCommand).map((c) => c.args[0].input.Delete?.Objects)).toEqual([[{ Key: 'uploads/u/original' }], [{ Key: 'uploads/u/p1.png' }]]);
  });

  it('deletePrefix refuses an empty prefix (it would empty the bucket)', async () => {
    await expect(store().deletePrefix('')).rejects.toBeInstanceOf(StorageError);
    expect(s3m.calls()).toHaveLength(0);
  });
});

describe('S3UploadSigner (presigned POST, API 3.2)', () => {
  it('pins bucket, exact key, content type, size range, SSE and a 10-minute expiry', async () => {
    const before = Date.now();
    const { url, fields } = await new S3UploadSigner(signingS3(), 'data-bucket').sign('uploads/upl_x/original', { contentType: 'image/png', maxBytes: 1234, expiresInSeconds: 600 });
    expect(url).toContain('data-bucket');
    expect(fields).toMatchObject({ key: 'uploads/upl_x/original', 'Content-Type': 'image/png', 'x-amz-server-side-encryption': 'AES256', 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256' });
    expect(fields['X-Amz-Signature']).toMatch(/^[0-9a-f]{64}$/);
    const policy = JSON.parse(Buffer.from(fields.Policy!, 'base64').toString('utf8')) as { expiration: string; conditions: unknown[] };
    expect(policy.conditions).toEqual(
      expect.arrayContaining([
        { bucket: 'data-bucket' },
        { key: 'uploads/upl_x/original' },
        ['content-length-range', 1, 1234],
        ['eq', '$Content-Type', 'image/png'],
        ['eq', '$x-amz-server-side-encryption', 'AES256'],
      ]),
    );
    const ttl = Date.parse(policy.expiration) - before;
    expect(ttl).toBeGreaterThan(590_000);
    expect(ttl).toBeLessThanOrEqual(601_000);
  });
});

describe('S3SourceLinker (saved copies, API 4.5)', () => {
  it('returns a short-lived presigned GET for the corpus object', async () => {
    const url = new URL(await new S3SourceLinker(signingS3(), 'corpus-bucket').link('orders/ord_1/source.pdf', 300));
    expect(url.href).toContain('corpus-bucket');
    expect(url.pathname).toContain('orders/ord_1/source.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('DynamoUploadRepository (UPL# items, DATABASE_SCHEMA 5.1)', () => {
  const repo = () => new DynamoUploadRepository(DynamoDBDocumentClient.from(new DynamoDBClient({})), 'verifications');
  const rec: UploadRecord = {
    uploadId: 'upl_AAAAAAAAAAAAAAAAAAAAAA',
    original: { contentType: 'image/png', sizeBytes: 10, sha256: 'a'.repeat(64) },
    renders: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    ticketExpiresAt: 1_800_000_600,
    expiresAt: 1_800_172_800,
    usedBy: null,
  };

  it('put writes UPL#<id>/U once; a duplicate id is ConditionFailed', async () => {
    ddbm.on(PutCommand).resolvesOnce({}).rejectsOnce(err('ConditionalCheckFailedException'));
    await repo().put(rec);
    const input = ddbm.commandCalls(PutCommand)[0]!.args[0].input;
    expect(input).toMatchObject({ TableName: 'verifications', Item: { pk: `UPL#${rec.uploadId}`, sk: 'U', usedBy: null }, ConditionExpression: 'attribute_not_exists(pk)' });
    await expect(repo().put(rec)).rejects.toBeInstanceOf(ConditionFailed);
  });

  it('get strips the keys and treats an expired ticket as absent', async () => {
    ddbm.on(GetCommand).resolves({ Item: { pk: `UPL#${rec.uploadId}`, sk: 'U', ...rec } });
    expect(await repo().get(rec.uploadId, new Date(1_800_000_000_000))).toEqual(rec);
    expect(await repo().get(rec.uploadId, new Date(rec.expiresAt * 1000))).toBeNull();
    expect(ddbm.commandCalls(GetCommand)[0]!.args[0].input).toMatchObject({ Key: { pk: `UPL#${rec.uploadId}`, sk: 'U' }, ConsistentRead: true });
  });

  it('markUsed is a single-use conditional update', async () => {
    ddbm.on(UpdateCommand).resolvesOnce({}).rejectsOnce(err('ConditionalCheckFailedException'));
    await repo().markUsed(rec.uploadId, 'ver_x');
    expect(ddbm.commandCalls(UpdateCommand)[0]!.args[0].input).toMatchObject({
      UpdateExpression: 'SET usedBy = :v',
      ConditionExpression: 'attribute_exists(pk) AND (attribute_not_exists(usedBy) OR usedBy = :none)',
      ExpressionAttributeValues: { ':v': 'ver_x', ':none': null },
    });
    await expect(repo().markUsed(rec.uploadId, 'ver_y')).rejects.toBeInstanceOf(ConditionFailed);
  });

  it('delete removes the ticket', async () => {
    ddbm.on(DeleteCommand).resolves({});
    await repo().delete(rec.uploadId);
    expect(ddbm.commandCalls(DeleteCommand)[0]!.args[0].input.Key).toEqual({ pk: `UPL#${rec.uploadId}`, sk: 'U' });
  });
});

describe('LambdaQueue (asynchronous invoke)', () => {
  it('invokes the process function with InvocationType Event and {verificationId}; flush waits for it', async () => {
    let release!: () => void;
    lambdam.on(InvokeCommand).callsFake(() => new Promise((r) => (release = () => r({ StatusCode: 202 }))));
    const q = new LambdaQueue(new LambdaClient({}), 'ksh-dev-process');
    q.enqueue('ver_AAAAAAAAAAAAAAAAAAAAAA');
    let flushed = false;
    const f = q.flush().then(() => (flushed = true));
    await new Promise((r) => setImmediate(r));
    expect(flushed).toBe(false);
    release();
    await f;
    const input = lambdam.commandCalls(InvokeCommand)[0]!.args[0].input;
    expect(input.FunctionName).toBe('ksh-dev-process');
    expect(input.InvocationType).toBe('Event');
    expect(JSON.parse(new TextDecoder().decode(input.Payload as Uint8Array))).toEqual({ verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA' });
  });

  it('a failed invoke is logged by name only and never throws (the item stays QUEUED)', async () => {
    lambdam.on(InvokeCommand).rejects(err('TooManyRequestsException'));
    const log = vi.fn();
    const q = new LambdaQueue(new LambdaClient({}), 'fn', log);
    q.enqueue('ver_AAAAAAAAAAAAAAAAAAAAAA');
    await expect(q.flush()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith({ msg: 'enqueue failed', verificationId: 'ver_AAAAAAAAAAAAAAAAAAAAAA', errorName: 'TooManyRequestsException' });
  });
});

describe('SsmFlags and the IP-hash secret', () => {
  const at = (ms: number) => ({ now: () => new Date(ms) });

  it('reads /ksh/<stage>/flags, ignores unknown keys and caches for 60 s', async () => {
    ssmm.on(GetParameterCommand).resolvesOnce({ Parameter: { Value: '{"pause":true,"dailyCap":300}' } }).resolvesOnce({ Parameter: { Value: '{"pause":false}' } });
    let t = 0;
    const flags = new SsmFlags(new SSMClient({}), '/ksh/dev/flags', { now: () => new Date(t) });
    expect(await flags.get()).toEqual({ pause: true });
    t = 59_999;
    expect(await flags.get()).toEqual({ pause: true });
    expect(ssmm.commandCalls(GetParameterCommand)).toHaveLength(1);
    t = 60_000;
    expect(await flags.get()).toEqual({ pause: false });
    expect(ssmm.commandCalls(GetParameterCommand)[0]!.args[0].input).toEqual({ Name: '/ksh/dev/flags' });
  });

  it('keeps the last value when a refresh fails; with no value yet it throws (write routes fail closed)', async () => {
    ssmm.on(GetParameterCommand).resolvesOnce({ Parameter: { Value: '{"pause":true}' } }).rejects(err('ThrottlingException'));
    let t = 0;
    const flags = new SsmFlags(new SSMClient({}), '/ksh/dev/flags', { now: () => new Date(t) });
    await flags.get();
    t = 120_000;
    expect(await flags.get()).toEqual({ pause: true });
    ssmm.reset();
    ssmm.on(GetParameterCommand).rejects(err('ParameterNotFound'));
    await expect(new SsmFlags(new SSMClient({}), '/ksh/dev/flags', at(0)).get()).rejects.toThrow();
  });

  it('malformed flags are refused, not read as "not paused"', async () => {
    ssmm.on(GetParameterCommand).resolves({ Parameter: { Value: '{"pause":"no"}' } });
    await expect(new SsmFlags(new SSMClient({}), '/ksh/dev/flags', at(0)).get()).rejects.toThrow();
  });

  it('readSecureParameter decrypts and refuses an empty value', async () => {
    ssmm.on(GetParameterCommand, { Name: '/ksh/dev/ip-hash-secret' }).resolves({ Parameter: { Value: 's3cret' } });
    ssmm.on(GetParameterCommand, { Name: '/empty' }).resolves({ Parameter: { Value: '' } });
    expect(await readSecureParameter(new SSMClient({}), '/ksh/dev/ip-hash-secret')).toBe('s3cret');
    expect(ssmm.commandCalls(GetParameterCommand)[0]!.args[0].input).toEqual({ Name: '/ksh/dev/ip-hash-secret', WithDecryption: true });
    await expect(readSecureParameter(new SSMClient({}), '/empty')).rejects.toThrow(/empty/);
  });
});

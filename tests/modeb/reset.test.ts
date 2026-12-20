// Mode B demo reset (scripts/sam-aws-data/reset.ts) with mocked AWS clients: it removes only the demo users' data
// (checks, tickets, counters, uploads, OCR output) from the localdev names, keeps orders, index metadata, audit
// records and the readiness probe, and restores the flags. No AWS call is made here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { BatchWriteCommand, DynamoDBDocumentClient, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_FLAGS, OPS_RESET_FILTER, RESET_PREFIXES, resetTargets, runReset } from '../../scripts/sam-aws-data/reset.js';

const ROOT = join(import.meta.dirname, '..', '..');
const ACCT = '000000000000';
const REGION = ['ap', 'south', '1'].join('-');

describe('Mode B demo reset', () => {
  const doc = mockClient(DynamoDBDocumentClient);
  const s3 = mockClient(S3Client);
  const ssm = mockClient(SSMClient);
  afterEach(() => {
    doc.reset();
    s3.reset();
    ssm.reset();
  });

  it('targets only the localdev names, and refuses malformed input', () => {
    expect(resetTargets(ACCT, REGION)).toEqual({
      bucket: `ksh-localdev-data-${ACCT}-${REGION}`,
      verifications: 'ksh-localdev-verifications',
      ops: 'ksh-localdev-ops',
      flags: '/ksh/localdev/flags',
    });
    expect(() => resetTargets('123', REGION)).toThrow();
    expect(() => resetTargets(ACCT, 'mumbai')).toThrow();
  });

  it('never touches the orders table, saved copies, the readiness probe, index metadata or audit records', () => {
    expect(Object.values(resetTargets(ACCT, REGION))).not.toContain('ksh-localdev-orders');
    expect(RESET_PREFIXES).toEqual(['uploads/', 'ocr/']);
    expect(OPS_RESET_FILTER).toBe('begins_with(pk, :rl) OR begins_with(pk, :cap)');
    expect(DEFAULT_FLAGS).toBe(readFileSync(join(ROOT, 'scripts/sam-aws-data/setup.sh'), 'utf8').match(/--value '(\{"pause".*?\})'/)![1]);
  });

  it('deletes every scanned record in batches of 25, the counters by filter, the two prefixes, then restores the flags', async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ pk: `VER#ver_${String(i).padStart(22, '0')}`, sk: 'V' }));
    doc.on(ScanCommand, { TableName: 'ksh-localdev-verifications' }).resolves({ Items: items });
    doc.on(ScanCommand, { TableName: 'ksh-localdev-ops' }).resolves({ Items: [{ pk: 'RL#h#uploads#2026122012', sk: 'C' }] });
    doc.on(BatchWriteCommand).resolves({ UnprocessedItems: {} });
    s3.on(ListObjectsV2Command, { Prefix: 'uploads/' }).resolves({ Contents: [{ Key: 'uploads/upl_x/original' }], IsTruncated: false });
    s3.on(ListObjectsV2Command, { Prefix: 'ocr/' }).resolves({ Contents: [], IsTruncated: false });
    s3.on(DeleteObjectsCommand).resolves({});
    ssm.on(PutParameterCommand).resolves({});

    const lines: string[] = [];
    const t = resetTargets(ACCT, REGION);
    await runReset({ doc: DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION })), s3: new S3Client({ region: REGION }), ssm: new SSMClient({ region: REGION }) }, t, (l) => lines.push(l));

    const scans = doc.commandCalls(ScanCommand).map((c) => c.args[0].input);
    expect(scans.map((s) => s.TableName)).toEqual(['ksh-localdev-verifications', 'ksh-localdev-ops']);
    expect(scans[0]!.FilterExpression).toBeUndefined();
    expect(scans[1]).toMatchObject({ FilterExpression: OPS_RESET_FILTER, ExpressionAttributeValues: { ':rl': 'RL#', ':cap': 'CAP#' } });
    const batches = doc.commandCalls(BatchWriteCommand).map((c) => c.args[0].input.RequestItems!);
    expect(batches.map((b) => Object.keys(b)[0])).toEqual(['ksh-localdev-verifications', 'ksh-localdev-verifications', 'ksh-localdev-ops']);
    expect(batches.map((b) => Object.values(b)[0]!.length)).toEqual([25, 5, 1]);
    expect(s3.commandCalls(ListObjectsV2Command).map((c) => c.args[0].input)).toEqual([
      { Bucket: t.bucket, Prefix: 'uploads/', ContinuationToken: undefined },
      { Bucket: t.bucket, Prefix: 'ocr/', ContinuationToken: undefined },
    ]);
    expect(s3.commandCalls(DeleteObjectsCommand).map((c) => c.args[0].input.Delete!.Objects)).toEqual([[{ Key: 'uploads/upl_x/original' }]]);
    expect(ssm.commandCalls(PutParameterCommand)[0]!.args[0].input).toEqual({ Name: '/ksh/localdev/flags', Type: 'String', Value: DEFAULT_FLAGS, Overwrite: true });
    expect(lines.join('\n')).toMatch(/checks and upload tickets deleted: 30[\s\S]*counters deleted:\s+1[\s\S]*uploads\/\s+1[\s\S]*ocr\/\s+0/);
  });

  it('retries unprocessed deletes, and fails instead of claiming success when they stay unprocessed', async () => {
    doc.on(ScanCommand).resolves({ Items: [{ pk: 'VER#a', sk: 'V' }] });
    const stuck = { 'ksh-localdev-verifications': [{ DeleteRequest: { Key: { pk: 'VER#a', sk: 'V' } } }] };
    doc.on(BatchWriteCommand).resolves({ UnprocessedItems: stuck });
    const t = resetTargets(ACCT, REGION);
    await expect(runReset({ doc: DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION })), s3: new S3Client({ region: REGION }), ssm: new SSMClient({ region: REGION }) }, t, () => {})).rejects.toThrow(/not processed/);
    expect(doc.commandCalls(BatchWriteCommand)).toHaveLength(5);
    expect(ssm.commandCalls(PutParameterCommand)).toHaveLength(0);
  }, 20_000);

  it('the shell wrapper uses the developer sign-in, checks the account and refuses while Mode B runs', () => {
    const sh = readFileSync(join(ROOT, 'scripts/sam-aws-data/reset.sh'), 'utf8');
    expect(sh).toContain('signed in as $ROLE_NAME itself');
    expect(sh).toContain('[[ "$ACCOUNT" == "$KSH_ACCOUNT_ID" ]]');
    expect(sh).toContain('Mode B is running');
    expect(sh).toContain('--include-demo --apply');
    expect(sh).not.toMatch(/delete-table|delete-bucket|delete-role|delete-parameter|cloudformation|sam deploy/);
  });
});

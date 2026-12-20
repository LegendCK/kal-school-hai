// Mode B demo reset (run through `npm run aws:reset`, which checks the developer's sign-in, the account and that
// Mode B is stopped). Acts only on the three localdev names below; prints counts, never values.
import { ListObjectsV2Command, DeleteObjectsCommand, type S3Client } from '@aws-sdk/client-s3';
import { PutParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import { BatchWriteCommand, ScanCommand, type DynamoDBDocumentClient, type ScanCommandInput } from '@aws-sdk/lib-dynamodb';
import { createDocumentClient, createS3Client, createSsmClient } from '@ksh/api';

/** The setup values of the runtime flags (scripts/sam-aws-data/setup.sh). */
export const DEFAULT_FLAGS = '{"pause":false,"bedrockEnabled":false,"dailyCap":300,"retainUploads":false}';
/** Ops items that belong to the people who used the demo (rate and daily counters); index and audit items stay. */
export const OPS_RESET_FILTER = 'begins_with(pk, :rl) OR begins_with(pk, :cap)';
export const RESET_PREFIXES = ['uploads/', 'ocr/'] as const;

export function resetTargets(accountId: string, region: string) {
  if (!/^\d{12}$/.test(accountId)) throw new Error('expected a 12-digit account id');
  if (!/^[a-z]{2}-[a-z]+-\d$/.test(region)) throw new Error('expected a Region name');
  return {
    bucket: `ksh-localdev-data-${accountId}-${region}`,
    verifications: 'ksh-localdev-verifications',
    ops: 'ksh-localdev-ops',
    flags: '/ksh/localdev/flags',
  };
}

async function clearTable(doc: DynamoDBDocumentClient, table: string, filter?: Pick<ScanCommandInput, 'FilterExpression' | 'ExpressionAttributeValues'>) {
  let deleted = 0;
  let start: Record<string, unknown> | undefined;
  do {
    const page = await doc.send(new ScanCommand({ TableName: table, ProjectionExpression: 'pk, sk', ExclusiveStartKey: start, ...filter }));
    const keys = (page.Items ?? []).map((i) => ({ pk: i.pk as string, sk: i.sk as string }));
    for (let i = 0; i < keys.length; i += 25) {
      let req: Record<string, { DeleteRequest: { Key: Record<string, string> } }[]> | undefined = {
        [table]: keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })),
      };
      for (let attempt = 0; req && Object.keys(req).length && attempt < 5; attempt++) {
        const r = await doc.send(new BatchWriteCommand({ RequestItems: req }));
        req = r.UnprocessedItems as typeof req;
        if (req && Object.keys(req).length) await new Promise((res) => setTimeout(res, 200 * 2 ** attempt));
      }
      if (req && Object.keys(req).length) throw new Error(`${table}: some deletes were not processed; run the reset again`);
      deleted += Math.min(25, keys.length - i);
    }
    start = page.LastEvaluatedKey;
  } while (start);
  return deleted;
}

async function clearPrefix(s3: S3Client, bucket: string, prefix: string) {
  let deleted = 0;
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
    const objects = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
    if (objects.length) {
      const r = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
      if (r.Errors?.length) throw new Error(`${prefix}: ${r.Errors.length} objects were not deleted; run the reset again`);
      deleted += objects.length;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return deleted;
}

async function main() {
  const [accountId = '', region = ''] = process.argv.slice(2);
  const t = resetTargets(accountId, region);
  if (process.env.AWS_REGION !== region) throw new Error('AWS_REGION must be the project Region');
  // The guarded factories (live mode, outside Lambda): they refuse unless KSH_ALLOW_LIVE_AWS=1, which aws:reset sets.
  const guard = { ADAPTERS: 'aws', AWS_EXECUTION_ENV: process.env.AWS_EXECUTION_ENV, KSH_ALLOW_LIVE_AWS: process.env.KSH_ALLOW_LIVE_AWS } as const;
  await runReset({ doc: createDocumentClient(guard), s3: createS3Client(guard), ssm: createSsmClient(guard) }, t, console.log);
}

export async function runReset(c: { doc: DynamoDBDocumentClient; s3: S3Client; ssm: SSMClient }, t: ReturnType<typeof resetTargets>, log: (line: string) => void) {
  const { doc, s3, ssm } = c;
  log(`checks and upload tickets deleted: ${await clearTable(doc, t.verifications)}`);
  log(`rate and daily counters deleted:   ${await clearTable(doc, t.ops, { FilterExpression: OPS_RESET_FILTER, ExpressionAttributeValues: { ':rl': 'RL#', ':cap': 'CAP#' } })}`);
  for (const prefix of RESET_PREFIXES) log(`objects deleted under ${prefix.padEnd(9)} ${await clearPrefix(s3, t.bucket, prefix)}`);
  await ssm.send(new PutParameterCommand({ Name: t.flags, Type: 'String', Value: DEFAULT_FLAGS, Overwrite: true }));
  log('runtime flags restored to the setup values');
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/sam-aws-data/reset.ts')) {
  main().catch((e: unknown) => {
    console.error(`ERROR: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}

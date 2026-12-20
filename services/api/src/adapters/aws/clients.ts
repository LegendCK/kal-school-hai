import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { S3Client } from '@aws-sdk/client-s3';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { Config } from '../../config.js';

/**
 * The only place that constructs live AWS SDK clients (checked by tests/safety/no-live-aws.test.ts).
 * Fails closed: a client is built only for ADAPTERS=aws, and outside Lambda only with the user's deliberate
 * KSH_ALLOW_LIVE_AWS=1, and never inside the SAM CLI's local emulator (AWS_SAM_LOCAL). loadConfig enforces the same rule; this check also covers a hand-built Config.
 */
export class LiveAwsRefused extends Error {}

type Guarded = Pick<Config, 'ADAPTERS' | 'AWS_EXECUTION_ENV' | 'KSH_ALLOW_LIVE_AWS'> & Partial<Pick<Config, 'AWS_SAM_LOCAL'>>;

export function assertLiveAwsAllowed(cfg: Guarded): void {
  if (cfg.ADAPTERS !== 'aws') throw new LiveAwsRefused(`AWS clients are not built when ADAPTERS=${cfg.ADAPTERS}`);
  if (!cfg.AWS_EXECUTION_ENV && cfg.KSH_ALLOW_LIVE_AWS !== '1') {
    throw new LiveAwsRefused('Live AWS clients outside AWS Lambda need the user-controlled opt-in KSH_ALLOW_LIVE_AWS=1');
  }
  if (cfg.AWS_SAM_LOCAL) throw new LiveAwsRefused('Live AWS clients are refused under SAM local emulation (AWS_SAM_LOCAL)');
}

/** Marshalling used for every DynamoDB item (exported so tests round-trip items with exactly these options, P-10). */
export const DOCUMENT_MARSHALL_OPTIONS = { removeUndefinedValues: true, convertClassInstanceToMap: true } as const;

/** DynamoDB document client for the repositories in ./dynamo.ts. The region comes from the SDK environment. */
export function createDocumentClient(cfg: Guarded): DynamoDBDocumentClient {
  assertLiveAwsAllowed(cfg);
  return DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { ...DOCUMENT_MARSHALL_OPTIONS } });
}

/** S3 client for the data and corpus buckets (./s3.ts). Same guard; region from the SDK environment. */
export function createS3Client(cfg: Guarded): S3Client {
  assertLiveAwsAllowed(cfg);
  return new S3Client({});
}

/** Lambda client for the asynchronous worker invoke (./lambda-queue.ts). Same guard. */
export function createLambdaClient(cfg: Guarded): LambdaClient {
  assertLiveAwsAllowed(cfg);
  return new LambdaClient({});
}

/** SSM client for the runtime flags and the IP-hash secret (./ssm.ts). Same guard. */
export function createSsmClient(cfg: Guarded): SSMClient {
  assertLiveAwsAllowed(cfg);
  return new SSMClient({});
}

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { S3Client } from '@aws-sdk/client-s3';
import { SSMClient } from '@aws-sdk/client-ssm';
import { STSClient } from '@aws-sdk/client-sts';
import { fromEnv } from '@aws-sdk/credential-provider-env';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { Config } from '../../config.js';
import { ModeBRefused, allowedHost, localLambdaEndpoint, temporaryOnly, type AwsDataService } from '../../sam-aws-data.js';

/**
 * The only place that constructs AWS SDK clients (checked by tests/safety/no-live-aws.test.ts). Fails closed:
 * - memory: no client is ever built;
 * - aws (Mode C, live): only for ADAPTERS=aws, and outside Lambda only with the user's deliberate KSH_ALLOW_LIVE_AWS=1,
 *   and never inside the SAM CLI's local emulator (AWS_SAM_LOCAL). loadConfig enforces the same rule; this check also
 *   covers a hand-built Config;
 * - sam-aws-data (Mode B): the same checks as loadConfig, then clients whose credentials come only from the
 *   environment and must be temporary (no profile, SSO or instance-metadata lookup), whose every request must go to an
 *   allowed host of the expected Region (sam-aws-data.ts), and whose Lambda client may only reach SAM's local endpoint.
 */
export class LiveAwsRefused extends Error {}

type Guarded = Pick<Config, 'ADAPTERS' | 'AWS_EXECUTION_ENV' | 'KSH_ALLOW_LIVE_AWS'> &
  Partial<
    Pick<
      Config,
      'AWS_SAM_LOCAL' | 'AWS_REGION' | 'KSH_ALLOW_AWS_DATA' | 'KSH_LOCAL_LAMBDA_ENDPOINT' | 'KSH_EXPECTED_ACCOUNT_ID' | 'KSH_EXPECTED_REGION' | 'KSH_EXPECTED_ROLE_NAME' | 'AWS_EC2_METADATA_DISABLED'
    >
  >;

export function assertLiveAwsAllowed(cfg: Guarded): void {
  if (cfg.ADAPTERS !== 'aws') throw new LiveAwsRefused(`AWS clients are not built when ADAPTERS=${cfg.ADAPTERS}`);
  if (!cfg.AWS_EXECUTION_ENV && cfg.KSH_ALLOW_LIVE_AWS !== '1') {
    throw new LiveAwsRefused('Live AWS clients outside AWS Lambda need the user-controlled opt-in KSH_ALLOW_LIVE_AWS=1');
  }
  if (cfg.AWS_SAM_LOCAL) throw new LiveAwsRefused('Live AWS clients are refused under SAM local emulation (AWS_SAM_LOCAL)');
}

export interface ModeBSettings {
  region: string;
  accountId: string;
  roleName: string;
  lambdaEndpoint: string;
}

/** loadConfig's Mode B rules, repeated for a hand-built Config. Returns the checked settings. */
export function assertModeBAllowed(cfg: Guarded): ModeBSettings {
  if (cfg.ADAPTERS !== 'sam-aws-data') throw new ModeBRefused(`Mode B clients are not built when ADAPTERS=${cfg.ADAPTERS}`);
  if (cfg.AWS_EXECUTION_ENV && !cfg.AWS_SAM_LOCAL) throw new ModeBRefused('Mode B is refused in a deployed Lambda');
  if (!cfg.AWS_SAM_LOCAL && cfg.KSH_ALLOW_AWS_DATA !== '1') throw new ModeBRefused('Mode B outside SAM Local needs KSH_ALLOW_AWS_DATA=1');
  if (cfg.KSH_ALLOW_LIVE_AWS === '1') throw new ModeBRefused('KSH_ALLOW_LIVE_AWS=1 cannot be combined with Mode B');
  if (!/^\d{12}$/.test(cfg.KSH_EXPECTED_ACCOUNT_ID ?? '')) throw new ModeBRefused('KSH_EXPECTED_ACCOUNT_ID is required in Mode B');
  if (!cfg.KSH_EXPECTED_REGION || cfg.AWS_REGION !== cfg.KSH_EXPECTED_REGION) throw new ModeBRefused('AWS_REGION must equal KSH_EXPECTED_REGION in Mode B');
  if (!cfg.KSH_EXPECTED_ROLE_NAME) throw new ModeBRefused('KSH_EXPECTED_ROLE_NAME is required in Mode B');
  if (cfg.AWS_EC2_METADATA_DISABLED !== 'true') throw new ModeBRefused('AWS_EC2_METADATA_DISABLED=true is required in Mode B');
  return { region: cfg.KSH_EXPECTED_REGION, accountId: cfg.KSH_EXPECTED_ACCOUNT_ID!, roleName: cfg.KSH_EXPECTED_ROLE_NAME, lambdaEndpoint: localLambdaEndpoint(cfg.KSH_LOCAL_LAMBDA_ENDPOINT) };
}

/** The wiring's guard: Mode C's or Mode B's, by ADAPTERS. */
export function assertAwsAdaptersAllowed(cfg: Guarded): void {
  if (cfg.ADAPTERS === 'sam-aws-data') assertModeBAllowed(cfg);
  else assertLiveAwsAllowed(cfg);
}

type MiddlewareClient = { middlewareStack: { add: (...a: never[]) => unknown } };

/** Refuses, before it is signed and sent, any request whose host the predicate does not allow. */
export function pinHost<T extends MiddlewareClient>(client: T, allowed: (host: string) => boolean, what: string): T {
  const add = client.middlewareStack.add as unknown as (mw: unknown, opts: unknown) => void;
  add(
    (next: (a: unknown) => Promise<unknown>) => async (args: { request?: { hostname?: string; port?: number } }) => {
      const r = args.request;
      const host = r?.hostname === undefined ? '' : r.port ? `${r.hostname}:${r.port}` : r.hostname;
      if (!host || !allowed(host)) throw new ModeBRefused(`Mode B refused a ${what} request to ${host || 'an unknown host'}`);
      return next(args);
    },
    { step: 'finalizeRequest', name: 'kshModeBHostPin', priority: 'high' },
  );
  return client;
}

/** Client settings of a Mode B real-service client: the expected Region, temporary env credentials, a host pin. */
function modeB<T extends MiddlewareClient>(cfg: Guarded, service: AwsDataService, make: (base: { region: string; credentials: ReturnType<typeof temporaryOnly>; maxAttempts: number }) => T): T {
  const b = assertModeBAllowed(cfg);
  return pinHost(make({ region: b.region, credentials: temporaryOnly(fromEnv()), maxAttempts: 3 }), allowedHost(service, b.region, b.accountId), service);
}

/** Marshalling used for every DynamoDB item (exported so tests round-trip items with exactly these options, P-10). */
export const DOCUMENT_MARSHALL_OPTIONS = { removeUndefinedValues: true, convertClassInstanceToMap: true } as const;

/** DynamoDB document client for the repositories in ./dynamo.ts. The region comes from the SDK environment. */
export function createDocumentClient(cfg: Guarded): DynamoDBDocumentClient {
  if (cfg.ADAPTERS === 'sam-aws-data') {
    return DynamoDBDocumentClient.from(modeB(cfg, 'dynamodb', (b) => new DynamoDBClient(b)), { marshallOptions: { ...DOCUMENT_MARSHALL_OPTIONS } });
  }
  assertLiveAwsAllowed(cfg);
  return DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { ...DOCUMENT_MARSHALL_OPTIONS } });
}

/** S3 client for the data and corpus buckets (./s3.ts). Same guard; region from the SDK environment. */
export function createS3Client(cfg: Guarded): S3Client {
  if (cfg.ADAPTERS === 'sam-aws-data') return modeB(cfg, 's3', (b) => new S3Client(b));
  assertLiveAwsAllowed(cfg);
  return new S3Client({});
}

/** Lambda client for the asynchronous worker invoke (./lambda-queue.ts). Same guard. */
export function createLambdaClient(cfg: Guarded): LambdaClient {
  if (cfg.ADAPTERS === 'sam-aws-data') {
    // SAM's local endpoint only: an explicit endpoint, credentials SAM does not check, and a pin to that one host,
    // so no invoke can reach the AWS Lambda service whatever the environment holds.
    const b = assertModeBAllowed(cfg);
    const host = new URL(b.lambdaEndpoint).host;
    return pinHost(new LambdaClient({ endpoint: b.lambdaEndpoint, region: b.region, credentials: { accessKeyId: 'sam-local', secretAccessKey: 'sam-local' }, maxAttempts: 1 }), (h) => h === host, 'lambda');
  }
  assertLiveAwsAllowed(cfg);
  return new LambdaClient({});
}

/** SSM client for the runtime flags and the IP-hash secret (./ssm.ts). Same guard. */
export function createSsmClient(cfg: Guarded): SSMClient {
  if (cfg.ADAPTERS === 'sam-aws-data') return modeB(cfg, 'ssm', (b) => new SSMClient(b));
  assertLiveAwsAllowed(cfg);
  return new SSMClient({});
}

/** STS client for Mode B's start-up identity check only (wiring.ts). */
export function createStsClient(cfg: Guarded): STSClient {
  return modeB(cfg, 'sts', (b) => new STSClient(b));
}

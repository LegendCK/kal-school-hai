/**
 * Mode B (ADAPTERS=sam-aws-data): the Lambda code runs only in SAM CLI's local emulator, and the AWS SDK adapters use
 * the real S3, DynamoDB and SSM of one expected account and Region, with the dedicated role's temporary credentials.
 * The Lambda client may only reach SAM's local Lambda endpoint; nothing may reach the AWS Lambda service.
 * See docs/M2_HYBRID_PLAN.md. The checks here are pure; clients.ts and wiring.ts apply them.
 */

/** Hosts SAM's local Lambda endpoint may be on: this machine, or this machine seen from a container. */
export const LOCAL_LAMBDA_HOSTS = ['127.0.0.1', 'localhost', 'host.docker.internal'] as const;

export class ModeBRefused extends Error {}

/** The endpoint's origin if it is plain http on an allowed local host, without path or credentials; else throws. */
export function localLambdaEndpoint(value: string | undefined): string {
  if (!value) throw new ModeBRefused('KSH_LOCAL_LAMBDA_ENDPOINT is required in Mode B');
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new ModeBRefused('KSH_LOCAL_LAMBDA_ENDPOINT is not a URL');
  }
  if (u.protocol !== 'http:') throw new ModeBRefused('KSH_LOCAL_LAMBDA_ENDPOINT must be http on a local host');
  if (!(LOCAL_LAMBDA_HOSTS as readonly string[]).includes(u.hostname)) {
    throw new ModeBRefused(`KSH_LOCAL_LAMBDA_ENDPOINT must be on ${LOCAL_LAMBDA_HOSTS.join(', ')}; got ${u.hostname}`);
  }
  if (u.username || u.password || (u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) {
    throw new ModeBRefused('KSH_LOCAL_LAMBDA_ENDPOINT must be a bare origin (http://host:port)');
  }
  return u.origin;
}

export type AwsDataService = 's3' | 'dynamodb' | 'ssm' | 'sts';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The only request hosts each real service client may use: the standard public endpoints of the expected Region.
 * S3 also allows the bucket-style host (`<bucket>.s3.<region>.amazonaws.com`); DynamoDB also allows the SDK's
 * account-based endpoint for the expected account. FIPS, dual-stack, other Regions and every other service
 * (lambda.* in particular) are refused.
 */
export function allowedHost(service: AwsDataService, region: string, accountId: string): (host: string) => boolean {
  const r = esc(region);
  const patterns: Record<AwsDataService, RegExp> = {
    s3: new RegExp(`^(?:[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\\.)?s3\\.${r}\\.amazonaws\\.com$`),
    dynamodb: new RegExp(`^(?:dynamodb\\.${r}|${esc(accountId)}\\.ddb\\.${r})\\.amazonaws\\.com$`),
    ssm: new RegExp(`^ssm\\.${r}\\.amazonaws\\.com$`),
    sts: new RegExp(`^sts\\.${r}\\.amazonaws\\.com$`),
  };
  const re = patterns[service];
  return (host) => re.test(host);
}

/** An STS caller ARN for the dedicated role in the expected account (`assumed-role/<role>/<session>`), else false. */
export function isExpectedRoleArn(arn: string | undefined, accountId: string, roleName: string): boolean {
  if (!arn) return false;
  return new RegExp(`^arn:aws:sts::${esc(accountId)}:assumed-role/${esc(roleName)}/[^/]+$`).test(arn);
}

export interface TemporaryCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
}

/**
 * Wraps an environment-variable credential source so only temporary credentials (with a session token) are used.
 * Long-lived keys are refused. The values are never logged or put into an error message.
 */
export function temporaryOnly(source: () => Promise<{ accessKeyId: string; secretAccessKey: string; sessionToken?: string }>) {
  return async (): Promise<TemporaryCredentials> => {
    let c: { accessKeyId: string; secretAccessKey: string; sessionToken?: string };
    try {
      c = await source();
    } catch {
      throw new ModeBRefused('Mode B needs the dedicated role credentials in the environment (none found)');
    }
    if (!c.sessionToken) throw new ModeBRefused('Mode B uses temporary role credentials only; long-lived keys are refused');
    return { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken };
  };
}

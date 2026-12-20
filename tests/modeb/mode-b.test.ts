// Mode B (ADAPTERS=sam-aws-data): the configuration refuses every mismatch, the clients use only temporary
// environment credentials and only the allowed hosts of the expected Region, the Lambda client only SAM's local
// endpoint, and start-up stops on the wrong identity or a missing local endpoint. Mocked: no request leaves this
// process (a test middleware answers each request after the pins have run). These are NOT real AWS integration tests.
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { InvokeCommand } from '@aws-sdk/client-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../services/api/src/config.js';
import {
  LiveAwsRefused,
  assertModeBAllowed,
  createDocumentClient,
  createLambdaClient,
  createS3Client,
  createSsmClient,
  createStsClient,
  pinHost,
} from '../../services/api/src/adapters/aws/clients.js';
import { checkModeB, createAwsRuntime } from '../../services/api/src/adapters/aws/wiring.js';
import { ModeBRefused, allowedHost, isExpectedRoleArn, localLambdaEndpoint, temporaryOnly } from '../../services/api/src/sam-aws-data.js';

const ACCOUNT = '123456789012';
const REGION = 'ap-south-1';
const ROLE = 'ksh-localdev-app';

/** What SAM Local gives a function in Mode B (env.sam-aws-data.json plus SAM's own variables). */
const samEnv = (over: Record<string, string | undefined> = {}) => ({
  ADAPTERS: 'sam-aws-data',
  AWS_SAM_LOCAL: 'true',
  AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x',
  AWS_REGION: REGION,
  KSH_EXPECTED_REGION: REGION,
  KSH_EXPECTED_ACCOUNT_ID: ACCOUNT,
  KSH_EXPECTED_ROLE_NAME: ROLE,
  KSH_LOCAL_LAMBDA_ENDPOINT: 'http://host.docker.internal:3001',
  AWS_EC2_METADATA_DISABLED: 'true',
  ...over,
});
/** A local script on the host (init, integration check). */
const hostEnv = (over: Record<string, string | undefined> = {}) => samEnv({ AWS_SAM_LOCAL: undefined, AWS_EXECUTION_ENV: undefined, KSH_ALLOW_AWS_DATA: '1', KSH_LOCAL_LAMBDA_ENDPOINT: 'http://127.0.0.1:3001', ...over });

const refused = (env: Record<string, string | undefined>, re: RegExp) => expect(() => loadConfig(env)).toThrow(re);

describe('Mode B configuration', () => {
  it('accepts the SAM Local environment and a local script with the deliberate opt-in', () => {
    expect(loadConfig(samEnv()).ADAPTERS).toBe('sam-aws-data');
    expect(loadConfig(hostEnv()).KSH_LOCAL_LAMBDA_ENDPOINT).toBe('http://127.0.0.1:3001');
  });

  it('is refused in a deployed Lambda (AWS_EXECUTION_ENV without AWS_SAM_LOCAL)', () => refused(samEnv({ AWS_SAM_LOCAL: undefined }), /refused in a deployed Lambda/));
  it('is refused on the host without KSH_ALLOW_AWS_DATA=1', () => {
    refused(hostEnv({ KSH_ALLOW_AWS_DATA: undefined }), /KSH_ALLOW_AWS_DATA=1/);
    refused(hostEnv({ KSH_ALLOW_AWS_DATA: 'true' }), /KSH_ALLOW_AWS_DATA=1/);
  });
  it('never mixes with the live opt-in', () => refused(samEnv({ KSH_ALLOW_LIVE_AWS: '1' }), /modes never mix/));
  it('needs the 12-digit expected account', () => {
    refused(samEnv({ KSH_EXPECTED_ACCOUNT_ID: undefined }), /KSH_EXPECTED_ACCOUNT_ID/);
    refused(samEnv({ KSH_EXPECTED_ACCOUNT_ID: '1234' }), /KSH_EXPECTED_ACCOUNT_ID/);
  });
  it('needs the expected Region, and AWS_REGION must equal it', () => {
    refused(samEnv({ KSH_EXPECTED_REGION: undefined }), /KSH_EXPECTED_REGION/);
    refused(samEnv({ AWS_REGION: 'us-east-1' }), /AWS_REGION must equal/);
    refused(samEnv({ AWS_REGION: undefined }), /AWS_REGION must equal/);
  });
  it('needs the dedicated role name', () => refused(samEnv({ KSH_EXPECTED_ROLE_NAME: undefined }), /KSH_EXPECTED_ROLE_NAME/));
  it('needs instance-metadata lookups disabled', () => {
    refused(samEnv({ AWS_EC2_METADATA_DISABLED: undefined }), /AWS_EC2_METADATA_DISABLED=true/);
    refused(samEnv({ AWS_EC2_METADATA_DISABLED: 'false' }), /AWS_EC2_METADATA_DISABLED=true/);
  });
  it('needs a local Lambda endpoint: http, an allowed local host, a bare origin', () => {
    for (const bad of [undefined, 'https://127.0.0.1:3001', 'http://lambda.ap-south-1.amazonaws.com', 'http://10.0.0.5:3001', 'http://127.0.0.1:3001/2015-03-31', 'http://u:p@127.0.0.1:3001', 'not a url']) {
      refused(samEnv({ KSH_LOCAL_LAMBDA_ENDPOINT: bad }), /KSH_LOCAL_LAMBDA_ENDPOINT/);
    }
  });
  it('rejects a bad local rate value', () => refused(samEnv({ KSH_RATE_PER_HOUR: 'many' }), /KSH_RATE_PER_HOUR/));
  it('refuses Mode B settings in every other mode, so they never change a deployed or memory run', () => {
    for (const k of ['KSH_ALLOW_AWS_DATA', 'KSH_LOCAL_LAMBDA_ENDPOINT', 'KSH_EXPECTED_ROLE_NAME', 'KSH_RATE_PER_HOUR']) {
      refused({ ADAPTERS: 'memory', [k]: 'x' }, new RegExp(`${k} is a Mode B setting`));
      refused({ ADAPTERS: 'aws', AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x', [k]: 'x' }, new RegExp(`${k} is a Mode B setting`));
    }
  });
  it('treats the empty values the template declares as unset', () => {
    const deployed = { ADAPTERS: 'aws', AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x', KSH_ALLOW_AWS_DATA: '', KSH_LOCAL_LAMBDA_ENDPOINT: '', KSH_EXPECTED_ACCOUNT_ID: '', KSH_EXPECTED_REGION: '', KSH_EXPECTED_ROLE_NAME: '', KSH_RATE_PER_HOUR: '', AWS_EC2_METADATA_DISABLED: '', FLAGS_PARAM: '' };
    const c = loadConfig(deployed);
    expect(c.ADAPTERS).toBe('aws');
    expect(c.FLAGS_PARAM).toBeUndefined();
  });
  it('keeps the existing guards: aws under SAM Local and aws on the host without the live opt-in are refused', () => {
    refused({ ADAPTERS: 'aws', AWS_SAM_LOCAL: 'true', AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x' }, /refused under SAM local emulation/);
    refused({ ADAPTERS: 'aws' }, /KSH_ALLOW_LIVE_AWS=1/);
    expect(() => loadConfig({})).not.toThrow();
    expect(loadConfig({}).ADAPTERS).toBe('memory');
  });
  it('is never selected implicitly', () => {
    expect(() => loadConfig({ ADAPTERS: 'sam-aws-data' })).toThrow(ConfigError);
  });
});

describe('Mode B endpoint, host and identity rules', () => {
  it('local Lambda endpoint', () => {
    expect(localLambdaEndpoint('http://host.docker.internal:3001/')).toBe('http://host.docker.internal:3001');
    expect(() => localLambdaEndpoint('http://localhost.evil.com:3001')).toThrow(ModeBRefused);
  });
  it('allowed hosts per service', () => {
    const s3 = allowedHost('s3', REGION, ACCOUNT);
    expect(s3('s3.ap-south-1.amazonaws.com')).toBe(true);
    expect(s3('ksh-localdev-data-123456789012-ap-south-1.s3.ap-south-1.amazonaws.com')).toBe(true);
    for (const h of ['s3.us-east-1.amazonaws.com', 's3.amazonaws.com', 'b.s3-fips.ap-south-1.amazonaws.com', 'b.s3.dualstack.ap-south-1.amazonaws.com', 's3.ap-south-1.amazonaws.com.evil.com', 'lambda.ap-south-1.amazonaws.com']) {
      expect(s3(h), h).toBe(false);
    }
    const ddb = allowedHost('dynamodb', REGION, ACCOUNT);
    expect(ddb('dynamodb.ap-south-1.amazonaws.com')).toBe(true);
    expect(ddb('123456789012.ddb.ap-south-1.amazonaws.com')).toBe(true);
    expect(ddb('999999999999.ddb.ap-south-1.amazonaws.com')).toBe(false);
    expect(ddb('dynamodb.us-east-1.amazonaws.com')).toBe(false);
    expect(allowedHost('ssm', REGION, ACCOUNT)('ssm.ap-south-1.amazonaws.com')).toBe(true);
    expect(allowedHost('ssm', REGION, ACCOUNT)('ssm.eu-west-1.amazonaws.com')).toBe(false);
    expect(allowedHost('sts', REGION, ACCOUNT)('sts.ap-south-1.amazonaws.com')).toBe(true);
    expect(allowedHost('sts', REGION, ACCOUNT)('sts.amazonaws.com')).toBe(false);
  });
  it('dedicated role ARN', () => {
    expect(isExpectedRoleArn(`arn:aws:sts::${ACCOUNT}:assumed-role/${ROLE}/ksh-localdev`, ACCOUNT, ROLE)).toBe(true);
    expect(isExpectedRoleArn(`arn:aws:sts::${ACCOUNT}:assumed-role/AccountFullAccessRole/someone`, ACCOUNT, ROLE)).toBe(false);
    expect(isExpectedRoleArn(`arn:aws:sts::999999999999:assumed-role/${ROLE}/x`, ACCOUNT, ROLE)).toBe(false);
    expect(isExpectedRoleArn(`arn:aws:iam::${ACCOUNT}:user/${ROLE}`, ACCOUNT, ROLE)).toBe(false);
    expect(isExpectedRoleArn(undefined, ACCOUNT, ROLE)).toBe(false);
  });
  it('temporary credentials only, and the values never appear in an error', async () => {
    const secret = 'SECRET-VALUE-NEVER-SHOWN';
    await expect(temporaryOnly(async () => ({ accessKeyId: 'AKIAEXAMPLE', secretAccessKey: secret }))()).rejects.toThrow(/temporary role credentials only/);
    await expect(temporaryOnly(async () => Promise.reject(new Error(secret)))()).rejects.toThrow(/none found/);
    try {
      await temporaryOnly(async () => Promise.reject(new Error(secret)))();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(secret);
    }
    await expect(temporaryOnly(async () => ({ accessKeyId: 'ASIA', secretAccessKey: 's', sessionToken: 't' }))()).resolves.toMatchObject({ sessionToken: 't' });
  });
  it('pinHost refuses any other host before sending', async () => {
    const sts = pinHost(new STSClient({ region: REGION, credentials: { accessKeyId: 'a', secretAccessKey: 'b' } }), () => false, 'sts');
    await expect(sts.send(new GetCallerIdentityCommand({}))).rejects.toThrow(/Mode B refused a sts request to sts\.ap-south-1\.amazonaws\.com/);
  });
});

describe('Mode B clients (requests are answered in-process after the pins run)', () => {
  const saved: Record<string, string | undefined> = {};
  const KEYS = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE'];
  beforeEach(() => {
    for (const k of KEYS) saved[k] = process.env[k];
    process.env.AWS_ACCESS_KEY_ID = 'ASIATESTONLY';
    process.env.AWS_SECRET_ACCESS_KEY = 'test-secret';
    process.env.AWS_SESSION_TOKEN = 'test-token';
    delete process.env.AWS_PROFILE;
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  /** Adds a terminal middleware that records the request and answers it, so nothing is sent. */
  function capture(client: { middlewareStack: { add: (...a: never[]) => unknown } }, output: Record<string, unknown> = {}) {
    const seen: { protocol?: string; hostname?: string; port?: number; headers?: Record<string, string> }[] = [];
    const add = client.middlewareStack.add as unknown as (mw: unknown, o: unknown) => void;
    add(
      () => async (args: { request: { protocol?: string; hostname?: string; port?: number; headers?: Record<string, string> } }) => {
        seen.push(args.request);
        return { output: { $metadata: {}, ...output }, response: { statusCode: 200, headers: {} } };
      },
      { step: 'deserialize', name: 'testCapture', priority: 'high' },
    );
    return seen;
  }

  it('S3, DynamoDB, SSM and STS go to the expected Region with the temporary credentials', async () => {
    const env = loadConfig(samEnv());
    const s3 = createS3Client(env);
    const s3Seen = capture(s3, { Body: undefined });
    await s3.send(new GetObjectCommand({ Bucket: 'ksh-localdev-data-123456789012-ap-south-1', Key: 'ready/probe' }));
    expect(s3Seen[0]!.hostname).toBe('ksh-localdev-data-123456789012-ap-south-1.s3.ap-south-1.amazonaws.com');
    expect(s3Seen[0]!.headers!['x-amz-security-token']).toBe('test-token');

    const doc = createDocumentClient(env);
    const ddbSeen = capture(doc);
    await doc.send(new GetCommand({ TableName: 'ksh-localdev-orders', Key: { pk: 'ORDER#x', sk: 'CURRENT' } }));
    expect(allowedHost('dynamodb', REGION, ACCOUNT)(ddbSeen[0]!.hostname!)).toBe(true);

    const ssm = createSsmClient(env);
    const ssmSeen = capture(ssm, { Parameter: { Value: '{}' } });
    await ssm.send(new GetParameterCommand({ Name: '/ksh/localdev/flags' }));
    expect(ssmSeen[0]!.hostname).toBe('ssm.ap-south-1.amazonaws.com');

    const sts = createStsClient(env);
    const stsSeen = capture(sts);
    await sts.send(new GetCallerIdentityCommand({}));
    expect(stsSeen[0]!.hostname).toBe('sts.ap-south-1.amazonaws.com');
  });

  it('the Lambda client only reaches the local SAM endpoint over http', async () => {
    const lambda = createLambdaClient(loadConfig(samEnv()));
    const seen = capture(lambda, { StatusCode: 202 });
    await lambda.send(new InvokeCommand({ FunctionName: 'ProcessFunction', InvocationType: 'Event', Payload: new TextEncoder().encode('{}') }));
    expect(seen[0]!.protocol).toBe('http:');
    expect(seen[0]!.hostname).toBe('host.docker.internal');
    expect(seen[0]!.port).toBe(3001);
    // Its credentials are SAM-only placeholders, never the role's.
    expect(seen[0]!.headers!['x-amz-security-token']).toBeUndefined();
  });

  it('long-lived keys are refused; no credentials at all are refused', async () => {
    delete process.env.AWS_SESSION_TOKEN;
    const s3 = createS3Client(loadConfig(samEnv()));
    capture(s3);
    await expect(s3.send(new GetObjectCommand({ Bucket: 'b', Key: 'k' }))).rejects.toThrow(/temporary role credentials only/);
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
    const ssm = createSsmClient(loadConfig(samEnv()));
    capture(ssm);
    await expect(ssm.send(new GetParameterCommand({ Name: 'x' }))).rejects.toThrow(/none found/);
  });

  it('a hand-built Config is checked again by the factories; Mode C factories still refuse Mode B', () => {
    expect(() => createS3Client({ ...loadConfig(samEnv()), KSH_EXPECTED_ROLE_NAME: undefined })).toThrow(ModeBRefused);
    expect(() => createS3Client({ ...loadConfig(samEnv()), AWS_SAM_LOCAL: undefined })).toThrow(/deployed Lambda/);
    expect(() => assertModeBAllowed({ ADAPTERS: 'aws', AWS_EXECUTION_ENV: undefined, KSH_ALLOW_LIVE_AWS: undefined })).toThrow(ModeBRefused);
    expect(() => createS3Client({ ADAPTERS: 'memory', AWS_EXECUTION_ENV: undefined, KSH_ALLOW_LIVE_AWS: undefined })).toThrow(LiveAwsRefused);
  });
});

describe('Mode B start-up check', () => {
  const b = { region: REGION, accountId: ACCOUNT, roleName: ROLE, lambdaEndpoint: 'http://host.docker.internal:3001' };
  const okProbe = async () => undefined;
  const sts = () => new STSClient({ region: REGION, credentials: { accessKeyId: 'a', secretAccessKey: 'b' } });

  it('passes with the dedicated role in the expected account and a reachable local endpoint', async () => {
    const m = mockClient(STSClient).on(GetCallerIdentityCommand).resolves({ Account: ACCOUNT, Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/${ROLE}/s` });
    await expect(checkModeB(b, sts(), okProbe)).resolves.toBeUndefined();
    m.restore();
  });
  it('fails on another account, another role, an STS failure or an unreachable local endpoint', async () => {
    const m = mockClient(STSClient);
    m.on(GetCallerIdentityCommand).resolves({ Account: '999999999999', Arn: `arn:aws:sts::999999999999:assumed-role/${ROLE}/s` });
    await expect(checkModeB(b, sts(), okProbe)).rejects.toThrow(/another AWS account/);
    m.on(GetCallerIdentityCommand).resolves({ Account: ACCOUNT, Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/AccountFullAccessRole/s` });
    await expect(checkModeB(b, sts(), okProbe)).rejects.toThrow(/not the dedicated role/);
    m.on(GetCallerIdentityCommand).rejects(new Error('ExpiredToken'));
    await expect(checkModeB(b, sts(), okProbe)).rejects.toThrow(/could not confirm the AWS identity/);
    m.on(GetCallerIdentityCommand).resolves({ Account: ACCOUNT, Arn: `arn:aws:sts::${ACCOUNT}:assumed-role/${ROLE}/s` });
    await expect(checkModeB(b, sts(), () => Promise.reject(new Error('ECONNREFUSED')))).rejects.toThrow(/not reachable/);
    m.restore();
  });
  it('createAwsRuntime runs the check first: a failed check builds nothing and serves nothing', async () => {
    const full = loadConfig(
      samEnv({ TABLE_ORDERS: 'o', TABLE_VERIFICATIONS: 'v', TABLE_OPS: 'p', BUCKET_DATA: 'd', BUCKET_CORPUS: 'd', PROCESS_FUNCTION_NAME: 'ProcessFunction', IP_HASH_SECRET_PARAM: '/ksh/localdev/ip-hash-secret' }),
    );
    let checked = 0;
    await expect(
      createAwsRuntime(full, {
        reader: { label: 'none', readPage: async () => Promise.reject(new Error('unused')) },
        checkModeB: async () => {
          checked++;
          throw new ModeBRefused('stop');
        },
      }),
    ).rejects.toThrow('stop');
    expect(checked).toBe(1);
  });
});

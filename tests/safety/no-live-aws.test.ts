// T1: local development and tests fail closed instead of reaching the live AWS account.
// These tests never set the live opt-in in the environment and never send a request that could leave the machine:
// every AWS-bound connection below is stopped by the tripwire before DNS.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { describe, expect, it } from 'vitest';
import { ConfigError, LiveAwsRefused, assertLiveAwsAllowed, createDocumentClient, loadConfig } from '@ksh/api';
import { BLOCKED_CODE, MISSING_AWS_FILE, expectBlocked, isAwsHost, tripwireInstalled } from '../setup/tripwire.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const LAMBDA = 'AWS_Lambda_nodejs26.x';

/** Opens a raw TCP connection; `lookup` pins any resolution to localhost so nothing can leave the machine. */
const connectError = (host: string) =>
  new Promise<NodeJS.ErrnoException>((resolve) => {
    const s = net.connect({ host, port: 9, lookup: (_h, _o, cb) => (cb as (e: null, a: string, f: number) => void)(null, '127.0.0.1', 4) });
    s.on('error', resolve);
    s.on('connect', () => {
      s.destroy();
      resolve(Object.assign(new Error('connected'), { code: 'CONNECTED' }));
    });
  });

describe('T1 test environment: no inherited AWS credentials', () => {
  it('credential and profile variables are cleared and metadata discovery is disabled', () => {
    for (const v of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_DEFAULT_PROFILE', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'KSH_ALLOW_LIVE_AWS']) {
      expect(process.env[v], v).toBeUndefined();
    }
    expect(process.env.AWS_EC2_METADATA_DISABLED).toBe('true');
  });

  it('the shared AWS config and credentials files point at a path that does not exist', () => {
    expect(process.env.AWS_CONFIG_FILE).toBe(MISSING_AWS_FILE);
    expect(process.env.AWS_SHARED_CREDENTIALS_FILE).toBe(MISSING_AWS_FILE);
    expect(existsSync(MISSING_AWS_FILE)).toBe(false);
  });
});

describe('T1 adapter selection fails closed', () => {
  it('local default is in-memory adapters', () => {
    expect(loadConfig({}).ADAPTERS).toBe('memory');
  });

  it('ADAPTERS=aws outside Lambda without the opt-in is refused', () => {
    expect(() => loadConfig({ ADAPTERS: 'aws' })).toThrow(ConfigError);
    expect(() => loadConfig({ ADAPTERS: 'aws' })).toThrow(/KSH_ALLOW_LIVE_AWS=1/);
  });

  it('only the exact opt-in value counts', () => {
    for (const v of ['', '0', 'true', 'yes', ' 1', 'TRUE']) {
      expect(() => loadConfig({ ADAPTERS: 'aws', KSH_ALLOW_LIVE_AWS: v }), JSON.stringify(v)).toThrow(/KSH_ALLOW_LIVE_AWS=1/);
    }
  });

  it('explicit ADAPTERS=aws inside Lambda stays supported', () => {
    const cfg = loadConfig({ ADAPTERS: 'aws', AWS_EXECUTION_ENV: LAMBDA });
    expect(cfg.ADAPTERS).toBe('aws');
    expect(() => assertLiveAwsAllowed(cfg)).not.toThrow();
    // Building a client sends nothing; no command is sent here.
    expect(createDocumentClient(cfg)).toBeDefined();
  });

  it('inside Lambda, a missing ADAPTERS falls to memory and is refused (the template must set aws explicitly)', () => {
    expect(() => loadConfig({ AWS_EXECUTION_ENV: LAMBDA })).toThrow(/refused inside AWS Lambda/);
  });

  it('under SAM local emulation every adapter mode is refused, so a local invoke sends no AWS request', () => {
    // SAM sets AWS_SAM_LOCAL=true and AWS_EXECUTION_ENV, and injects placeholder credentials.
    const sam = { AWS_EXECUTION_ENV: LAMBDA, AWS_SAM_LOCAL: 'true' };
    expect(() => loadConfig({ ...sam, ADAPTERS: 'aws' })).toThrow(/SAM local emulation/);
    expect(() => loadConfig({ ...sam, ADAPTERS: 'aws', KSH_ALLOW_LIVE_AWS: '1' })).toThrow(/SAM local emulation/);
    expect(() => loadConfig({ ...sam, ADAPTERS: 'memory' })).toThrow(/refused inside AWS Lambda/);
    expect(() => createDocumentClient({ ADAPTERS: 'aws', AWS_EXECUTION_ENV: LAMBDA, KSH_ALLOW_LIVE_AWS: undefined, AWS_SAM_LOCAL: 'true' })).toThrow(LiveAwsRefused);
  });

  it('AWS client construction is refused for memory mode and for a hand-built local aws config', () => {
    expect(() => createDocumentClient(loadConfig({}))).toThrow(LiveAwsRefused);
    expect(() => createDocumentClient({ ADAPTERS: 'aws', AWS_EXECUTION_ENV: undefined, KSH_ALLOW_LIVE_AWS: undefined })).toThrow(LiveAwsRefused);
    expect(() => createDocumentClient({ ADAPTERS: 'aws', AWS_EXECUTION_ENV: undefined, KSH_ALLOW_LIVE_AWS: 'true' })).toThrow(/KSH_ALLOW_LIVE_AWS=1/);
  });

  it('application code constructs AWS SDK clients only in adapters/aws/clients.ts', () => {
    const files = (dir: string): string[] =>
      (existsSync(dir) ? readdirSync(dir) : []).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
      });
    const offenders = ['packages', 'services', 'scripts']
      .flatMap((d) => files(join(ROOT, d)))
      .filter((f) => !f.includes('node_modules'))
      .map((f) => [f.slice(ROOT.length + 1).replaceAll('\\', '/'), readFileSync(f, 'utf8')] as const)
      .filter(([rel, src]) => rel !== 'services/api/src/adapters/aws/clients.ts' && /new\s+[A-Z]\w*Client\s*\(/.test(src))
      .map(([rel]) => rel);
    expect(offenders).toEqual([]);
  });
});

describe('T1 network tripwire: AWS endpoints are unreachable from local tests', () => {
  it('the worker preload installed the tripwire before this file loaded (importing the library installs nothing)', () => {
    expect(tripwireInstalled()).toBe(true);
  });

  // Metadata addresses are IP literals, so a connection test could not be pinned to localhost; the host check plus
  // AWS_EC2_METADATA_DISABLED cover them without ever sending a packet there.
  it('recognises AWS and metadata hosts, and leaves local hosts alone', () => {
    for (const h of ['sts.amazonaws.com', 'dynamodb.test-region-1.amazonaws.com', 'agent-toolkit.us-x.api.aws', '169.254.169.254', '169.254.170.2']) expect(isAwsHost(h), h).toBe(true);
    for (const h of ['127.0.0.1', 'localhost', 'example.com', 'notamazonaws.com']) expect(isAwsHost(h), h).toBe(false);
  });

  it('a raw connection to an AWS endpoint is blocked and recorded', async () => {
    const { result: err, blocked } = await expectBlocked(() => connectError('sts.amazonaws.com'));
    expect(err.code).toBe(BLOCKED_CODE);
    expect(blocked).toEqual(['sts.amazonaws.com']);
  });

  it('an AWS SDK request is stopped before it leaves the machine', async () => {
    // Dummy credentials and a non-existent region: even without the tripwire this could not authenticate anywhere.
    const client = new DynamoDBClient({ region: 'test-region-1', maxAttempts: 1, credentials: { accessKeyId: 'x', secretAccessKey: 'x' } });
    const { result: err, blocked } = await expectBlocked(() => client.send(new GetItemCommand({ TableName: 't', Key: { pk: { S: 'p' } } })).then(() => null, (e: unknown) => e));
    expect(err).toMatchObject({ code: BLOCKED_CODE });
    expect(blocked).toEqual(['dynamodb.test-region-1.amazonaws.com']);
    client.destroy();
  });

  it('local connections still work (the dev server tests rely on them)', async () => {
    const server = net.createServer((s) => s.end());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port }, () => {
        s.destroy();
        resolve(true);
      });
      s.on('error', () => resolve(false));
    });
    server.close();
    expect(ok).toBe(true);
  });
});

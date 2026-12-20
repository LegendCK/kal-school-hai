// M2-local: the SAM local-invoke setup cannot reach AWS. Static checks of scripts/m2/local-invoke.sh, the local
// environment file and the events. (The invocation itself needs Docker and is recorded in IMPLEMENTATION_STATUS.)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProcessEvent } from '@ksh/api';
import { loadTemplate } from './cfn-yaml.js';

const ROOT = join(import.meta.dirname, '..', '..');
const { t } = loadTemplate(join(ROOT, 'template.yaml'));
const script = readFileSync(join(ROOT, 'scripts', 'm2', 'local-invoke.sh'), 'utf8');
const code = script
  .split('\n')
  .filter((l) => !/^\s*#/.test(l))
  .join('\n');

describe('scripts/m2/local-invoke.sh', () => {
  it('removes AWS credentials and profiles, points the CLI config at nothing, and turns telemetry off', () => {
    for (const v of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_DEFAULT_PROFILE', 'AWS_ENDPOINT_URL', 'KSH_ALLOW_LIVE_AWS']) {
      expect(code, v).toMatch(new RegExp(`unset[^\\n]*(\\\\\\n[^\\n]*)*\\b${v}\\b`));
    }
    expect(code).toMatch(/AWS_CONFIG_FILE="\$ROOT\/\.aws-sam\/no-aws-config"/);
    expect(code).toMatch(/AWS_SHARED_CREDENTIALS_FILE="\$ROOT\/\.aws-sam\/no-aws-credentials"/);
    expect(code).toMatch(/AWS_EC2_METADATA_DISABLED=true/);
    expect(code).toMatch(/SAM_CLI_TELEMETRY=0/);
  });

  it('every invoke uses --skip-pull-image; only build and local invoke are used; no aws CLI', () => {
    const sam = [...code.matchAll(/\bsam[ \t]+([a-z-]+)([ \t]+[a-z-]+)?/g)].map((m) => `${m[1]}${m[2] ?? ''}`.trim());
    expect([...new Set(sam)].sort()).toEqual(['build', 'local invoke']);
    for (const l of code.split('\n').filter((x) => /sam local invoke/.test(x))) expect(l).toMatch(/--skip-pull-image/);
    expect(code).not.toMatch(/\baws\s+[a-z]/);
    expect(code).not.toMatch(/deploy|sam sync|sam logs|sam delete|sam remote/);
  });
});

describe('local environment file (sam --env-vars)', () => {
  const env = JSON.parse(readFileSync(join(ROOT, 'env.local.example.json'), 'utf8')) as { Parameters: Record<string, string> };
  const declared = Object.keys(t.Globals.Function.Environment.Variables);

  it('sets only variables the template declares (SAM ignores others), with local placeholder names', () => {
    for (const k of Object.keys(env.Parameters)) expect(declared, k).toContain(k);
    expect(env.Parameters.TABLE_ORDERS).toMatch(/^local-/);
    expect(env.Parameters.BUCKET_DATA).toMatch(/^local-/);
  });

  it('names no AWS endpoint, credential, account or region, and keeps paid providers off', () => {
    const text = JSON.stringify(env);
    expect(text).not.toMatch(/amazonaws\.com|AKIA|aws_access|secret_access|\b\d{12}\b|ENDPOINT|PROFILE/i);
    expect(text).not.toMatch(/\b(ap|us|eu)-[a-z]+-\d\b/);
    expect(env.Parameters).toMatchObject({ ENABLE_TEXTRACT: 'false', ENABLE_BEDROCK: 'false', OCR_PROVIDER: 'tesseract' });
    expect(env.Parameters.ADAPTERS).toBeUndefined();
  });

  it('a personal env.local.json stays git-ignored; only the example is tracked', () => {
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8')).toMatch(/^env\.local\.json$/m);
  });
});

describe('events/', () => {
  const events = Object.fromEntries(readdirSync(join(ROOT, 'events')).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(readFileSync(join(ROOT, 'events', f), 'utf8'))]));

  it('the process event is a valid worker event', () => {
    expect(ProcessEvent.safeParse(events['process.json']).success).toBe(true);
  });

  it('the HTTP events are API Gateway v2 events for a declared public route and an admin path', () => {
    const routes = Object.values(t.Resources.PublicApiFunction!.Properties.Events as Record<string, { Properties: { Method: string; Path: string } }>).map((e) => `${e.Properties.Method} ${e.Properties.Path}`);
    expect(events['health.json']).toMatchObject({ version: '2.0', rawPath: '/v1/health' });
    expect(routes).toContain(events['health.json'].routeKey);
    expect(events['admin-health.json'].rawPath).toMatch(/^\/v1\/admin\//);
  });

  it('carry no real account id, IP or personal data', () => {
    const text = JSON.stringify(events);
    expect(text).not.toMatch(/\b(?!000000000000)\d{12}\b/);
    expect([...text.matchAll(/"sourceIp":\s*"([^"]+)"/g)].map((m) => m[1])).toEqual(['127.0.0.1', '127.0.0.1']);
  });
});

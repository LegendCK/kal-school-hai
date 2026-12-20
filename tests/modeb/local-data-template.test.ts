// Mode B provisioning (scripts/sam-aws-data/setup.sh, infra/local-data/app-role-policy.json): only the audited data
// resources and one role, cost-safe settings, a private bucket, and a role whose grants are the application's data
// grants without Lambda. Static checks of the files; they do not contact AWS.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTemplate } from '../m2/cfn-yaml.js';
import { ROOT } from '../helpers.js';
import { readCorpus } from '../../scripts/lib/corpus-publish.js';

type Stmt = { Sid?: string; Effect: string; Action: string | string[]; Resource: string | string[]; Condition?: unknown };
const acts = (s: Stmt) => (Array.isArray(s.Action) ? s.Action : [s.Action]);
const res = (s: Stmt) => (Array.isArray(s.Resource) ? s.Resource : [s.Resource]);
const policy = JSON.parse(readFileSync(join(ROOT, 'infra/local-data/app-role-policy.json'), 'utf8')) as { Statement: Stmt[] };
const setup = readFileSync(join(ROOT, 'scripts/sam-aws-data/setup.sh'), 'utf8');
const app = loadTemplate(join(ROOT, 'template.yaml')).t;

describe('Mode B role policy', () => {
  const allow = policy.Statement.filter((s) => s.Effect === 'Allow');
  it('allows only S3, DynamoDB and SSM data actions, on the localdev resources only', () => {
    for (const s of allow) {
      for (const a of acts(s)) expect(a, s.Sid).toMatch(/^(s3|dynamodb|ssm):[A-Za-z]+$/);
      for (const r of res(s)) {
        expect(r, s.Sid).not.toBe('*');
        expect(r, s.Sid).toMatch(/ksh-localdev-|\/ksh\/localdev\//);
      }
    }
  });
  it('explicitly denies lambda, iam and cloudformation', () => {
    const deny = policy.Statement.filter((s) => s.Effect === 'Deny');
    expect(deny).toHaveLength(1);
    expect(acts(deny[0]!).sort()).toEqual(['cloudformation:*', 'iam:*', 'lambda:*']);
  });
  it("every allowed action is one the application's functions are granted in the application template", () => {
    const granted = new Set<string>();
    for (const fn of ['PublicApiFunction', 'ProcessFunction']) {
      for (const p of (app.Resources[fn] as any).Properties.Policies) for (const s of (p.Statement ?? []) as Stmt[]) acts(s).forEach((a) => granted.add(a));
    }
    for (const s of allow) for (const a of acts(s)) expect(granted.has(a), a).toBe(true);
  });
  it('keeps the DynamoDB key-prefix conditions of the application template', () => {
    for (const sid of ['OrdersRead', 'VerificationsReadWrite', 'OpsCountersAndIndex']) {
      expect(JSON.stringify(allow.find((s) => s.Sid === sid)!.Condition), sid).toContain('dynamodb:LeadingKeys');
    }
  });
});

describe('Mode B setup script', () => {
  it('creates only the audited resource kinds', () => {
    const creates = [...setup.matchAll(/aws (\S+) (create-[a-z-]+|put-parameter)/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(new Set(creates)).toEqual(new Set(['s3api create-bucket', 'dynamodb create-table', 'ssm put-parameter', 'iam create-role']));
    for (const forbidden of ['lambda ', 'apigateway', 'cloudfront', 'cloudformation create', 'cloudformation deploy', 'sam deploy', 'ec2 ', 'kms create-key']) {
      expect(setup, forbidden).not.toContain(`aws ${forbidden}`);
    }
    expect(setup).not.toMatch(/\bsam deploy\b/);
  });
  it('tables are on-demand; the bucket is private, encrypted, TLS-only and expires uploads', () => {
    expect(setup).toContain('--billing-mode PAY_PER_REQUEST');
    expect(setup).not.toMatch(/provisioned-throughput|point-in-time|stream-specification/i);
    expect(setup).toContain('BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true');
    expect(setup).toContain('"SSEAlgorithm":"AES256"');
    expect(setup).toContain('"aws:SecureTransport":"false"');
    expect(setup).toMatch(/"Prefix":"uploads\/"\},"Expiration":\{"Days":1\}/);
    expect(setup).not.toMatch(/put-bucket-versioning/);
  });
  it('the role is assumable only by the developer role, for one hour, and the secret is never echoed', () => {
    expect(setup).toContain('"Principal":{"AWS":"$DEV_ROLE_ARN"},"Action":"sts:AssumeRole"');
    expect(setup).toContain('--max-session-duration 3600');
    expect(setup).toContain('Type:"SecureString"');
    expect(setup).not.toMatch(/echo[^\n]*randomBytes|--value "\$/);
  });
  it('refuses to run as the app role and checks the Region', () => {
    expect(setup).toContain('signed in as $ROLE_NAME itself');
    expect(setup).toMatch(/this project uses \$REGION/);
  });
});

describe('Mode B start script', () => {
  const start = readFileSync(join(ROOT, 'scripts/sam-aws-data/start.sh'), 'utf8');
  const template = readFileSync(join(ROOT, 'template.yaml'), 'utf8');
  it("runs the functions with the Docker host's architecture (no QEMU emulation), leaving the template default for AWS", () => {
    expect(start).toContain("docker info --format '{{.Architecture}}'");
    expect(start).toContain('--parameter-overrides "LambdaArchitecture=$LOCAL_ARCH"');
    expect(start).toMatch(/sam build "\$\{ARCH\[@\]\}"/);
    expect(start).toMatch(/COMMON=\("\$\{ARCH\[@\]\}"/);
    expect(template).toMatch(/LambdaArchitecture:\r?\n\s+Type: String\r?\n\s+Default: arm64/);
  });
  it('invokes Lambda only on the local SAM endpoint, never deploys', () => {
    expect(start).toContain('sam local start-lambda');
    expect(start).not.toMatch(/sam deploy|sam sync|aws lambda invoke/);
  });
});

describe('corpus publish with the SYNTHETIC demo orders', () => {
  it('adds the two syn- orders on dev, and refuses them on prod', () => {
    const plain = readCorpus(ROOT, 'dev', '2026-12-20');
    const demo = readCorpus(ROOT, 'dev', '2026-12-20', { demo: true });
    expect(demo.orders.length).toBe(plain.orders.length + 2);
    expect(demo.orders.filter((o) => o.orderId.startsWith('syn-')).every((o) => o.synthetic)).toBe(true);
    expect(() => readCorpus(ROOT, 'prod', '2026-12-20', { demo: true })).toThrow(/dev only/);
  });
});

// M2 slice 3 (CS-04): least-privilege IAM per Lambda, read from template.yaml without any AWS call.
// The expected grants are written out in full below, so any widening of a role fails this file and needs review.
// A second set of checks ties the grants to the code: the DynamoDB key prefixes, S3 prefixes and SDK commands the
// adapters use must be covered, and nothing beyond them may be granted.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTemplate, ofType } from './cfn-yaml.js';

const ROOT = join(import.meta.dirname, '..', '..');
const { t } = loadTemplate(join(ROOT, 'template.yaml'));

interface Statement {
  Sid: string;
  Effect: 'Allow' | 'Deny';
  Action: string | string[];
  Resource: unknown;
  Condition?: Record<string, Record<string, string[]>>;
}
type Params = Record<string, string>;

const defaults = (): Params => Object.fromEntries(Object.entries(t.Parameters).map(([k, p]) => [k, String(p.Default ?? '')]));

/** Evaluates the template's conditions for a parameter set (only the intrinsics the template uses). */
function evalCond(node: unknown, params: Params): boolean {
  const n = node as Record<string, unknown>;
  if ('Condition' in n) return evalCond(t.Conditions[n.Condition as string], params);
  if ('Fn::Equals' in n) {
    const [a, b] = (n['Fn::Equals'] as unknown[]).map((x) => (typeof x === 'object' && x && 'Ref' in x ? params[(x as { Ref: string }).Ref] : x));
    return String(a) === String(b);
  }
  if ('Fn::Or' in n) return (n['Fn::Or'] as unknown[]).some((x) => evalCond(x, params));
  if ('Fn::And' in n) return (n['Fn::And'] as unknown[]).every((x) => evalCond(x, params));
  if ('Fn::Not' in n) return !evalCond((n['Fn::Not'] as unknown[])[0], params);
  throw new Error(`unsupported condition ${JSON.stringify(n)}`);
}

/** The inline statements a function's role gets for a parameter set, with `!If` policy entries resolved. */
function statements(fn: string, params: Params = defaults()): Statement[] {
  const policies = t.Resources[fn]!.Properties.Policies as unknown[];
  return policies.flatMap((p) => {
    const e = p as Record<string, unknown>;
    if ('Fn::If' in e) {
      const [cond, yes, no] = e['Fn::If'] as [string, unknown, unknown];
      const chosen = evalCond(t.Conditions[cond], params) ? yes : no;
      return typeof chosen === 'object' && chosen && 'Ref' in chosen ? [] : ((chosen as { Statement: Statement[] }).Statement ?? []);
    }
    return (e as { Statement: Statement[] }).Statement;
  });
}

const actions = (s: Statement) => (Array.isArray(s.Action) ? s.Action : [s.Action]);
/** A compact, comparable rendering of a resource (logical ids and the text of !Sub). */
const res = (r: unknown): string[] =>
  Array.isArray(r)
    ? r.flatMap(res)
    : typeof r === 'string'
      ? [r]
      : 'Fn::GetAtt' in (r as object)
        ? [(r as { 'Fn::GetAtt': string[] })['Fn::GetAtt'].join('.')]
        : [String((r as { 'Fn::Sub': string })['Fn::Sub'])];
const grants = (fn: string, params?: Params) =>
  statements(fn, params)
    .flatMap((s) => actions(s).flatMap((a) => res(s.Resource).map((r) => `${a} ${r}`)))
    .sort();

const ACCT = 'arn:${AWS::Partition}';
const SECRET = `${ACCT}:ssm:\${AWS::Region}:\${AWS::AccountId}:parameter/ksh/\${Stage}/ip-hash-secret`;
const FLAGS = `${ACCT}:ssm:\${AWS::Region}:\${AWS::AccountId}:parameter/ksh/\${Stage}/flags`;
const DATA = `${ACCT}:s3:::ksh-\${Stage}-data-\${AWS::AccountId}-\${AWS::Region}`;
const WORKER = `${ACCT}:lambda:\${AWS::Region}:\${AWS::AccountId}:function:ksh-\${Stage}-process`;

const EXPECTED: Record<string, string[]> = {
  PublicApiFunction: [
    'dynamodb:GetItem OrdersTable.Arn',
    'dynamodb:GetItem ${OrdersTable.Arn}/index/gsi1',
    'dynamodb:Query OrdersTable.Arn',
    'dynamodb:Query ${OrdersTable.Arn}/index/gsi1',
    'dynamodb:GetItem VerificationsTable.Arn',
    'dynamodb:PutItem VerificationsTable.Arn',
    'dynamodb:UpdateItem VerificationsTable.Arn',
    'dynamodb:DeleteItem VerificationsTable.Arn',
    'dynamodb:GetItem OpsTable.Arn',
    'dynamodb:UpdateItem OpsTable.Arn',
    `s3:PutObject ${DATA}/uploads/*`,
    `s3:GetObject ${DATA}/uploads/*`,
    `s3:DeleteObject ${DATA}/uploads/*`,
    `s3:GetObject ${DATA}/ocr/*`,
    `s3:DeleteObject ${DATA}/ocr/*`,
    `s3:GetObject ${DATA}/ready/*`,
    `s3:ListBucket ${DATA}`,
    's3:GetObject ${CorpusBucket.Arn}/orders/*',
    `lambda:InvokeFunction ${WORKER}`,
    `ssm:GetParameter ${FLAGS}`,
    `ssm:GetParameter ${SECRET}`,
  ].sort(),
  AdminApiFunction: [`ssm:GetParameter ${SECRET}`],
  ProcessFunction: [
    'dynamodb:GetItem OrdersTable.Arn',
    'dynamodb:GetItem ${OrdersTable.Arn}/index/gsi1',
    'dynamodb:Query OrdersTable.Arn',
    'dynamodb:Query ${OrdersTable.Arn}/index/gsi1',
    'dynamodb:GetItem VerificationsTable.Arn',
    'dynamodb:UpdateItem VerificationsTable.Arn',
    'dynamodb:GetItem OpsTable.Arn',
    `s3:GetObject ${DATA}/uploads/*`,
    `s3:GetObject ${DATA}/ocr/*`,
    `s3:PutObject ${DATA}/ocr/*`,
    `s3:ListBucket ${DATA}`,
    `lambda:InvokeFunction ${WORKER}`,
    `ssm:GetParameter ${SECRET}`,
  ].sort(),
};

const FUNCTIONS = ofType(t, 'AWS::Serverless::Function').map(([id]) => id);

describe('CS-04 least privilege per function (default parameters)', () => {
  it('there are exactly the three functions, each with a SAM-generated role (no Role override, no extra IAM roles)', () => {
    expect(FUNCTIONS.sort()).toEqual(['AdminApiFunction', 'ProcessFunction', 'PublicApiFunction']);
    for (const id of FUNCTIONS) {
      expect(t.Resources[id]!.Properties.Role, id).toBeUndefined();
      expect(t.Resources[id]!.Properties.PermissionsBoundary, id).toBeUndefined();
    }
    expect(ofType(t, 'AWS::IAM::Role')).toEqual([]);
    expect(ofType(t, 'AWS::IAM::User')).toEqual([]);
    expect(ofType(t, 'AWS::IAM::Policy')).toEqual([]);
  });

  for (const fn of Object.keys(EXPECTED)) {
    it(`${fn} grants exactly the reviewed actions and resources`, () => {
      expect(grants(fn)).toEqual(EXPECTED[fn]);
    });
  }

  it('AdminApiFunction stays minimal: one statement, the IP-hash secret only, and no routes', () => {
    const s = statements('AdminApiFunction');
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ Effect: 'Allow', Action: 'ssm:GetParameter' });
    expect(t.Resources.AdminApiFunction!.Properties.Events).toBeUndefined();
  });

  it('no Allow uses a wildcard action, a wildcard resource, iam:*, sts:* or PassRole', () => {
    for (const fn of FUNCTIONS) {
      for (const s of statements(fn)) {
        expect(s.Effect, `${fn} ${s.Sid}`).toBe('Allow');
        for (const a of actions(s)) {
          expect(a, `${fn} ${s.Sid}`).not.toMatch(/\*|^iam:|^sts:|PassRole/);
        }
        for (const r of res(s.Resource)) expect(r, `${fn} ${s.Sid}`).not.toBe('*');
      }
    }
  });

  it('every DynamoDB statement is limited by dynamodb:LeadingKeys to the prefixes that function needs', () => {
    const leading = (fn: string) =>
      Object.fromEntries(
        statements(fn)
          .filter((s) => actions(s).some((a) => a.startsWith('dynamodb:')))
          .map((s) => [s.Sid, s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']]),
      );
    expect(leading('PublicApiFunction')).toEqual({
      OrdersRead: ['ORDER#*', 'DISTRICT#*'],
      VerificationsReadWrite: ['VER#*', 'UPL#*', 'IDEM#*'],
      OpsCountersAndIndex: ['RL#*', 'CAP#*', 'INDEX#*'],
    });
    expect(leading('ProcessFunction')).toEqual({ OrdersRead: ['ORDER#*', 'DISTRICT#*'], VerificationsUpdate: ['VER#*'], IndexMetaRead: ['INDEX#*'] });
  });

  it('the Process role cannot reach the corpus bucket, the uploads table rows, the counters or the flags', () => {
    const g = grants('ProcessFunction').join('\n');
    expect(g).not.toMatch(/CorpusBucket|\/flags|DeleteItem|PutItem|DeleteObject/);
  });
});

describe('CS-04 paid providers are off by default and add only their own grants', () => {
  it('default parameters: no Textract or Bedrock action on any role', () => {
    for (const fn of FUNCTIONS) expect(grants(fn).join('\n'), fn).not.toMatch(/textract:|bedrock:/);
  });

  it('EnableTextract=true adds exactly the three text-detection actions, to ProcessFunction only', () => {
    const on = { ...defaults(), EnableTextract: 'true' };
    const added = grants('ProcessFunction', on).filter((g) => !EXPECTED.ProcessFunction!.includes(g));
    expect(added).toEqual(['textract:DetectDocumentText *', 'textract:GetDocumentTextDetection *', 'textract:StartDocumentTextDetection *']);
    expect(grants('PublicApiFunction', on)).toEqual(EXPECTED.PublicApiFunction);
    expect(grants('AdminApiFunction', on)).toEqual(EXPECTED.AdminApiFunction);
  });

  it('EnableBedrock=true adds only bedrock:InvokeModel on one in-Region foundation model, to ProcessFunction only', () => {
    const on = { ...defaults(), EnableBedrock: 'true' };
    const added = grants('ProcessFunction', on).filter((g) => !EXPECTED.ProcessFunction!.includes(g));
    expect(added).toEqual([`bedrock:InvokeModel ${ACCT}:bedrock:\${AWS::Region}::foundation-model/\${BedrockModelId}`]);
    expect(grants('PublicApiFunction', on)).toEqual(EXPECTED.PublicApiFunction);
  });

  it('both flags default to false and only accept true/false', () => {
    for (const p of ['EnableTextract', 'EnableBedrock']) {
      expect(t.Parameters[p]!.Default, p).toBe('false');
      expect([...(t.Parameters[p]!.AllowedValues ?? [])].sort(), p).toEqual(['false', 'true']);
    }
  });
});

describe('CS-04 grants cover what the code uses, and the publisher policy is unattached', () => {
  const adapterDir = join(ROOT, 'services', 'api', 'src', 'adapters', 'aws');
  const src = readdirSync(adapterDir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => readFileSync(join(adapterDir, f), 'utf8'))
    .join('\n');

  it('every DynamoDB key prefix the adapters write or read is allowed to some role or the publisher', () => {
    const used = new Set([...src.matchAll(/(?:pk|gsi1pk): `([A-Z]+)#|bump\(`([A-Z]+)#/g)].map((m) => `${m[1] ?? m[2]}#*`));
    const allowed = new Set<string>();
    const collect = (s: Statement) => s.Condition?.['ForAllValues:StringLike']?.['dynamodb:LeadingKeys']?.forEach((k) => allowed.add(k));
    for (const fn of FUNCTIONS) statements(fn).forEach(collect);
    (t.Resources.CorpusPublisherPolicy!.Properties.PolicyDocument.Statement as Statement[]).forEach(collect);
    expect(used.size).toBeGreaterThan(5);
    for (const k of used) expect(allowed.has(k), k).toBe(true);
  });

  it('every SDK command in the adapters maps to an IAM action granted to some role or the publisher', () => {
    const action: Record<string, string[]> = {
      GetCommand: ['dynamodb:GetItem'],
      PutCommand: ['dynamodb:PutItem'],
      UpdateCommand: ['dynamodb:UpdateItem'],
      DeleteCommand: ['dynamodb:DeleteItem'],
      QueryCommand: ['dynamodb:Query'],
      // TransactWriteItems is authorised per item action (orders: publisher; create: Public).
      TransactWriteCommand: ['dynamodb:PutItem'],
      PutObjectCommand: ['s3:PutObject'],
      GetObjectCommand: ['s3:GetObject'],
      DeleteObjectsCommand: ['s3:DeleteObject'],
      ListObjectsV2Command: ['s3:ListBucket'],
      InvokeCommand: ['lambda:InvokeFunction'],
      GetParameterCommand: ['ssm:GetParameter'],
      // Mode B's start-up identity check. STS GetCallerIdentity needs no IAM permission (it cannot be denied).
      GetCallerIdentityCommand: [],
    };
    const used = new Set([...src.matchAll(/new ([A-Za-z0-9]+Command)\(/g)].map((m) => m[1]!));
    const granted = new Set<string>();
    for (const fn of FUNCTIONS) statements(fn).forEach((s) => actions(s).forEach((a) => granted.add(a)));
    (t.Resources.CorpusPublisherPolicy!.Properties.PolicyDocument.Statement as Statement[]).forEach((s) => actions(s).forEach((a) => granted.add(a)));
    for (const c of used) {
      expect(action[c], `unmapped command ${c}: add it to this table and to the role that needs it`).toBeDefined();
      for (const a of action[c]!) expect(granted.has(a), `${c} -> ${a}`).toBe(true);
    }
    // Presigned POST and presigned GET are signed with the function's role: s3:PutObject on uploads/* and
    // s3:GetObject on corpus orders/* (both in the Public grants above).
    expect(grants('PublicApiFunction')).toEqual(expect.arrayContaining([`s3:PutObject ${DATA}/uploads/*`, 's3:GetObject ${CorpusBucket.Arn}/orders/*']));
  });

  it('CorpusPublisherPolicy covers every call corpus:publish makes, and nothing on the runtime data', () => {
    const pub = readFileSync(join(ROOT, 'scripts', 'corpus-publish.ts'), 'utf8');
    const used = new Set([...pub.matchAll(/new ([A-Za-z0-9]+Command)\(/g)].map((m) => m[1]!));
    expect([...used].sort()).toEqual(['HeadObjectCommand', 'PutObjectCommand']);
    const st = t.Resources.CorpusPublisherPolicy!.Properties.PolicyDocument.Statement as Statement[];
    const g = st.flatMap((s) => actions(s).flatMap((a) => res(s.Resource).map((r) => `${a} ${r}`))).sort();
    // HeadObject is authorised by s3:GetObject. Orders: the repository's GetItem + TransactWriteItems(Put).
    // Ops: GetItem/PutItem for INDEX# and AUDIT# only (LeadingKeys).
    expect(g).toEqual(
      [
        'dynamodb:GetItem OrdersTable.Arn',
        'dynamodb:PutItem OrdersTable.Arn',
        'dynamodb:GetItem OpsTable.Arn',
        'dynamodb:PutItem OpsTable.Arn',
        's3:GetObject ${CorpusBucket.Arn}/*',
        's3:PutObject ${CorpusBucket.Arn}/*',
        's3:ListBucket CorpusBucket.Arn',
      ].sort(),
    );
    expect(st.find((s) => s.Sid === 'IndexMetaAndAudit')!.Condition).toEqual({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['INDEX#*', 'AUDIT#*'] } });
    expect(g.join('\n')).not.toMatch(/VerificationsTable|DataBucket|WebBucket/);
  });

  it('CorpusPublisherPolicy is a managed policy attached to no role, user or group', () => {
    const p = t.Resources.CorpusPublisherPolicy!.Properties;
    expect(p.Roles).toBeUndefined();
    expect(p.Users).toBeUndefined();
    expect(p.Groups).toBeUndefined();
    const all = (p.PolicyDocument.Statement as Statement[]).flatMap(actions);
    expect(all.join(' ')).not.toMatch(/Delete|\*|iam:|sts:/);
  });
});


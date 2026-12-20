// M2 slice 2: template.yaml assertions (TESTING_STRATEGY CS-05, region neutrality, INFRASTRUCTURE_DEPLOYMENT 4-10).
// Reads the template as data; nothing is deployed and no AWS API is called. cfn-lint and `sam validate --lint` run
// separately (see IMPLEMENTATION_STATUS) and are not repeated here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { loadTemplate, ofType } from './cfn-yaml.js';

const ROOT = join(import.meta.dirname, '..', '..');
const { text, t } = loadTemplate(join(ROOT, 'template.yaml'));
const R = t.Resources;
const fn = (id: string) => R[id]!.Properties;

describe('region neutrality and runtime', () => {
  it('no AWS region literal anywhere in the template (regions come from AWS::Region)', () => {
    expect(text).not.toMatch(/\b(?:af|ap|ca|eu|il|me|mx|sa|us|cn)-(?:north|south|east|west|central|northeast|southeast|southwest|northwest)-\d\b/);
  });

  it('Node.js 26 only, and arm64 is the default architecture', () => {
    expect(t.Parameters.LambdaRuntime).toMatchObject({ Default: 'nodejs26.x', AllowedValues: ['nodejs26.x'] });
    expect(t.Parameters.LambdaArchitecture).toMatchObject({ Default: 'arm64', AllowedValues: ['arm64', 'x86_64'] });
    expect(t.Globals.Function.Runtime).toEqual({ Ref: 'LambdaRuntime' });
    expect(t.Globals.Function.Architectures).toEqual([{ Ref: 'LambdaArchitecture' }]);
  });

  it('only local x86_64 runs override the architecture (samconfig local sections), never a deploy section', () => {
    const cfg = readFileSync(join(ROOT, 'samconfig.toml'), 'utf8');
    expect(cfg).not.toMatch(/\[[^\]]*deploy[^\]]*\]/);
    for (const m of cfg.matchAll(/^\[([^\]]+)\][^[]*LambdaArchitecture=x86_64/gm)) expect(m[1]).toMatch(/^default\.local_(invoke|start_api)\.parameters$/);
  });
});

describe('CS-05 cost and abuse controls', () => {
  it('ProcessFunction: reserved concurrency 5, no async retries, 180 s, memory a parameter defaulting to 2048 MB', () => {
    const p = fn('ProcessFunction');
    expect(p.ReservedConcurrentExecutions).toBe(5);
    expect(p.EventInvokeConfig).toEqual({ MaximumRetryAttempts: 0, MaximumEventAgeInSeconds: 60 });
    expect(p.Timeout).toBe(180);
    expect(p.MemorySize).toEqual({ Ref: 'ProcessMemorySize' });
    expect(t.Parameters.ProcessMemorySize).toMatchObject({ Default: 2048 });
  });

  it('API throttling: stage default 20/40, writes 5 rps, every route throttled', () => {
    const api = R.HttpApi!.Properties;
    expect(api.DefaultRouteSettings).toEqual({ ThrottlingRateLimit: 20, ThrottlingBurstLimit: 40 });
    for (const k of ['POST /v1/uploads', 'POST /v1/verifications', 'POST /v1/verifications/{verificationId}/corrections']) expect(api.RouteSettings[k]).toEqual({ ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 });
    const routes = Object.values(fn('PublicApiFunction').Events as Record<string, { Properties: { Method: string; Path: string } }>).map((e) => `${e.Properties.Method} ${e.Properties.Path}`);
    expect(Object.keys(api.RouteSettings).sort()).toEqual([...routes].sort());
    for (const v of Object.values(api.RouteSettings) as { ThrottlingRateLimit: number }[]) expect(v.ThrottlingRateLimit).toBeLessThanOrEqual(10);
  });

  it('S3 lifecycle: uploads 1 day, OCR output 7 days, incomplete multipart uploads 1 day', () => {
    expect(fn('DataBucket').LifecycleConfiguration.Rules).toEqual([
      { Id: 'expire-uploads', Status: 'Enabled', Prefix: 'uploads/', ExpirationInDays: 1 },
      { Id: 'expire-ocr', Status: 'Enabled', Prefix: 'ocr/', ExpirationInDays: 7 },
      { Id: 'abort-multipart', Status: 'Enabled', AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 } },
    ]);
  });

  it('every log group keeps 14 days, and every function logs to its own declared group', () => {
    const groups = ofType(t, 'AWS::Logs::LogGroup');
    expect(groups.map(([id]) => id).sort()).toEqual(['AdminApiLogGroup', 'ApiAccessLogGroup', 'ProcessLogGroup', 'PublicApiLogGroup']);
    for (const [, g] of groups) expect(g.Properties.RetentionInDays).toBe(14);
    for (const [id, f] of ofType(t, 'AWS::Serverless::Function')) expect(f.Properties.LoggingConfig.LogGroup, id).toEqual({ Ref: id.replace('Function', 'LogGroup') });
  });

  it('alerts topic and the seven alarms of INFRASTRUCTURE 10, all notifying the topic; Bedrock alarm only with Bedrock', () => {
    expect(fn('AlertsTopic').Subscription).toEqual([{ Protocol: 'email', Endpoint: { Ref: 'AlertEmail' } }]);
    const alarms = ofType(t, 'AWS::CloudWatch::Alarm');
    expect(alarms.map(([id]) => id).sort()).toEqual(['Api5xxAlarm', 'BedrockFallbackAlarm', 'DailyCapHitAlarm', 'DdbThrottleAlarm', 'OcrUnavailableAlarm', 'ProcessErrorsAlarm', 'ProcessThrottlesAlarm']);
    for (const [, a] of alarms) expect(a.Properties.AlarmActions).toEqual([{ Ref: 'AlertsTopic' }]);
    expect(R.BedrockFallbackAlarm!.Condition).toBe('BedrockOn');
  });

  it('log-based metrics match what the code logs (worker failureCode, request errorCode)', () => {
    expect(fn('OcrUnavailableMetricFilter').FilterPattern).toBe('{ $.msg = "verification" && $.failureCode = "OCR_UNAVAILABLE" }');
    expect(fn('DailyCapHitMetricFilter').FilterPattern).toBe('{ $.msg = "request" && $.errorCode = "DAILY_CAPACITY_REACHED" }');
    const worker = readFileSync(join(ROOT, 'services/api/src/pipeline/worker.ts'), 'utf8');
    const app = readFileSync(join(ROOT, 'services/api/src/app.ts'), 'utf8');
    expect(worker).toContain("msg: 'verification'");
    expect(worker).toContain('failureCode');
    expect(app).toContain("msg: 'request'");
    expect(app).toContain("'DAILY_CAPACITY_REACHED'");
  });

  it('no budget in the template (scripts/create-budget.sh, owner-run)', () => {
    expect(Object.values(R).some((r) => r.Type.startsWith('AWS::Budgets::'))).toBe(false);
  });
});

describe('routes, admin and edge blocking', () => {
  const appRoutes = () => {
    const src = readFileSync(join(ROOT, 'services/api/src/app.ts'), 'utf8');
    return [...src.matchAll(/\[\s*'(GET|POST|PUT|DELETE|PATCH)',\s*'(\/v1\/[^']+)'/g)].map((m) => `${m[1]} ${m[2]}`).sort();
  };

  it('the public function serves exactly the app routes under /v1 (the local upload stand-in is not routed)', () => {
    const routes = Object.values(fn('PublicApiFunction').Events as Record<string, { Type: string; Properties: { Method: string; Path: string; ApiId: unknown } }>).map((e) => {
      expect(e.Type).toBe('HttpApi');
      expect(e.Properties.ApiId).toEqual({ Ref: 'HttpApi' });
      return `${e.Properties.Method} ${e.Properties.Path}`;
    });
    expect(routes.sort()).toEqual(appRoutes());
    expect(routes).toHaveLength(17);
    expect(routes.some((r) => r.includes('/admin'))).toBe(false);
  });

  it('AdminApiFunction exists with no routes, reserved concurrency 2 and only the secret read', () => {
    const p = fn('AdminApiFunction');
    expect(p.Events).toBeUndefined();
    expect(p.ReservedConcurrentExecutions).toBe(2);
    expect(p.Policies).toHaveLength(1);
    expect(p.Policies[0].Statement).toEqual([
      { Sid: 'SecretOnly', Effect: 'Allow', Action: 'ssm:GetParameter', Resource: { 'Fn::Sub': 'arn:${AWS::Partition}:ssm:${AWS::Region}:${AWS::AccountId}:parameter/ksh/${Stage}/ip-hash-secret' } },
    ]);
  });

  const cloudfrontFn = (id: string) => {
    const code = fn(id).FunctionCode as string;
    return (event: unknown) => runInNewContext(`${code}\nhandler(event)`, { event }) as { statusCode?: number; uri?: string; body?: { data: string } };
  };
  const ev = (uri: string) => ({ request: { uri, method: 'GET', headers: {} } });

  it('/v1/* goes to the API with caching off and the admin block on viewer-request; it answers 403 for /v1/admin', () => {
    const cfg = fn('Distribution').DistributionConfig;
    const api = cfg.CacheBehaviors.find((b: { PathPattern: string }) => b.PathPattern === '/v1/*');
    expect(api).toMatchObject({ TargetOriginId: 'api', ViewerProtocolPolicy: 'redirect-to-https', CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad' });
    expect(api.FunctionAssociations).toEqual([{ EventType: 'viewer-request', FunctionARN: { 'Fn::GetAtt': ['BlockAdminFunction', 'FunctionMetadata', 'FunctionARN'] } }]);
    const block = cloudfrontFn('BlockAdminFunction');
    for (const uri of ['/v1/admin', '/v1/admin/', '/v1/admin/orders', '/v1/admin/verifications/x/reprocess']) {
      const r = block(ev(uri));
      expect(r.statusCode, uri).toBe(403);
      expect(JSON.parse(r.body!.data).error.code).toBe('FORBIDDEN');
    }
    for (const uri of ['/v1/health', '/v1/administer', '/v1/orders/admin']) expect(block(ev(uri)).uri, uri).toBe(uri);
  });

  it('the SPA rewrite runs on the web behaviour only and leaves files alone', () => {
    const cfg = fn('Distribution').DistributionConfig;
    expect(cfg.DefaultCacheBehavior.FunctionAssociations[0].FunctionARN).toEqual({ 'Fn::GetAtt': ['SpaRewriteFunction', 'FunctionMetadata', 'FunctionARN'] });
    expect(cfg.CustomErrorResponses).toBeUndefined();
    const spa = cloudfrontFn('SpaRewriteFunction');
    expect(spa(ev('/check')).uri).toBe('/index.html');
    expect(spa(ev('/result/ver_x')).uri).toBe('/index.html');
    expect(spa(ev('/assets/index-abc.js')).uri).toBe('/assets/index-abc.js');
    expect(spa(ev('/samples/sample-match.png')).uri).toBe('/samples/sample-match.png');
  });

  it('HTTPS only, OAC for the web bucket, security headers with a CSP that allows the data bucket for uploads', () => {
    const cfg = fn('Distribution').DistributionConfig;
    expect(cfg.DefaultCacheBehavior.ViewerProtocolPolicy).toBe('redirect-to-https');
    expect(cfg.Origins.find((o: { Id: string }) => o.Id === 'api').CustomOriginConfig).toEqual({ OriginProtocolPolicy: 'https-only', OriginSSLProtocols: ['TLSv1.2'] });
    expect(cfg.Origins.find((o: { Id: string }) => o.Id === 'web').OriginAccessControlId).toEqual({ 'Fn::GetAtt': ['WebOac', 'Id'] });
    const csp = fn('SecurityHeadersPolicy').ResponseHeadersPolicyConfig.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy['Fn::Sub'] as string;
    expect(csp).toContain("connect-src 'self' https://ksh-${Stage}-data-${AWS::AccountId}-${AWS::Region}.s3.${AWS::Region}.${AWS::URLSuffix}");
    expect(csp).toContain("frame-ancestors 'none'");
    // The data bucket name in the CSP is the bucket's own name pattern.
    expect(fn('DataBucket').BucketName).toEqual({ 'Fn::Sub': 'ksh-${Stage}-data-${AWS::AccountId}-${AWS::Region}' });
  });
});

describe('storage and data', () => {
  it('every bucket blocks public access, encrypts with SSE-S3 and denies non-TLS requests', () => {
    for (const [id, b] of ofType(t, 'AWS::S3::Bucket')) {
      expect(b.Properties.PublicAccessBlockConfiguration, id).toEqual({ BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true });
      expect(b.Properties.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault.SSEAlgorithm, id).toBe('AES256');
      const policy = ofType(t, 'AWS::S3::BucketPolicy').find(([, p]) => (p.Properties.Bucket as { Ref: string }).Ref === id);
      expect(policy, id).toBeDefined();
      expect(policy![1].Properties.PolicyDocument.Statement[0]).toMatchObject({ Effect: 'Deny', Action: 's3:*', Condition: { Bool: { 'aws:SecureTransport': 'false' } } });
    }
  });

  it('data bucket CORS: POST only, from the CloudFront domain only', () => {
    expect(fn('DataBucket').CorsConfiguration.CorsRules).toEqual([
      { AllowedMethods: ['POST'], AllowedOrigins: [{ 'Fn::Sub': 'https://${Distribution.DomainName}' }], AllowedHeaders: ['*'], ExposedHeaders: ['ETag'], MaxAge: 600 },
    ]);
  });

  it('the corpus bucket is versioned and kept on stack deletion', () => {
    expect(fn('CorpusBucket').VersioningConfiguration).toEqual({ Status: 'Enabled' });
    expect(R.CorpusBucket!.DeletionPolicy).toBe('Retain');
  });

  it('tables follow DATABASE_SCHEMA: keys, gsi1 on orders, TTL expiresAt, PITR on orders only', () => {
    const orders = fn('OrdersTable');
    expect(orders.KeySchema).toEqual([{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }]);
    expect(orders.GlobalSecondaryIndexes[0]).toMatchObject({ IndexName: 'gsi1', Projection: { ProjectionType: 'ALL' } });
    expect(orders.PointInTimeRecoverySpecification).toEqual({ PointInTimeRecoveryEnabled: true });
    expect(R.OrdersTable!.DeletionPolicy).toBe('Retain');
    for (const id of ['VerificationsTable', 'OpsTable']) expect(fn(id).TimeToLiveSpecification, id).toEqual({ AttributeName: 'expiresAt', Enabled: true });
    expect(fn('VerificationsTable').PointInTimeRecoverySpecification).toEqual({ PointInTimeRecoveryEnabled: false });
    for (const [, tb] of ofType(t, 'AWS::DynamoDB::Table')) expect(tb.Properties.BillingMode).toBe('PAY_PER_REQUEST');
  });

  it('the ops TTL attribute is the one DynamoOpsRepository writes', () => {
    expect(readFileSync(join(ROOT, 'services/api/src/adapters/aws/dynamo.ts'), 'utf8')).toContain('SET expiresAt = if_not_exists(expiresAt, :exp)');
  });
});

describe('configuration and secrets', () => {
  it('functions run on AWS adapters with names from the template and the paid providers off', () => {
    const env = t.Globals.Function.Environment.Variables;
    expect(env).toMatchObject({
      ADAPTERS: 'aws',
      TABLE_ORDERS: { Ref: 'OrdersTable' },
      TABLE_VERIFICATIONS: { Ref: 'VerificationsTable' },
      TABLE_OPS: { Ref: 'OpsTable' },
      BUCKET_DATA: { 'Fn::Sub': 'ksh-${Stage}-data-${AWS::AccountId}-${AWS::Region}' },
      BUCKET_CORPUS: { Ref: 'CorpusBucket' },
      PROCESS_FUNCTION_NAME: { 'Fn::Sub': 'ksh-${Stage}-process' },
      OCR_PROVIDER: { Ref: 'OcrProvider' },
      OCR_PROVIDER_FALLBACK: 'none',
      TESSERACT_LANGS: 'eng+hin',
    });
    expect(t.Parameters.OcrProvider).toMatchObject({ Default: 'tesseract', AllowedValues: ['tesseract'] });
    expect(t.Parameters.EnableTextract).toMatchObject({ Default: 'false' });
    expect(t.Parameters.EnableBedrock).toMatchObject({ Default: 'false' });
  });

  it('the IP-hash secret is a manually created SecureString read by name; the template neither creates nor embeds it', () => {
    expect(t.Globals.Function.Environment.Variables.IP_HASH_SECRET_PARAM).toEqual({ 'Fn::Sub': '/ksh/${Stage}/ip-hash-secret' });
    const params = ofType(t, 'AWS::SSM::Parameter');
    expect(params.map(([id]) => id)).toEqual(['FlagsParameter']);
    expect(params[0]![1].Properties).toMatchObject({ Name: { 'Fn::Sub': '/ksh/${Stage}/flags' }, Type: 'String' });
    expect(JSON.parse(params[0]![1].Properties.Value)).toEqual({ pause: false, bedrockEnabled: false, dailyCap: 300, retainUploads: false });
    expect(text).not.toMatch(/SecureString/);
  });

  it('the resource set is exactly the approved inventory (three buckets, three tables, three functions, one layer)', () => {
    const count = (type: string) => ofType(t, type).length;
    expect(count('AWS::S3::Bucket')).toBe(3);
    expect(count('AWS::DynamoDB::Table')).toBe(3);
    expect(ofType(t, 'AWS::Serverless::Function').map(([id]) => id).sort()).toEqual(['AdminApiFunction', 'ProcessFunction', 'PublicApiFunction']);
    expect(ofType(t, 'AWS::Serverless::LayerVersion').map(([id]) => id)).toEqual(['OcrRuntimeLayer']);
    expect(count('AWS::Serverless::HttpApi')).toBe(1);
    expect(count('AWS::CloudFront::Distribution')).toBe(1);
    for (const type of ['AWS::EC2::VPC', 'AWS::EC2::NatGateway', 'AWS::WAFv2::WebACL', 'AWS::Cognito::UserPool', 'AWS::StepFunctions::StateMachine', 'AWS::KMS::Key']) expect(count(type), type).toBe(0);
  });
});

describe('no CloudFormation dependency cycle (checked before any change set)', () => {
  // Edges: Ref, GetAtt and ${X} in Fn::Sub inside Properties, DependsOn, plus SAM's implicit edges: an HttpApi
  // depends on every function whose events attach to it, and a function depends on what its inline policies name.
  // A cycle (once: DataBucket CORS -> Distribution -> HttpApi -> PublicApiFunction -> DataBucket) makes CloudFormation
  // reject the change set; cfn-lint did not report it.
  const graph = new Map<string, Set<string>>();
  const collect = (node: unknown, acc: Set<string>) => {
    if (Array.isArray(node)) return node.forEach((x) => collect(x, acc));
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === 'Ref' && typeof v === 'string') acc.add(v);
      else if (k === 'Fn::GetAtt') acc.add((Array.isArray(v) ? v[0] : String(v).split('.')[0]) as string);
      else if (k === 'Fn::Sub') {
        const str = Array.isArray(v) ? (v[0] as string) : (v as string);
        for (const m of str.matchAll(/\$\{([A-Za-z0-9]+)(?:\.[A-Za-z]+)?\}/g)) acc.add(m[1]!);
        if (Array.isArray(v)) collect(v[1], acc);
      } else collect(v, acc);
    }
  };
  for (const [id, r] of Object.entries(t.Resources)) {
    const acc = new Set<string>();
    // A function's Events name its API, but after the transform the edge runs API -> function (added below).
    const { Events: _events, ...props } = (r.Properties ?? {}) as Record<string, unknown>;
    collect(r.Type === 'AWS::Serverless::Function' ? props : (r.Properties ?? {}), acc);
    // SAM merges Globals.Function (environment, layers, ...) into every function.
    if (r.Type === 'AWS::Serverless::Function') collect(t.Globals.Function, acc);
    const dep = (r as { DependsOn?: string | string[] }).DependsOn;
    for (const d of dep ? (Array.isArray(dep) ? dep : [dep]) : []) acc.add(d);
    graph.set(id, new Set([...acc].filter((x) => x in t.Resources && x !== id)));
  }
  for (const [id, r] of Object.entries(t.Resources)) {
    if (r.Type !== 'AWS::Serverless::Function') continue;
    for (const ev of Object.values((r.Properties.Events ?? {}) as Record<string, { Properties: { ApiId?: { Ref: string } } }>)) {
      const api = ev.Properties.ApiId?.Ref;
      if (api) graph.get(api)!.add(id);
    }
  }

  it('the resource graph is acyclic', () => {
    const state = new Map<string, number>();
    const cycles: string[] = [];
    const visit = (u: string, path: string[]) => {
      state.set(u, 1);
      for (const v of graph.get(u) ?? []) {
        if (state.get(v) === 1) cycles.push([...path, u, v].slice(path.indexOf(v) >= 0 ? path.indexOf(v) : path.length).join(' -> '));
        else if (!state.get(v)) visit(v, [...path, u]);
      }
      state.set(u, 2);
    };
    for (const id of graph.keys()) if (!state.get(id)) visit(id, []);
    expect(cycles).toEqual([]);
  });

  it('functions name the data bucket by its deterministic name, which equals the bucket resource name', () => {
    const name = t.Resources.DataBucket!.Properties.BucketName as { 'Fn::Sub': string };
    expect(t.Globals.Function.Environment.Variables.BUCKET_DATA).toEqual(name);
    for (const fn of ['PublicApiFunction', 'AdminApiFunction', 'ProcessFunction']) {
      const deps = graph.get(fn)!;
      expect(deps.has('DataBucket'), fn).toBe(false);
    }
  });
});

describe('deployed functions pass the live-AWS guard for the right reason', () => {
  it('the template sets ADAPTERS=aws and never sets AWS_SAM_LOCAL or the local opt-in KSH_ALLOW_LIVE_AWS', () => {
    const vars = t.Globals.Function.Environment.Variables;
    expect(vars.ADAPTERS).toBe('aws');
    for (const [id, r] of Object.entries(t.Resources)) {
      const own = (r.Properties?.Environment as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {};
      for (const k of ['AWS_SAM_LOCAL', 'KSH_ALLOW_LIVE_AWS']) {
        expect(k in vars, `Globals ${k}`).toBe(false);
        expect(k in own, `${id} ${k}`).toBe(false);
      }
    }
    expect(text).not.toMatch(/AWS_SAM_LOCAL|KSH_ALLOW_LIVE_AWS/);
  });
});

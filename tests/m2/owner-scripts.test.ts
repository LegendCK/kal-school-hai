// M2: the owner-run live scripts are written and checked here, never run against AWS. Each one must refuse before
// any `aws` call unless the owner sets its confirmation variable, must never run under CI or tests, and must use
// only the AWS subcommands listed for it. Execution checks put a recording `aws` stand-in first on PATH and assert it
// was never called, so a broken guard fails here instead of reaching AWS.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');

interface OwnerScript {
  file: string;
  confirm: string;
  /** Every `aws <service> <command>` the script may run. */
  allowed: string[];
  args: string[];
}

export const OWNER_SCRIPTS: OwnerScript[] = [
  {
    file: 'scripts/audit-iam.sh',
    confirm: 'audit-iam',
    allowed: [
      'cloudformation describe-stack-resource',
      'iam get-role',
      'iam list-attached-role-policies',
      'iam simulate-principal-policy',
      'sts get-caller-identity',
    ],
    args: ['--profile', 'p', '--stack', 's'],
  },
];

const sandbox = mkdtempSync(join(tmpdir(), 'ksh-owner-scripts-'));
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

/** Runs a script with a recording `aws` stand-in first on PATH and no AWS credentials. */
function run(script: string, args: string[], extraEnv: Record<string, string>) {
  const bin = mkdtempSync(join(sandbox, 'bin-'));
  const marker = join(bin, 'aws-called');
  const shim = join(bin, 'aws');
  writeFileSync(shim, `#!/usr/bin/env bash\necho "$@" >> "${marker.replaceAll('\\', '/')}"\nexit 97\n`);
  chmodSync(shim, 0o755);
  const env: Record<string, string> = { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, ...extraEnv };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  const r = spawnSync('bash', [join(ROOT, script).replaceAll('\\', '/'), ...args], { env, encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr, awsCalled: existsSync(marker) };
}

/** `aws ...` invocations in a script, following the script's own read-only wrapper. */
function awsCommands(text: string): string[] {
  const lines = text.split('\n').filter((l) => !/^\s*#/.test(l));
  const out: string[] = [];
  for (const l of lines) {
    for (const m of l.matchAll(/\baws_ro\s+([a-z0-9-]+)\s+([a-z0-9-]+)/g)) out.push(`${m[1]} ${m[2]}`);
  }
  return out;
}

const bashAvailable = spawnSync('bash', ['-c', 'exit 0']).status === 0;

describe.each(OWNER_SCRIPTS)('owner-run script $file', (s) => {
  const text = readFileSync(join(ROOT, s.file), 'utf8');

  it('uses only its listed AWS subcommands, through one wrapper fixed to ap-south-1, with an explicit profile', () => {
    const used = awsCommands(text);
    expect(used.length).toBeGreaterThan(0);
    for (const c of used) expect(s.allowed, c).toContain(c);
    expect(text).toMatch(/REGION="ap-south-1"/);
    expect(text).toMatch(/aws --profile "\$PROFILE" --region "\$REGION"/);
    // No other direct `aws ` call outside the wrapper definition.
    const direct = text.split('\n').filter((l) => !/^\s*#/.test(l) && /(^|[\s;(|&])aws\s/.test(l) && !/aws_ro\(\)/.test(l));
    expect(direct).toEqual([]);
  });

  it('checks the confirmation and the CI/test refusal before the first AWS call', () => {
    const firstAws = text.search(/^\s*[A-Z_]+=\$\(aws_ro|^\s*aws_ro /m);
    expect(text.indexOf(`KSH_LIVE_AWS_CONFIRM:-}" != "${s.confirm}"`)).toBeGreaterThan(-1);
    expect(text.indexOf(`KSH_LIVE_AWS_CONFIRM:-}" != "${s.confirm}"`)).toBeLessThan(firstAws);
    expect(text.indexOf('-n "${CI:-}" || -n "${VITEST:-}"')).toBeLessThan(firstAws);
  });

  it.runIf(bashAvailable)('refuses without the confirmation, and never calls aws', () => {
    const r = run(s.file, s.args, {});
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/REFUSED/);
    expect(r.awsCalled).toBe(false);
  });

  it.runIf(bashAvailable)('refuses under tests even with the confirmation, and never calls aws', () => {
    const r = run(s.file, s.args, { KSH_LIVE_AWS_CONFIRM: s.confirm, VITEST: 'true' });
    expect(r.status).toBe(2);
    expect(r.awsCalled).toBe(false);
    const ci = run(s.file, s.args, { KSH_LIVE_AWS_CONFIRM: s.confirm, CI: 'true' });
    expect(ci.status).toBe(2);
    expect(ci.awsCalled).toBe(false);
  });
});

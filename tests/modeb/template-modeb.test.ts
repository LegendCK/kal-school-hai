// Mode B in the application template: the variables SAM Local needs are declared, always empty, and the deployed
// mode stays ADAPTERS=aws. Nothing here enables Mode B in a deployment.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../services/api/src/config.js';
import { loadTemplate } from '../m2/cfn-yaml.js';
import { ROOT } from '../helpers.js';

const { t } = loadTemplate(join(ROOT, 'template.yaml'));
const vars = (t as unknown as { Globals: { Function: { Environment: { Variables: Record<string, unknown> } } } }).Globals.Function.Environment.Variables;
const MODE_B = ['KSH_LOCAL_LAMBDA_ENDPOINT', 'KSH_EXPECTED_ACCOUNT_ID', 'KSH_EXPECTED_REGION', 'KSH_EXPECTED_ROLE_NAME', 'KSH_RATE_PER_HOUR', 'AWS_EC2_METADATA_DISABLED', 'FLAGS_PARAM'];

describe('application template and Mode B', () => {
  it('declares every Mode B variable, empty', () => {
    for (const k of MODE_B) expect(vars[k], k).toBe('');
  });
  it('the deployed mode stays aws, and no deployed variable enables Mode B', () => {
    expect(vars.ADAPTERS).toBe('aws');
    expect(vars.KSH_ALLOW_AWS_DATA).toBeUndefined();
    expect(vars.AWS_SAM_LOCAL).toBeUndefined();
  });
  it('the deployed environment (strings only) still loads as Mode C inside Lambda', () => {
    const env = Object.fromEntries(Object.entries(vars).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    const c = loadConfig({ ...env, AWS_EXECUTION_ENV: 'AWS_Lambda_nodejs26.x', AWS_REGION: 'ap-south-1' });
    expect(c.ADAPTERS).toBe('aws');
  });
});

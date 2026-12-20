
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const templatePath = path.resolve(process.cwd(), 'template.yaml');

describe('M2 infrastructure template', () => {
  it('exists and is valid YAML', () => {
    expect(fs.existsSync(templatePath)).toBe(true);

    const template = parse(fs.readFileSync(templatePath, 'utf8'));

    expect(template).toBeDefined();
    expect(typeof template).toBe('object');
  });

  it('defines exactly three S3 buckets', () => {
    const template = parse(fs.readFileSync(templatePath, 'utf8'));
    const resources = template.Resources ?? {};

    const buckets = Object.values(resources).filter(
      (resource: any) => resource.Type === 'AWS::S3::Bucket',
    );

    expect(buckets).toHaveLength(3);
  });

  it('defines exactly three DynamoDB tables', () => {
    const template = parse(fs.readFileSync(templatePath, 'utf8'));
    const resources = template.Resources ?? {};

    const tables = Object.values(resources).filter(
      (resource: any) => resource.Type === 'AWS::DynamoDB::Table',
    );

    expect(tables).toHaveLength(3);
  });

  it('does not hardcode an AWS region', () => {
    const source = fs.readFileSync(templatePath, 'utf8');

    expect(source).not.toMatch(/ap-south-1|ap-south-2/);
  });

  it('does not create an AWS Budget resource', () => {
    const template = parse(fs.readFileSync(templatePath, 'utf8'));
    const resources = template.Resources ?? {};

    const budgets = Object.values(resources).filter(
      (resource: any) =>
        resource.Type?.startsWith('AWS::Budgets::'),
    );

    expect(budgets).toHaveLength(0);
  });
});

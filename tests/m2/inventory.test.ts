// AWS-12, local part: the documented resource inventory and diagrams (INFRASTRUCTURE_DEPLOYMENT 4 and 5) name the
// same logical IDs as template.yaml: no undeclared and no missing resource. The live part (sam list resources on a
// deployed stack, which adds SAM-generated roles, permissions and stages) is owner-run and DEFERRED to M2-live.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTemplate } from './cfn-yaml.js';

const ROOT = join(import.meta.dirname, '..', '..');
const { t } = loadTemplate(join(ROOT, 'template.yaml'));
const doc = readFileSync(join(ROOT, 'docs', 'INFRASTRUCTURE_DEPLOYMENT.md'), 'utf8');
const section = (from: string, to: string) => doc.slice(doc.indexOf(from), doc.indexOf(to, doc.indexOf(from)));

const templateIds = Object.keys(t.Resources).sort();

/** Logical IDs in the first column of the section 4 inventory table (back-ticked, comma separated). */
function inventoryIds(): string[] {
  const table = section('## 4. Resource inventory', 'Not in the template:');
  return table
    .split('\n')
    .filter((l) => l.startsWith('| `'))
    .flatMap((l) => [...l.split('|')[1]!.matchAll(/`([A-Za-z0-9]+)`/g)].map((m) => m[1]!))
    .sort();
}

/** Node ids declared in a mermaid block (`Id[label]`, `Id[(label)]`). */
function diagramNodes(heading: string, next: string): string[] {
  const block = section(heading, next);
  const mermaid = block.slice(block.indexOf('```mermaid'), block.indexOf('```', block.indexOf('```mermaid') + 3));
  return [...new Set([...mermaid.matchAll(/\b([A-Za-z][A-Za-z0-9]*)\[/g)].map((m) => m[1]!))];
}

describe('AWS-12 (local): documented inventory equals the template', () => {
  it('section 4 lists exactly the template logical IDs', () => {
    const ids = inventoryIds();
    expect(new Set(ids).size, 'no logical ID listed twice').toBe(ids.length);
    expect(ids).toEqual(templateIds);
  });

  it('the diagrams name only template resources (plus the browser, the operator and the manual secret)', () => {
    const external = new Set(['U', 'Operator', 'IpHashSecret']);
    for (const [h, n] of [
      ['### 5.1', '### 5.2'],
      ['### 5.2', '### 5.3'],
    ] as const) {
      for (const node of diagramNodes(h, n)) {
        if (external.has(node)) continue;
        expect(templateIds, `${h} node ${node}`).toContain(node);
      }
    }
  });

  it('the request-flow diagram shows every function, bucket, table, the API, the distribution and the OCR layer', () => {
    const nodes = diagramNodes('### 5.1', '### 5.2');
    const core = templateIds.filter((id) => /Function$|Bucket$|Table$/.test(id) && !/^(BlockAdmin|SpaRewrite)/.test(id));
    expect(nodes).toEqual(expect.arrayContaining([...core, 'HttpApi', 'Distribution', 'OcrRuntimeLayer']));
  });

  it('the documented OpsTable TTL attribute matches the template and the code (expiresAt)', () => {
    expect(t.Resources.OpsTable!.Properties.TimeToLiveSpecification).toEqual({ AttributeName: 'expiresAt', Enabled: true });
    expect(section('## 4. Resource inventory', 'Not in the template:')).toMatch(/`OpsTable`.*TTL `expiresAt`/);
  });
});

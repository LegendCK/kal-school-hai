// K-04 (TESTING_STRATEGY 6): the sample responses in API_SPECIFICATION.md validate against the schemas OpenAPI
// documents for them (Ajv, JSON Schema 2020-12, local $ref resolution). Each sample carries a marker
// `<!-- K-04: <operationId> <status> -->` on the line before its code block; a sample without a marker, a marker
// naming an undocumented response, or an invalid sample fails. HTTP samples also have their request body checked.
// The request examples inside OpenAPI are checked against their request schemas too.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { check, doc, operations, requestSchemaRef, responseOf } from './openapi.js';

const ROOT = join(import.meta.dirname, '..', '..');
const md = readFileSync(join(ROOT, 'docs/API_SPECIFICATION.md'), 'utf8').replace(/\r\n/g, '\n');
// Sections 1-8: the prose. Section 9 is the generated copy of the OpenAPI file itself.
const prose = md.slice(0, md.indexOf('\n## 9. OpenAPI'));

interface Sample {
  operationId: string;
  status: string;
  line: number;
  request: unknown;
  response: unknown;
}

function samples(text: string): { samples: Sample[]; unmarked: number[] } {
  const lines = text.split('\n');
  const out: Sample[] = [];
  const unmarked: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const fence = /^```(json|http)\s*$/.exec(lines[i]!);
    if (!fence) continue;
    const end = lines.indexOf('```', i + 1);
    const block = lines.slice(i + 1, end);
    const marker = /^<!-- K-04: (\w+) (\d{3}) -->$/.exec(lines[i - 1] ?? '');
    if (!marker) unmarked.push(i + 1);
    else if (fence[1] === 'json') out.push({ operationId: marker[1]!, status: marker[2]!, line: i + 1, request: undefined, response: JSON.parse(block.join('\n')) });
    else {
      // METHOD /path, request JSON, blank line, "<status> <text>", response JSON.
      const statusAt = block.findIndex((l) => /^\d{3} /.test(l));
      const req = block.slice(1, statusAt).join('\n').trim();
      out.push({
        operationId: marker[1]!,
        status: marker[2]!,
        line: i + 1,
        request: req ? JSON.parse(req) : undefined,
        response: JSON.parse(block.slice(statusAt + 1).join('\n')),
      });
      expect(block[statusAt]!.slice(0, 3), `line ${i + 1}: status line differs from the marker`).toBe(marker[2]);
    }
    i = end;
  }
  return { samples: out, unmarked };
}

const found = samples(prose);

function validateSample(s: Sample): string {
  const op = operations.find((o) => o.operationId === s.operationId);
  if (!op) return `unknown operation ${s.operationId}`;
  if (!op.statuses.includes(s.status)) return `${s.operationId} documents no ${s.status} response`;
  const { schemaRef } = responseOf(s.operationId, s.status);
  if (!schemaRef) return `${s.operationId} ${s.status} documents no body`;
  const errors = [check(schemaRef, s.response)];
  const reqRef = requestSchemaRef(s.operationId);
  if (s.request !== undefined) errors.push(reqRef ? check(reqRef, s.request).replace(/^(.)/, 'request: $1') : 'request body given but none documented');
  return errors.filter(Boolean).join('; ');
}

describe('K-04 API_SPECIFICATION sample responses validate against OpenAPI', () => {
  it('every JSON/HTTP sample in sections 1-8 is marked, and there are samples to check', () => {
    expect(found.unmarked, 'code blocks without a K-04 marker (line numbers)').toEqual([]);
    expect(found.samples.length).toBeGreaterThanOrEqual(6);
  });

  for (const s of found.samples) {
    it(`${s.operationId} ${s.status} (API_SPECIFICATION.md line ${s.line})`, () => {
      expect(validateSample(s), `${s.operationId} ${s.status}, sample at line ${s.line}`).toBe('');
    });
  }

  it('an invalid sample fails, naming the operation, response and field', () => {
    const good = found.samples.find((s) => s.operationId === 'getVerification')!;
    const broken = structuredClone(good) as Sample & { response: Record<string, any> };
    broken.response.result.verdict = 'GENUINE_NOTICE';
    delete broken.response.query;
    const err = validateSample(broken);
    expect(err).toMatch(/\/result\/verdict/);
    expect(err).toMatch(/query/);
    expect(validateSample({ ...good, status: '418' })).toBe('getVerification documents no 418 response');
  });
});

describe('K-04 request examples inside OpenAPI validate against their request schemas', () => {
  const withExamples = operations.filter((o) => doc.paths[o.path][o.method.toLowerCase()].requestBody?.content?.['application/json']?.example !== undefined);
  it('there are request examples to check', () => expect(withExamples.length).toBeGreaterThan(0));
  for (const o of withExamples) {
    it(`${o.operationId} request example`, () => {
      const example = doc.paths[o.path][o.method.toLowerCase()].requestBody.content['application/json'].example;
      expect(check(requestSchemaRef(o.operationId)!, example)).toBe('');
    });
  }
});

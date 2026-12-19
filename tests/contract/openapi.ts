// OpenAPI 3.1 document + Ajv (JSON Schema 2020-12) for contract tests K-03 and K-04. Local only: the document is read
// from disk and every $ref is resolved inside it; formats are checked by small local functions, so nothing is fetched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import { parse } from 'yaml';

const ROOT = join(import.meta.dirname, '..', '..');
export const SPEC_ID = 'https://kal-school-hai.invalid/openapi.json';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const doc = parse(readFileSync(join(ROOT, 'docs/openapi/openapi.yaml'), 'utf8')) as Record<string, any>;

// ajv ships CommonJS; under ESM the class is on `default`.
const Ajv2020 = ((Ajv2020Module as unknown as { default?: unknown }).default ?? Ajv2020Module) as typeof Ajv2020Module;
// strict:false only because OpenAPI adds keywords JSON Schema does not know (`example`, `discriminator`).
export const ajv = new Ajv2020({ strict: false, allErrors: true });
ajv.addFormat('date-time', { type: 'string', validate: (s: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s)) });
ajv.addFormat('date', { type: 'string', validate: (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) });
ajv.addFormat('uri', {
  type: 'string',
  validate: (s: string) => {
    try {
      return /^[a-z][a-z0-9+.-]*:/i.test(s) && Boolean(new URL(s));
    } catch {
      return false;
    }
  },
});
ajv.addFormat('uuid', { type: 'string', validate: (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) });
ajv.addSchema({ ...doc, $id: SPEC_ID });

const pointer = (parts: string[]) => `${SPEC_ID}#/${parts.map((p) => p.replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;
const cache = new Map<string, ValidateFunction>();
function validator(ref: string): ValidateFunction {
  let v = cache.get(ref);
  if (!v) cache.set(ref, (v = ajv.compile({ $ref: ref })));
  return v;
}

export interface Operation {
  operationId: string;
  method: string;
  path: string;
  statuses: string[];
  /** Admin endpoints 16-20: P1, deferred (API_SPECIFICATION 2). */
  admin: boolean;
}

export const operations: Operation[] = Object.entries(doc.paths as Record<string, Record<string, { operationId: string; responses: Record<string, unknown> }>>).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([, op]) => op && typeof op === 'object' && 'responses' in op)
    .map(([method, op]) => ({ operationId: op.operationId, method: method.toUpperCase(), path, statuses: Object.keys(op.responses).sort(), admin: path.startsWith('/v1/admin/') })),
);

function opEntry(operationId: string): [string, string] {
  const o = operations.find((x) => x.operationId === operationId);
  if (!o) throw new Error(`unknown operation ${operationId}`);
  return [o.path, o.method.toLowerCase()];
}

/** The response object (after one level of components/responses $ref) and the path to its JSON schema, if any. */
export function responseOf(operationId: string, status: string): { component: string | null; schemaRef: string | null } {
  const [path, method] = opEntry(operationId);
  const r = doc.paths[path][method].responses[status];
  if (!r) throw new Error(`${operationId}: no documented ${status}`);
  if (r.$ref) {
    const name = String(r.$ref).split('/').pop()!;
    const has = doc.components.responses[name]?.content?.['application/json']?.schema;
    return { component: name, schemaRef: has ? pointer(['components', 'responses', name, 'content', 'application/json', 'schema']) : null };
  }
  const has = r.content?.['application/json']?.schema;
  return { component: null, schemaRef: has ? pointer(['paths', path, method, 'responses', status, 'content', 'application/json', 'schema']) : null };
}

export function requestSchemaRef(operationId: string): string | null {
  const [path, method] = opEntry(operationId);
  return doc.paths[path][method].requestBody?.content?.['application/json']?.schema ? pointer(['paths', path, method, 'requestBody', 'content', 'application/json', 'schema']) : null;
}

const describe = (errs: ErrorObject[] | null | undefined) => (errs ?? []).map((e) => `${e.instancePath || '(root)'} ${e.message ?? ''}${e.params ? ` ${JSON.stringify(e.params)}` : ''}`).join('; ');

/** Validates `value` against the schema at `ref`; returns error text (empty when valid). */
export function check(ref: string, value: unknown): string {
  const v = validator(ref);
  return v(value) ? '' : describe(v.errors);
}

/** Error codes each documented error response stands for. */
export const ERROR_RESPONSE_CODES: Record<string, string[]> = {
  ValidationError: ['VALIDATION_ERROR'],
  NotFound: ['NOT_FOUND'],
  NotReady: ['NOT_READY'],
  RateLimited: ['RATE_LIMITED'],
  CapacityReached: ['DAILY_CAPACITY_REACHED', 'SERVICE_PAUSED'],
  FileTooLarge: ['FILE_TOO_LARGE'],
  UnsupportedFile: ['UNSUPPORTED_FILE'],
  Forbidden: ['FORBIDDEN'],
  AlreadyExists: ['ALREADY_EXISTS'],
  PreconditionFailed: ['REVISION_MISMATCH'],
};

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { OfficialOrder, type ExtractedDocument, type ExtractedField, type ExtractedInstruction, type Query, type UserSchoolCategory } from '@ksh/shared';
import { verify, type VerifyInput } from '@ksh/engine';

export const ROOT = join(import.meta.dirname, '..');

export function loadOrder(file: string): OfficialOrder {
  return OfficialOrder.parse(JSON.parse(readFileSync(join(ROOT, file), 'utf8')));
}

export function rawFixture(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(ROOT, file), 'utf8')) as Record<string, unknown>;
}

export const A_FILE = 'corpus/orders/lko-dm-20261217-timing-01.json';
export const B_FILE = 'corpus/orders/lko-bsa-20230101-timing-01.json';
const cache = new Map<string, OfficialOrder>();
const cached = (f: string) => {
  if (!cache.has(f)) cache.set(f, loadOrder(f));
  return structuredClone(cache.get(f)!);
};
/** A fresh deep copy of a fixture each call (tests may edit it). */
export const A = () => cached(A_FILE);
export const B = () => cached(B_FILE);
export const A_ID = 'lko-dm-20261217-timing-01';
export const B_ID = 'lko-bsa-20230101-timing-01';

export function corpusOrders(): OfficialOrder[] {
  return readdirSync(join(ROOT, 'corpus/orders'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => loadOrder(`corpus/orders/${f}`));
}

/** The SYNTHETIC demo orders (corpus/demo) the local dev server loads beside the corpus; never government records. */
export function demoOrders(): OfficialOrder[] {
  return readdirSync(join(ROOT, 'corpus/demo'))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => loadOrder(`corpus/demo/${f}`));
}

export function found<T>(value: T, quote = 'reconstructed'): ExtractedField<T> {
  return { status: 'FOUND', value, candidates: [], quote, page: 1, lineIds: ['p1-l01'], parsedBy: 'RULES', ocrConfidence: null };
}

export function absentF<T>(): ExtractedField<T> {
  return { status: 'ABSENT', value: null, candidates: [], quote: null, page: null, lineIds: [], parsedBy: 'RULES', ocrConfidence: null };
}

export function ambiguousF<T>(candidates: T[]): ExtractedField<T> {
  return { status: 'AMBIGUOUS', value: null, candidates, quote: 'reconstructed', page: 1, lineIds: ['p1-l01'], parsedBy: 'RULES', ocrConfidence: null };
}

/** A structured upload stating exactly what the order states (helper built from the fixture, no OCR). */
export function uploadFrom(o: OfficialOrder): ExtractedDocument {
  return {
    issuerAuthority: found(o.issuer.authorityId),
    orderNumber: o.orderNumberStatus === 'FULL' ? found(o.orderNumber!) : absentF(),
    issueDate: found(o.issueDate),
    districtMentioned: found('UP-LKO' as const),
    instructions: o.clauses.map(
      (c): ExtractedInstruction => ({
        instructionType: found(c.instructionType),
        classRange: found(c.classRange),
        schoolCategories: found(c.schoolCategories),
        effectiveFrom: c.effectiveFromStatus === 'STATED' ? found(c.effectiveFrom!) : absentF(),
        effectiveTo: c.effectiveToStatus === 'STATED' ? found(c.effectiveTo!) : absentF(),
        schoolStart: c.schoolStart ? found(c.schoolStart) : absentF(),
        schoolEnd: c.schoolEnd ? found(c.schoolEnd) : absentF(),
      }),
    ),
    supersessionReferences: [],
    signals: { multipleOrderBlocksSuspected: false, distinctIssueDatesFound: 1, languageDetected: 'hi' },
  };
}

export function q(classLevel: number, schoolCategory: UserSchoolCategory, targetDate: string): Query {
  return { districtCode: 'UP-LKO', classLevel, schoolCategory, targetDate };
}

export function meta(today: string, orders: OfficialOrder[]) {
  return { indexedAt: `${today}T00:00:00.000Z`, orderCount: orders.length, verdictEligibleCount: orders.length, corpusRevision: 'test' };
}

export interface RunOpts {
  today?: string;
  orders?: OfficialOrder[];
  ocr?: Partial<VerifyInput['ocr']>;
  dropped?: VerifyInput['dropped'];
}

export function run(extraction: unknown, query: Query, opts: RunOpts = {}) {
  const today = opts.today ?? query.targetDate;
  const orders = opts.orders ?? [A(), B()];
  return verify({
    extraction,
    dropped: opts.dropped ?? [],
    ocr: { provider: 'fixture', meanConfidence: null, textChars: 500, alnumRatio: 0.9, pages: 1, ...opts.ocr },
    query,
    index: { orders, meta: meta(today, orders) },
    today,
    now: `${today}T06:00:00.000Z`,
    config: { stage: 'test' },
  });
}

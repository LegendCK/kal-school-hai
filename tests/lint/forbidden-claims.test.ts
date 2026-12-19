// Forbidden-claims lint (TESTING_STRATEGY 9, BACKEND 6.10). Scans product source and every string the engine emits.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { VerificationResult } from '@ksh/shared';
import { A, B, absentF, found, q, run, uploadFrom } from '../helpers.js';

/** Phrases no product string may contain (English). Hindi list follows native review (tests/lint/forbidden.hi.json, M6). */
export const FORBIDDEN = [
  /\bfake\b/i,
  /\bforged\b/i,
  /\bforgery\b/i,
  /\bfraud/i,
  /\bgenuine\b/i,
  /\bauthentic/i,
  /verified by the government/i,
  /official confirmation/i,
  /real-time/i,
  /school is open/i,
  /schools are open/i,
  /open today/i,
  /no closure/i,
  /safe to send/i,
];
/** Extra words checked only in emitted result strings (source code legitimately contains `false`). */
const FORBIDDEN_IN_OUTPUT = [...FORBIDDEN, /\blive\b/i, /\bfalse\b/i];

function files(dir: string): string[] {
  return (existsSync(dir) ? readdirSync(dir) : []).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'node_modules' ? [] : files(p);
    return /\.(ts|tsx|json)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}

function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}

const ROOT = join(import.meta.dirname, '..', '..');

describe('forbidden claims in source', () => {
  const sourceFiles = ['packages/shared/src', 'packages/engine/src', 'services/api/src'].flatMap((d) => files(join(ROOT, d)));
  it('scans a non-trivial number of files', () => expect(sourceFiles.length).toBeGreaterThan(5));
  for (const f of sourceFiles) {
    it(f.slice(ROOT.length + 1), () => {
      const text = readFileSync(f, 'utf8');
      for (const re of FORBIDDEN) expect(text, `${re} in ${f}`).not.toMatch(re);
    });
  }
});

describe('forbidden claims in engine output', () => {
  const scenarios: [string, VerificationResult, boolean][] = [];
  const add = (name: string, r: VerificationResult, closureAllowed = false) => scenarios.push([name, r, closureAllowed]);
  const qa = q(5, 'GOVERNMENT', '2026-12-19');
  const qb = q(3, 'AIDED', '2023-01-05');
  const ed = (o: ReturnType<typeof A>, f: (u: ReturnType<typeof uploadFrom>) => void) => {
    const u = uploadFrom(o);
    f(u);
    return u;
  };
  add('A match', run(uploadFrom(A()), qa));
  add('A conflict', run(ed(A(), (u) => (u.instructions[0]!.schoolStart = found({ op: 'AFTER', time: '10:00' }))), qa));
  add('A review', run(ed(A(), (u) => (u.instructions[0]!.schoolStart = found({ op: 'AT_OR_AFTER', time: '09:30' }))), qa));
  add('A lookalike', run(ed(A(), (u) => (u.issueDate = found('2026-12-18'))), qa));
  add('A not in force', run(uploadFrom(A()), q(5, 'AIDED', '2026-12-16'), { today: '2026-12-19' }));
  add('A no authority', run(ed(A(), (u) => (u.issuerAuthority = absentF())), qa));
  add('A closure upload', run(ed(A(), (u) => (u.instructions[0]!.instructionType = found('CLOSED'))), qa), true);
  add('B match', run(uploadFrom(B()), qb));
  add('B not applicable', run(uploadFrom(B()), q(3, 'GOVERNMENT', '2023-01-05')));
  add('B not in force', run(uploadFrom(B()), q(3, 'AIDED', '2023-01-11')));
  add('B school type needed', run(uploadFrom(B()), q(3, 'NOT_SURE', '2023-01-05')));
  add('empty index', run(uploadFrom(A()), qa, { orders: [] }));
  add('unreadable', run(uploadFrom(A()), qa, { ocr: { textChars: 10 } }));

  for (const [name, r, closureAllowed] of scenarios) {
    it(name, () => {
      for (const s of strings(r)) {
        for (const re of FORBIDDEN_IN_OUTPUT) expect(s, `${re} in "${s}"`).not.toMatch(re);
        // Neither fixture is a closure order: "closed"/"closure" may appear only for results about a CLOSED instruction.
        if (!closureAllowed) expect(s).not.toMatch(/\bclosed\b|\bclosure\b/i);
      }
    });
  }

  it('UNVERIFIED detail states that absence proves nothing', () => {
    const r = run(ed(A(), (u) => {
      u.issueDate = found('2026-11-01');
      u.instructions[0]!.schoolStart = found({ op: 'AFTER', time: '11:00' });
    }), qa);
    expect(r.verdict).toBe('UNVERIFIED');
    expect(r.trace.map((t) => t.detail).join(' ')).toMatch(/does not show anything about the document/);
  });
});

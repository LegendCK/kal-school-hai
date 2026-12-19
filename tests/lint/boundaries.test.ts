// Module boundaries (BACKEND 1), K-09 (process.env only in config), no region literals in code (AUDIT 2.3).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const files = (dir: string): string[] =>
  (existsSync(dir) ? readdirSync(dir) : []).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
const rel = (p: string) => p.slice(ROOT.length + 1).replaceAll('\\', '/');

describe('module boundaries', () => {
  for (const pkg of ['packages/shared/src', 'packages/engine/src']) {
    for (const f of files(join(ROOT, pkg))) {
      it(`${rel(f)} imports no AWS SDK, React or Node built-ins`, () => {
        const imports = [...readFileSync(f, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
        for (const i of imports) {
          expect(i).not.toMatch(/^@aws-sdk\/|^react|^fs$|^node:|^@ksh\/api/);
          if (pkg.includes('shared')) expect(i).not.toMatch(/^@ksh\/engine/);
        }
      });
    }
  }
});

describe('K-09 and region literals', () => {
  const all = ['packages/shared/src', 'packages/engine/src', 'services/api/src', 'scripts'].flatMap((d) => files(join(ROOT, d)));
  it('process.env is read only in services/api/src/config.ts and CLI scripts', () => {
    for (const f of all) {
      if (rel(f) === 'services/api/src/config.ts' || rel(f).startsWith('scripts/')) continue;
      expect(readFileSync(f, 'utf8'), rel(f)).not.toMatch(/process\.env/);
    }
  });
  it('no AWS region literal in code', () => {
    for (const f of all) expect(readFileSync(f, 'utf8'), rel(f)).not.toMatch(/\b(ap|us|eu|sa|ca|me|af|il|mx)-(south|north|east|west|central|southeast|northeast)-\d\b/);
  });
});

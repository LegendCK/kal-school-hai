// M7, SEC-02 (TESTING_STRATEGY 10): the production build needs no inline script or style, so the deployed CSP (no
// 'unsafe-inline', no 'unsafe-eval') can hold; the local preview serves the same policy (only connect-src differs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localCsp } from '../../apps/web/vite.config.js';
import { ROOT } from '../helpers.js';

const directives = (csp: string) => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((x) => x[0]).map(([k, ...v]) => [k!, v.join(' ')]));

function deployedCsp(): string {
  const tpl = readFileSync(join(ROOT, 'template.yaml'), 'utf8');
  const m = /ContentSecurityPolicy: !Sub "([^"]+)"/.exec(tpl);
  expect(m, 'CSP in template.yaml').toBeTruthy();
  return m![1]!;
}

describe('Content-Security-Policy', () => {
  it('the deployed policy allows no inline or eval script or style', () => {
    const csp = deployedCsp();
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    const d = directives(csp);
    expect(d.get('script-src')).toBe("'self'");
    expect(d.get('style-src')).toBe("'self'");
    expect(d.get('object-src')).toBe("'none'");
    expect(d.get('frame-ancestors')).toBe("'none'");
  });
  it('the local preview serves the same policy, with a local upload origin in place of the S3 bucket', () => {
    const dep = directives(deployedCsp());
    const loc = directives(localCsp({}));
    expect([...loc.keys()].sort()).toEqual([...dep.keys()].sort());
    for (const [k, v] of dep) {
      if (k === 'connect-src') {
        expect(v).toMatch(/^'self' https:\/\/ksh-\$\{Stage\}-data-/);
        expect(loc.get(k)).toBe("'self' http://127.0.0.1:8787");
      }
      else expect(loc.get(k), k).toBe(v);
    }
  });
  it('the local upload origin can only be on this machine', () => {
    expect(directives(localCsp({ KSH_UPLOAD_ORIGIN: 'http://127.0.0.1:5173' })).get('connect-src')).toBe("'self' http://127.0.0.1:5173");
    expect(() => localCsp({ KSH_UPLOAD_ORIGIN: 'https://example.com' })).toThrow(/local/);
    expect(() => localCsp({ KSH_UPLOAD_ORIGIN: 'https://127.0.0.1:8787' })).toThrow(/local/);
  });
  it('the web entry turns off Zod\'s eval fast path before any schema module loads', () => {
    const main = readFileSync(join(ROOT, 'apps/web/src/main.tsx'), 'utf8');
    expect(main.split('\n')[0]).toBe("import './zod-config.js';");
    expect(readFileSync(join(ROOT, 'apps/web/src/zod-config.ts'), 'utf8')).toMatch(/z\.config\(\{ jitless: true \}\)/);
  });
  it('the source HTML loads only module scripts by URL and has no inline handlers or styles', () => {
    const html = readFileSync(join(ROOT, 'apps/web/index.html'), 'utf8');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).not.toMatch(/<style|style=/i);
  });
});

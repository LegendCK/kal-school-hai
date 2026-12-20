// Initial-JS budget for the web app (FRONTEND 6 and 12: initial JS <= 150 kB gzip). Run after `npm run build:web`.
// Initial = the entry chunk from index.html plus every chunk it imports statically (modulepreload). Lazy chunks are
// listed for information. Fails when the budget is exceeded or a page-only dependency reaches the initial bundle.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const BUDGET_BYTES = 150_000; // decimal kB, as Vite reports sizes
const dist = join(import.meta.dirname, '..', 'apps', 'web', 'dist');
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const assets = readdirSync(join(dist, 'assets')).filter((f) => /\.m?js$/.test(f));
const read = (f) => readFileSync(join(dist, 'assets', f));
const gz = (b) => gzipSync(b).length;

const initial = new Set([...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.m?js)"/g)].map((m) => m[1]));
// Static imports between chunks (`from "./x.js"` / `import "./x.js"`), followed transitively.
for (const f of [...initial]) {
  const queue = [f];
  while (queue.length) {
    const code = read(queue.pop()).toString('utf8');
    for (const m of code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.m?js)["']/g)) if (!initial.has(m[1])) {
      initial.add(m[1]);
      queue.push(m[1]);
    }
  }
}

let total = 0;
for (const f of assets.sort()) {
  const size = gz(read(f));
  if (initial.has(f)) total += size;
  console.log(`${initial.has(f) ? 'initial' : 'lazy   '} ${(size / 1000).toFixed(2).padStart(8)} kB gz  ${f}`);
}
console.log(`initial JS: ${(total / 1000).toFixed(2)} kB gzip (budget ${BUDGET_BYTES / 1000} kB)`);

const failures = [];
if (total > BUDGET_BYTES) failures.push(`initial JS ${total} B exceeds ${BUDGET_BYTES} B`);
const initialCode = [...initial].map((f) => read(f).toString('utf8')).join('\n');
// Markers of page-only code: react-hook-form internals, pdf.js, the verification-only schemas.
for (const [what, re] of [['react-hook-form', /shouldUnregister/], ['pdf.js', /GlobalWorkerOptions/], ['verification schemas', /statusUrl/]]) {
  if (re.test(initialCode)) failures.push(`${what} found in the initial bundle`);
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}

#!/usr/bin/env node
// Checks the output of `sam build` (.aws-sam/build) before anything could ship: every runtime asset the OCR pipeline
// loads by path is in the layer, the function bundles are self-contained ES modules that do not contain the OCR
// libraries, and function + layer stay under Lambda's 250 MB unzipped limit. Local files only; no AWS access.
// Usage: node scripts/m2/check-lambda-build.mjs [buildDir]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BUILD = process.argv[2] ?? '.aws-sam/build';
const LAYER = join(BUILD, 'OcrRuntimeLayer', 'nodejs', 'node_modules');
const FUNCTIONS = { PublicApiFunction: 'public.mjs', AdminApiFunction: 'admin.mjs', ProcessFunction: 'process.mjs' };
const LIMIT = 250 * 1024 * 1024;

/** Files the OCR and PDF readers open at run time (services/api/src/adapters/ocr/tesseract.ts, document/pdf-text.ts). */
const LAYER_ASSETS = [
  'tesseract.js/package.json',
  'tesseract.js/src/index.js',
  'tesseract.js/src/worker-script/node/index.js',
  'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
  '@tesseract.js-data/eng/package.json',
  '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  '@tesseract.js-data/hin/package.json',
  '@tesseract.js-data/hin/4.0.0_best_int/hin.traineddata.gz',
  'pdfjs-dist/legacy/build/pdf.mjs',
  'pdfjs-dist/legacy/build/pdf.worker.mjs',
  'wasm-feature-detect/package.json',
];

const sizeOf = (p) => (statSync(p).isDirectory() ? readdirSync(p).reduce((s, f) => s + sizeOf(join(p, f)), 0) : statSync(p).size);
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
const failures = [];
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures.push(msg);
};

if (!existsSync(BUILD)) {
  console.error(`No build output at ${BUILD}: run \`sam build\` first.`);
  process.exit(2);
}

for (const asset of LAYER_ASSETS) {
  const p = join(LAYER, asset);
  check(existsSync(p) && statSync(p).size > 0, `layer asset ${asset}${existsSync(p) ? ` (${mb(statSync(p).size)})` : ''}`);
}
for (const name of ['tesseract.js', 'pdfjs-dist', '@tesseract.js-data/eng', '@tesseract.js-data/hin']) {
  const want = JSON.parse(readFileSync('services/api/package.json', 'utf8')).dependencies[name];
  const got = existsSync(join(LAYER, name, 'package.json')) ? JSON.parse(readFileSync(join(LAYER, name, 'package.json'), 'utf8')).version : null;
  check(got === want, `layer ${name} ${got} = services/api ${want}`);
}
const layerSize = sizeOf(join(BUILD, 'OcrRuntimeLayer'));

for (const [fn, file] of Object.entries(FUNCTIONS)) {
  const p = join(BUILD, fn, file);
  if (!existsSync(p)) {
    check(false, `${fn}/${file} exists`);
    continue;
  }
  const code = readFileSync(p, 'utf8');
  const fnSize = sizeOf(join(BUILD, fn));
  check(!/__require\("[^"]+"\)/.test(code), `${fn}: no run-time require() of Node built-ins in the ES module bundle`);
  check(!/tesseract-core-[a-z-]*\.wasm|GlobalWorkerOptions\s*=\s*\{/.test(code), `${fn}: OCR and PDF libraries are not bundled (loaded from the layer)`);
  check(/export\s*\{[^}]*\bhandler\b/.test(code) || /export\{[^}]*as handler/.test(code), `${fn}: exports handler`);
  const total = fnSize + (fn === 'ProcessFunction' ? layerSize : 0);
  check(total < LIMIT, `${fn}: ${mb(fnSize)}${fn === 'ProcessFunction' ? ` + layer ${mb(layerSize)}` : ''} = ${mb(total)} unzipped (limit 250 MB)`);
}

console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nAll build checks passed');
process.exit(failures.length ? 1 : 0);

// M2 slice 2: the Lambda bundles that `sam build` produces, rebuilt here with esbuild and the template's own
// BuildProperties (no SAM, no Docker, no AWS). Checks that the bundles are self-contained ES modules, that the
// OCR/PDF libraries stay external (they come from the OCR layer), and that the layer manifest pins the same versions
// as the API package. The built layer's runtime assets are checked by scripts/m2/check-lambda-build.mjs after sam build.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { loadTemplate } from './cfn-yaml.js';

const ROOT = join(import.meta.dirname, '..', '..');
const { t } = loadTemplate(join(ROOT, 'template.yaml'));
const FUNCTIONS = ['PublicApiFunction', 'AdminApiFunction', 'ProcessFunction'] as const;

interface BuildProps { Format: string; Target: string; Platform: string; OutExtension: string[]; Minify: boolean; Sourcemap: boolean; External: string[]; MainFields: string; EntryPoints: string[] }
const props = (id: string) => t.Resources[id]!.Metadata!.BuildProperties as BuildProps;

describe('esbuild metadata', () => {
  it('every function is an esbuild ESM bundle for Node 26 with the same settings and its own entry', () => {
    for (const id of FUNCTIONS) {
      const r = t.Resources[id]!;
      expect(r.Metadata!.BuildMethod, id).toBe('esbuild');
      const { EntryPoints, ...rest } = props(id);
      expect(rest, id).toEqual({ Format: 'esm', Target: 'node26', Platform: 'node', OutExtension: ['.js=.mjs'], Minify: true, Sourcemap: true, MainFields: 'module,main', External: ['tesseract.js', 'pdfjs-dist', '@tesseract.js-data/eng', '@tesseract.js-data/hin'] });
      const handler = r.Properties.Handler as string;
      expect(EntryPoints, id).toEqual([`${handler.split('.')[0]}.ts`]);
    }
  });

  it('only ProcessFunction carries the OCR layer; the layer builds for Node 26 and both architectures', () => {
    expect(t.Resources.ProcessFunction!.Properties.Layers).toEqual([{ Ref: 'OcrRuntimeLayer' }]);
    expect(t.Resources.PublicApiFunction!.Properties.Layers).toBeUndefined();
    const layer = t.Resources.OcrRuntimeLayer!;
    expect(layer.Metadata).toEqual({ BuildMethod: 'nodejs26.x', BuildArchitecture: 'arm64' });
    expect(layer.Properties.CompatibleArchitectures).toEqual(['arm64', 'x86_64']);
    expect(layer.Properties.ContentUri).toBe('infra/layers/ocr-runtime/');
  });

  it('the function entry package has no dependencies, so SAM installs nothing and never looks up @ksh/* on a registry', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'infra/functions/package.json'), 'utf8'));
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.devDependencies).toBeUndefined();
    expect(readFileSync(join(ROOT, 'samconfig.toml'), 'utf8')).toMatch(/^build_in_source = true$/m);
  });

  it('the layer pins exactly the versions the API package uses, with a lockfile', () => {
    const layer = JSON.parse(readFileSync(join(ROOT, 'infra/layers/ocr-runtime/package.json'), 'utf8'));
    const api = JSON.parse(readFileSync(join(ROOT, 'services/api/package.json'), 'utf8'));
    for (const [name, version] of Object.entries(layer.dependencies as Record<string, string>)) expect(version, name).toBe(api.dependencies[name]);
    expect(Object.keys(layer.dependencies).sort()).toEqual(['@tesseract.js-data/eng', '@tesseract.js-data/hin', 'pdfjs-dist', 'tesseract.js']);
    const lock = JSON.parse(readFileSync(join(ROOT, 'infra/layers/ocr-runtime/package-lock.json'), 'utf8'));
    const root = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'));
    for (const [k, v] of Object.entries(lock.packages as Record<string, { version?: string }>)) if (k) expect(v.version, k).toBe(root.packages[k]?.version);
    expect(readFileSync(join(ROOT, 'infra/layers/ocr-runtime/.npmrc'), 'utf8')).toMatch(/ignore-scripts=true/);
  });
});

describe('bundles', () => {
  for (const id of FUNCTIONS) {
    it(`${id}: a self-contained ES module that leaves the OCR libraries to the layer`, async () => {
      const p = props(id);
      const out = await build({
        entryPoints: p.EntryPoints.map((e) => join(ROOT, 'infra/functions', e)),
        bundle: true,
        write: false,
        platform: 'node',
        format: 'esm',
        target: p.Target,
        mainFields: p.MainFields.split(','),
        external: p.External,
        minify: false,
        logLevel: 'silent',
        metafile: true,
      });
      const code = out.outputFiles[0]!.text;
      // A run-time require() of a Node built-in throws inside an ES module ("Dynamic require ... is not supported").
      expect(code.match(/__require\("[^"]+"\)/g) ?? []).toEqual([]);
      const inputs = Object.keys(out.metafile!.inputs);
      expect(inputs.some((f) => /node_modules[\\/](tesseract\.js|tesseract\.js-core|pdfjs-dist|@tesseract\.js-data)[\\/]/.test(f))).toBe(false);
      expect(inputs.some((f) => f.includes('services/api/src/handlers/'))).toBe(true);
      expect(code).toMatch(/export\s*\{[^}]*\bhandler\b/);
      expect(code.length).toBeLessThan(5_000_000);
    }, 60_000); // a real esbuild bundle of the API; slow under the full parallel suite
  }
});

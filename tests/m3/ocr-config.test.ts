// OCR language order is configurable (owner decision 19 Dec 2026: default eng+hin). No OCR runs here.
import { describe, expect, it } from 'vitest';
import { TesseractProvider, TesseractReader, assembleOcrDocument, createOcrProvider, loadConfig, parseTesseractLangs, type ProviderLoaders } from '@ksh/api';

describe('TESSERACT_LANGS', () => {
  it('defaults to eng+hin', () => {
    expect(loadConfig({}).TESSERACT_LANGS).toBe('eng+hin');
    expect(new TesseractReader().label).toBe('tesseract.js 7.0.0 (eng+hin)');
  });
  it('accepts another order of bundled languages and refuses anything else', () => {
    expect(loadConfig({ TESSERACT_LANGS: 'hin+eng' }).TESSERACT_LANGS).toBe('hin+eng');
    expect(parseTesseractLangs('eng')).toEqual(['eng']);
    for (const bad of ['', 'eng+eng', 'eng+fra', 'hin,eng', 'eng+']) {
      expect(parseTesseractLangs(bad)).toBeNull();
      expect(() => loadConfig({ TESSERACT_LANGS: bad })).toThrow();
    }
  });
  it('the configured order reaches the reader and the recorded provider version', () => {
    const seen: unknown[] = [];
    const loaders: ProviderLoaders = {
      tesseract: (langs) => (seen.push(langs), { id: 'tesseract', read: async () => Promise.reject(new Error('not run')) }),
      textract: () => Promise.reject(new Error('never')) as never,
      bedrockVision: () => Promise.reject(new Error('never')) as never,
    };
    createOcrProvider(loadConfig({ TESSERACT_LANGS: 'hin+eng' }), loaders);
    createOcrProvider(loadConfig({}), loaders);
    expect(seen).toEqual([['hin', 'eng'], ['eng', 'hin']]);
    expect(createOcrProvider(loadConfig({}))).toBeInstanceOf(TesseractProvider);

    const reader = new TesseractReader({ langs: ['hin', 'eng'] });
    const doc = assembleOcrDocument([{ page: 1, source: 'OCR', widthPx: 10, heightPx: 10, lines: [] }], new Date('2026-12-19T00:00:00Z'), reader.label);
    expect(doc.providerVersion).toBe('tesseract.js 7.0.0 (hin+eng)');
  });
});

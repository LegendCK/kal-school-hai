import type { OcrDocument } from '@ksh/shared';
import type { Config } from '../../config.js';
import type { OcrInput, OcrProvider } from '../ports.js';
import { parseTesseractLangs, type TesseractLang } from './langs.js';
import { TesseractProvider, TesseractReader } from './tesseract.js';

/** Returns recorded OCR documents keyed by SHA-256 (samples and tests). Free. */
export class FixtureProvider implements OcrProvider {
  readonly id = 'fixture' as const;
  constructor(private readonly docs: Map<string, OcrDocument> = new Map()) {}
  async read(file: OcrInput): Promise<OcrDocument> {
    const d = this.docs.get(file.sha256);
    if (!d) throw new Error('No recorded OCR for this sample');
    return d;
  }
}

/** Constructors for providers that are not bundled with every function. Paid ones are only called when enabled. */
export interface ProviderLoaders {
  tesseract: (langs?: readonly TesseractLang[]) => OcrProvider;
  textract: () => OcrProvider;
  bedrockVision: () => OcrProvider;
}

export const DEFAULT_LOADERS: ProviderLoaders = {
  tesseract: (langs) => new TesseractProvider(new TesseractReader(langs ? { langs } : {})),
  textract: () => {
    throw new Error('TextractProvider is optional and not built');
  },
  bedrockVision: () => {
    throw new Error('BedrockVisionProvider is optional and not built');
  },
};

/**
 * Provider selection (BACKEND 3, TD-06). A paid provider that is not explicitly enabled is never constructed.
 * Fallback goes to tesseract only, never to another paid provider (CS-03).
 */
export function createOcrProvider(
  cfg: Pick<Config, 'OCR_PROVIDER' | 'OCR_PROVIDER_FALLBACK' | 'ENABLE_TEXTRACT' | 'ENABLE_BEDROCK'> & Partial<Pick<Config, 'TESSERACT_LANGS'>>,
  loaders: ProviderLoaders = DEFAULT_LOADERS,
  fixtures?: FixtureProvider,
): OcrProvider {
  const langs = cfg.TESSERACT_LANGS === undefined ? undefined : parseTesseractLangs(cfg.TESSERACT_LANGS);
  if (langs === null) throw new Error('TESSERACT_LANGS is not a valid language list');
  const tesseract = () => loaders.tesseract(langs);
  switch (cfg.OCR_PROVIDER) {
    case 'fixture':
      return fixtures ?? new FixtureProvider();
    case 'tesseract':
      return tesseract();
    case 'textract':
      if (!cfg.ENABLE_TEXTRACT) throw new Error('textract is disabled (ENABLE_TEXTRACT=false)');
      return withFallback(loaders.textract(), cfg.OCR_PROVIDER_FALLBACK === 'tesseract' ? tesseract : null);
    case 'bedrock-vision':
      if (!cfg.ENABLE_BEDROCK) throw new Error('bedrock-vision is disabled (ENABLE_BEDROCK=false)');
      return withFallback(loaders.bedrockVision(), cfg.OCR_PROVIDER_FALLBACK === 'tesseract' ? tesseract : null);
  }
}

export function withFallback(primary: OcrProvider, fallback: (() => OcrProvider) | null): OcrProvider {
  if (!fallback) return primary;
  return {
    id: primary.id,
    async read(file) {
      try {
        return await primary.read(file);
      } catch {
        return fallback().read(file);
      }
    },
  };
}

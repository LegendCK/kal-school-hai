import { z } from 'zod';
import { OcrProviderId } from '@ksh/shared';
import { parseTesseractLangs } from './adapters/ocr/langs.js';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const num = (d: number) => z.coerce.number().default(d);

/**
 * Environment (BACKEND 8), validated once at cold start. This is the only module that reads `process.env` (K-09).
 * AWS_REGION is provided by the Lambda platform and is never defaulted here (no region literal anywhere).
 */
export const Env = z
  .object({
    STAGE: z.enum(['dev', 'prod']).default('dev'),
    // Fail closed: local processes default to in-memory adapters. The deployed template sets ADAPTERS=aws explicitly.
    ADAPTERS: z.enum(['aws', 'memory']).default('memory'),
    // Deliberate, user-controlled opt-in for live AWS adapters outside Lambda. Only the exact value '1' counts.
    KSH_ALLOW_LIVE_AWS: z.string().optional(),
    AWS_REGION: z.string().optional(),
    AWS_EXECUTION_ENV: z.string().optional(),
    // Set to 'true' by the SAM CLI inside its local Lambda emulation container (sam local invoke / start-api).
    AWS_SAM_LOCAL: z.string().optional(),
    TABLE_ORDERS: z.string().optional(),
    TABLE_VERIFICATIONS: z.string().optional(),
    TABLE_OPS: z.string().optional(),
    BUCKET_DATA: z.string().optional(),
    BUCKET_CORPUS: z.string().optional(),
    PROCESS_FUNCTION_NAME: z.string().optional(),
    // pdf-text is a document source recorded by the reader, not an OCR engine one can select.
    OCR_PROVIDER: OcrProviderId.exclude(['pdf-text']).default('tesseract'),
    OCR_PROVIDER_FALLBACK: z.enum(['none', 'tesseract']).default('none'),
    ENABLE_TEXTRACT: flag,
    ENABLE_BEDROCK: flag,
    BEDROCK_ENABLED: flag,
    BEDROCK_MODEL_ID: z.string().optional(),
    BEDROCK_TIMEOUT_MS: num(20000),
    OCR_MEAN_MIN_TESSERACT: num(65),
    OCR_FIELD_MIN_TESSERACT: num(60),
    OCR_MEAN_MIN: num(85),
    OCR_FIELD_MIN: num(80),
    // Language order, primary first (owner decision 19 Dec 2026: eng+hin; see adapters/ocr/tesseract.ts).
    TESSERACT_LANGS: z
      .string()
      .default('eng+hin')
      .refine((v) => parseTesseractLangs(v) !== null, { message: 'TESSERACT_LANGS must be bundled languages joined by "+", e.g. eng+hin' }),
    MAX_UPLOAD_BYTES: num(8388608),
    DAILY_VERIFICATION_CAP: num(300),
    IP_HASH_SECRET_PARAM: z.string().optional(),
    LOG_LEVEL: z.enum(['DEBUG', 'INFO', 'WARN', 'ERROR']).default('INFO'),
  })
  .superRefine((e, ctx) => {
    if (e.OCR_PROVIDER === 'textract' && !e.ENABLE_TEXTRACT) {
      ctx.addIssue({ code: 'custom', path: ['OCR_PROVIDER'], message: 'OCR_PROVIDER=textract requires ENABLE_TEXTRACT=true (paid provider, off by default)' });
    }
    if (e.OCR_PROVIDER === 'bedrock-vision' && !e.ENABLE_BEDROCK) {
      ctx.addIssue({ code: 'custom', path: ['OCR_PROVIDER'], message: 'OCR_PROVIDER=bedrock-vision requires ENABLE_BEDROCK=true (paid provider, off by default)' });
    }
    if (e.BEDROCK_ENABLED && !e.ENABLE_BEDROCK) {
      ctx.addIssue({ code: 'custom', path: ['BEDROCK_ENABLED'], message: 'BEDROCK_ENABLED=true requires ENABLE_BEDROCK=true' });
    }
    if (e.ADAPTERS === 'memory' && e.AWS_EXECUTION_ENV) {
      ctx.addIssue({ code: 'custom', path: ['ADAPTERS'], message: 'In-memory adapters are refused inside AWS Lambda' });
    }
    if (e.ADAPTERS === 'aws' && !e.AWS_EXECUTION_ENV && e.KSH_ALLOW_LIVE_AWS !== '1') {
      ctx.addIssue({
        code: 'custom',
        path: ['ADAPTERS'],
        message: 'ADAPTERS=aws outside AWS Lambda would reach the live AWS account; refused unless the user deliberately sets KSH_ALLOW_LIVE_AWS=1',
      });
    }
    if (e.ADAPTERS === 'aws' && e.AWS_SAM_LOCAL) {
      // SAM's emulator injects placeholder credentials and does not pass endpoint overrides through, so AWS SDK calls
      // would leave the machine for the public AWS endpoints. Local invokes stop here, before any client exists.
      ctx.addIssue({ code: 'custom', path: ['ADAPTERS'], message: 'ADAPTERS=aws is refused under SAM local emulation (AWS_SAM_LOCAL): no AWS request leaves a local invoke' });
    }
  });
export type Config = z.infer<typeof Env>;

export class ConfigError extends Error {}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = Env.safeParse(env);
  if (!r.success) throw new ConfigError(`Invalid configuration: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

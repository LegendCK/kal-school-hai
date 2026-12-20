import { z } from 'zod';
import { OcrProviderId } from '@ksh/shared';
import { parseTesseractLangs } from './adapters/ocr/langs.js';
import { ModeBRefused, localLambdaEndpoint } from './sam-aws-data.js';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const num = (d: number) => z.coerce.number().default(d);

/** Optional, where the empty string means unset (the template declares the Mode B variables empty). */
const optional = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

/**
 * Environment (BACKEND 8), validated once at cold start. This is the only module that reads `process.env` (K-09).
 * AWS_REGION is provided by the Lambda platform and is never defaulted here (no region literal anywhere).
 */
export const Env = z
  .object({
    STAGE: z.enum(['dev', 'prod']).default('dev'),
    // Fail closed: local processes default to in-memory adapters. The deployed template sets ADAPTERS=aws explicitly.
    // sam-aws-data (Mode B): SAM Local runs the code, with the real S3/DynamoDB/SSM of one expected account and Region
    // and SAM's local Lambda endpoint (sam-aws-data.ts). Never a default; refused in a deployed Lambda.
    ADAPTERS: z.enum(['aws', 'sam-aws-data', 'memory']).default('memory'),
    // Mode B inputs. Declared empty in the template (inert when deployed: Mode B is refused there).
    KSH_ALLOW_AWS_DATA: optional,
    KSH_LOCAL_LAMBDA_ENDPOINT: optional,
    KSH_EXPECTED_ACCOUNT_ID: optional,
    KSH_EXPECTED_REGION: optional,
    KSH_EXPECTED_ROLE_NAME: optional,
    KSH_RATE_PER_HOUR: optional,
    AWS_EC2_METADATA_DISABLED: optional,
    // SSM name of the runtime flags; default /ksh/<STAGE>/flags (the deployed name).
    FLAGS_PARAM: optional,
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
    if (e.ADAPTERS !== 'sam-aws-data') {
      // Mode B settings are refused elsewhere, so they can never change a deployed or in-memory run unnoticed.
      for (const k of ['KSH_ALLOW_AWS_DATA', 'KSH_LOCAL_LAMBDA_ENDPOINT', 'KSH_EXPECTED_ROLE_NAME', 'KSH_RATE_PER_HOUR'] as const) {
        if (e[k] !== undefined) ctx.addIssue({ code: 'custom', path: [k], message: `${k} is a Mode B setting; it is refused when ADAPTERS=${e.ADAPTERS}` });
      }
    }
    if (e.ADAPTERS === 'sam-aws-data') {
      const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
      if (e.AWS_EXECUTION_ENV && !e.AWS_SAM_LOCAL) issue('ADAPTERS', 'ADAPTERS=sam-aws-data is refused in a deployed Lambda: it runs only under SAM Local');
      if (!e.AWS_SAM_LOCAL && e.KSH_ALLOW_AWS_DATA !== '1') {
        issue('ADAPTERS', 'ADAPTERS=sam-aws-data outside SAM Local needs the deliberate opt-in KSH_ALLOW_AWS_DATA=1 (local scripts only)');
      }
      if (e.KSH_ALLOW_LIVE_AWS === '1') issue('KSH_ALLOW_LIVE_AWS', 'KSH_ALLOW_LIVE_AWS=1 cannot be combined with Mode B: modes never mix');
      if (!/^\d{12}$/.test(e.KSH_EXPECTED_ACCOUNT_ID ?? '')) issue('KSH_EXPECTED_ACCOUNT_ID', 'KSH_EXPECTED_ACCOUNT_ID must be the 12-digit account id');
      if (!e.KSH_EXPECTED_REGION) issue('KSH_EXPECTED_REGION', 'KSH_EXPECTED_REGION is required in Mode B');
      else if (e.AWS_REGION !== e.KSH_EXPECTED_REGION) issue('AWS_REGION', 'AWS_REGION must equal KSH_EXPECTED_REGION in Mode B');
      if (!/^[\w+=,.@-]{1,64}$/.test(e.KSH_EXPECTED_ROLE_NAME ?? '')) issue('KSH_EXPECTED_ROLE_NAME', 'KSH_EXPECTED_ROLE_NAME must be the dedicated role name');
      if (e.AWS_EC2_METADATA_DISABLED !== 'true') issue('AWS_EC2_METADATA_DISABLED', 'AWS_EC2_METADATA_DISABLED=true is required in Mode B');
      if (e.KSH_RATE_PER_HOUR !== undefined && !/^\d+$/.test(e.KSH_RATE_PER_HOUR)) issue('KSH_RATE_PER_HOUR', 'KSH_RATE_PER_HOUR must be a whole number');
      try {
        localLambdaEndpoint(e.KSH_LOCAL_LAMBDA_ENDPOINT);
      } catch (err) {
        if (!(err instanceof ModeBRefused)) throw err;
        issue('KSH_LOCAL_LAMBDA_ENDPOINT', err.message);
      }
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

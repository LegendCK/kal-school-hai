// Response shapes needed on every page (the shell's IndexStatusBadge and error handling). Kept apart from the
// verification shapes (schemas.ts) so the initial bundle does not carry the full result schema.
import { z } from 'zod';
import { ERROR_CODES } from '@ksh/shared';

export const ApiErrorBody = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    requestId: z.string(),
    details: z.array(z.object({ path: z.string(), issue: z.string() })).optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

export const IndexStatus = z.object({
  districtCode: z.string(),
  indexedAt: z.string().nullable(),
  orderCount: z.number().int(),
  verdictEligibleCount: z.number().int(),
  isStale: z.boolean(),
  notice: z.string().optional(),
});
export type IndexStatus = z.infer<typeof IndexStatus>;

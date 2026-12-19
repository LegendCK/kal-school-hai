// Verification response shapes (docs/openapi/openapi.yaml components), loaded only with the pages that use them. Built from the shared zod primitives so
// enum and pattern changes flow through; objects are not strict, so additive server fields never break the client.
import { z } from 'zod';
import { Failure, ProcessingStatus, Query, UploadId, VerificationId, VerificationResult } from '@ksh/shared';

export const UploadTicket = z.object({
  uploadId: UploadId,
  url: z.string(),
  fields: z.record(z.string(), z.string()),
  method: z.enum(['POST', 'PUT']).optional(),
  expiresAt: z.string(),
  maxBytes: z.number().int(),
  renders: z
    .array(
      z
        .object({ page: z.number().int().min(1), url: z.string(), fields: z.record(z.string(), z.string()), method: z.enum(['POST', 'PUT']).optional(), maxBytes: z.number().int().optional() })
        .loose(),
    )
    .optional(),
});
export type UploadTicket = z.infer<typeof UploadTicket>;

export const VerificationAccepted = z.object({ verificationId: VerificationId, status: ProcessingStatus, statusUrl: z.string() });
export type VerificationAccepted = z.infer<typeof VerificationAccepted>;

export const VerificationStatus = z.object({
  verificationId: VerificationId,
  status: ProcessingStatus,
  stageIndex: z.number().int().min(0).max(4).optional(),
  failure: Failure.nullable().optional(),
  updatedAt: z.string(),
});
export type VerificationStatus = z.infer<typeof VerificationStatus>;

/** The full resource. `result` is validated with the engine's own shared schema. */
export const Verification = z.object({
  verificationId: VerificationId,
  status: ProcessingStatus,
  failure: Failure.nullable().optional(),
  query: Query,
  result: VerificationResult.nullable().optional(),
  engineVersion: z.string(),
  createdAt: z.string(),
  completedAt: z.string().nullable().optional(),
  expiresAt: z.string(),
});
export type Verification = z.infer<typeof Verification>;

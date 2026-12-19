import { z } from 'zod';
import { DateOnly, Query } from './schemas.js';

/**
 * M4 request and record shapes that are not part of the M1 data model: the upload set (contract C5), the create
 * request, and assisted review (human corrections). All additive to DATABASE_SCHEMA and OpenAPI.
 */

export const UPLOAD_CONTENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const UploadContentType = z.enum(UPLOAD_CONTENT_TYPES);

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
export const UploadId = z.string().regex(/^upl_[A-Za-z0-9_-]{22}$/);
export const VerificationId = z.string().regex(/^ver_[A-Za-z0-9_-]{22}$/);

/** Page renders of a PDF (M3-0 C5): PNG only, one per page that needs OCR. */
export const RenderDecl = z
  .object({
    page: z.number().int().min(1),
    sizeBytes: z.number().int().min(1),
    sha256: Sha256,
  })
  .strict();
export type RenderDecl = z.infer<typeof RenderDecl>;

export const OriginalDecl = z
  .object({
    contentType: UploadContentType,
    sizeBytes: z.number().int().min(1),
    sha256: Sha256,
    /** Pages counted by the browser (PDF only); the worker recounts and uses its own count. */
    pageCount: z.number().int().min(1).optional(),
  })
  .strict();
export type OriginalDecl = z.infer<typeof OriginalDecl>;

/**
 * POST /v1/uploads. The set form `{original, renders}` (C5) is the M4 contract; the M1 single-object form
 * `{contentType, sizeBytes, sha256}` is still accepted and means an original with no renders.
 */
export const UploadRequest = z.union([
  z.object({ original: OriginalDecl, renders: z.array(RenderDecl).max(10).default([]) }).strict(),
  OriginalDecl.omit({ pageCount: true }).transform((o) => ({ original: { ...o }, renders: [] as RenderDecl[] })),
]);
export type UploadRequest = z.infer<typeof UploadRequest>;

/** The UPL# record (DATABASE_SCHEMA 5.4): what was declared, so the bytes can be checked later. */
export const UploadRecord = z.object({
  uploadId: UploadId,
  original: OriginalDecl,
  renders: z.array(RenderDecl),
  createdAt: z.string(),
  /** Epoch seconds; the ticket and the upload expire together (10 minutes for the ticket, 1 day for the objects). */
  ticketExpiresAt: z.number().int(),
  expiresAt: z.number().int(),
  /** The verification this upload started; an upload is used once (API 3.3). */
  usedBy: VerificationId.nullable().default(null),
});
export type UploadRecord = z.infer<typeof UploadRecord>;

export const CreateVerificationRequest = z
  .object({
    uploadId: UploadId,
    clientRequestId: z.uuid(),
    uiLanguage: z.enum(['en', 'hi']).default('en'),
    query: Query,
  })
  .strict();
export type CreateVerificationRequest = z.infer<typeof CreateVerificationRequest>;

// ---------- assisted review (human corrections) ----------

const correctionMeta = {
  /** Who typed it, as they describe themselves (the public API is anonymous). */
  enteredBy: z.string().trim().min(1).max(80).nullable().default(null),
  note: z.string().trim().max(280).nullable().default(null),
};
/** One typed value for a critical field; unknown keys are refused. */
export const CorrectionRequest = z.discriminatedUnion('field', [
  z.object({ field: z.literal('issueDate'), value: DateOnly, ...correctionMeta }).strict(),
  z.object({ field: z.literal('orderNumber'), value: z.string().trim().min(1).max(60), ...correctionMeta }).strict(),
]);
export type CorrectionRequest = z.infer<typeof CorrectionRequest>;

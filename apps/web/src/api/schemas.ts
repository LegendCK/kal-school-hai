// Verification response shapes (docs/openapi/openapi.yaml components), loaded only with the pages that use them. Built from the shared zod primitives so
// enum and pattern changes flow through; objects are not strict, so additive server fields never break the client.
import { z } from 'zod';
import { IndexStatus } from './schemas-core.js';
import { Correction, Failure, ProcessingStatus, Query, UploadId, VerificationId, VerificationResult } from '@ksh/shared';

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
  /** Document summary (API 3.5). Loose: only display fields are read, and a missing summary hides nothing else. */
  document: z.object({ sha256: z.string().optional(), mimeType: z.string().optional(), pages: z.number().optional() }).loose().nullable().optional(),
  /** What was read. Validated on its own when shown (ReadSummary), so a malformed extraction never hides the result. */
  extraction: z.unknown().optional(),
  result: VerificationResult.nullable().optional(),
  engineVersion: z.string(),
  createdAt: z.string(),
  completedAt: z.string().nullable().optional(),
  expiresAt: z.string(),
});
export type Verification = z.infer<typeof Verification>;

/**
 * Assisted review (BACKEND 6.11; `GET /review`, `POST /corrections`). Per field, the value read from the document,
 * the value the person typed and the saved order's value, kept apart; the assisted result sits beside the OCR-only one.
 */
const OcrSide = z.object({ status: z.enum(['FOUND', 'AMBIGUOUS', 'ABSENT']), value: z.string().nullable(), candidates: z.array(z.string()), quote: z.string().nullable(), page: z.number().nullable() }).loose();
export const ReviewView = z.object({
  verificationId: VerificationId,
  fields: z.array(
    z
      .object({
        field: z.enum(['issueDate', 'orderNumber']),
        ocr: OcrSide.nullable(),
        userEntered: z.object({ value: z.string(), outcome: z.enum(['USED', 'SAME_AS_DOCUMENT', 'CONFLICTS_WITH_DOCUMENT']) }).loose().nullable(),
        official: z.object({ orderId: z.string(), value: z.string(), partial: z.boolean() }).loose().nullable(),
      })
      .loose(),
  ),
  corrections: z.array(Correction),
  assistedResult: VerificationResult.nullable(),
});
export type ReviewView = z.infer<typeof ReviewView>;

// ---- official orders (API 4.1, OrderPublic). Loose objects with only the fields the pages display; a field a page
// needs and does not get is shown as "not stated", never guessed. ----

const TimeConstraintView = z.object({ op: z.string(), time: z.string() });
export const ClauseView = z
  .object({
    clauseId: z.string(),
    instructionType: z.string(),
    classRange: z.object({ lo: z.number().int(), hi: z.number().int() }),
    schoolCategories: z.array(z.string()),
    schoolScopeWording: z.string().nullable().optional(),
    effectiveFrom: z.string().nullable(),
    effectiveFromStatus: z.string(),
    effectiveTo: z.string().nullable(),
    effectiveToStatus: z.string(),
    schoolStart: TimeConstraintView.nullable(),
    schoolEnd: TimeConstraintView.nullable(),
    exceptions: z.array(z.object({ text: z.string().optional() }).loose()).optional(),
  })
  .loose();
export type ClauseView = z.infer<typeof ClauseView>;

export const OrderPublic = z
  .object({
    orderId: z.string(),
    titleEn: z.string(),
    synthetic: z.boolean().optional(),
    issuer: z.object({ authorityId: z.string() }).loose(),
    orderNumber: z.string().nullable(),
    orderNumberStatus: z.string(),
    orderNumberPartial: z.string().nullable().optional(),
    issueDate: z.string(),
    clauses: z.array(ClauseView),
    relations: z.array(
      z
        .object({
          type: z.string(),
          targetOrderId: z.string(),
          basis: z.string(),
          evidenceQuote: z.object({ text: z.string() }).loose().nullable().optional(),
          scope: z.object({ classRange: z.object({ lo: z.number().int(), hi: z.number().int() }).optional(), from: z.string().optional(), to: z.string().optional() }).loose().nullable().optional(),
        })
        .loose(),
    ),
    sources: z.array(
      z
        .object({
          sourceId: z.string(),
          kind: z.string(),
          pageUrl: z.string(),
          retrievedAt: z.string().nullable(),
          lastObservedOnOfficialSiteAt: z.string().nullable().optional(),
          // Provenance (order detail page, M6). Optional: a missing value is shown as "not recorded", never guessed.
          fileUrl: z.string().nullable().optional(),
          listingTitle: z.string().nullable().optional(),
          listingSection: z.string().nullable().optional(),
          hasSavedCopy: z.boolean().optional(),
          verification: z.object({ method: z.string() }).loose().nullable().optional(),
        })
        .loose(),
    ),
    issuingOfficeText: z.string().nullable().optional(),
    provenance: z.array(z.object({ field: z.string(), basis: z.string(), note: z.string().nullable().optional() }).loose()).optional(),
    verdictEligible: z.boolean().optional(),
  })
  .loose();
export type OrderPublic = z.infer<typeof OrderPublic>;

/** API 4.4 `GET /orders/{id}/superseding`: saved orders that record a relation to this one. */
export const Superseding = z.object({
  orderId: z.string(),
  successors: z.array(z.object({ orderId: z.string(), relationType: z.string(), basis: z.string(), issueDate: z.string() }).loose()),
});
export type Superseding = z.infer<typeof Superseding>;

export const OrdersList = z.object({
  districtCode: z.string(),
  indexStatus: IndexStatus.optional(),
  orders: z.array(OrderPublic),
  knownLeads: z.array(OrderPublic),
});
export type OrdersList = z.infer<typeof OrdersList>;

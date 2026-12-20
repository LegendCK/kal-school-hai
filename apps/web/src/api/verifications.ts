// Verification endpoints (API_SPECIFICATION 3.2-3.6, assisted review) on top of the core client. Imported only by the check and
// result pages, so the verification schemas stay out of the initial bundle.
import { z } from 'zod';
import type { CorrectionRequest, CreateVerificationRequest, UploadRequest } from '@ksh/shared';
import type { ApiClient } from './client.js';
import { ReviewView, UploadTicket, Verification, VerificationAccepted, VerificationStatus } from './schemas.js';

export function verificationApi(client: ApiClient) {
  const { apiFetch } = client;
  const enc = encodeURIComponent;
  return {
    requestUpload: (body: z.input<typeof UploadRequest>) => apiFetch('/uploads', UploadTicket, { method: 'POST', body: JSON.stringify(body) }),
    createVerification: (body: z.input<typeof CreateVerificationRequest>) => apiFetch('/verifications', VerificationAccepted, { method: 'POST', body: JSON.stringify(body) }),
    verificationStatus: (id: string, init?: RequestInit) => apiFetch(`/verifications/${enc(id)}/status`, VerificationStatus, init),
    verification: (id: string, init?: RequestInit) => apiFetch(`/verifications/${enc(id)}`, Verification, init),
    deleteVerification: (id: string) => apiFetch(`/verifications/${enc(id)}`, z.undefined(), { method: 'DELETE' }),
    /** Assisted review (BACKEND 6.11): the typed values beside what was read, and the assisted result. */
    review: (id: string, init?: RequestInit) => apiFetch(`/verifications/${enc(id)}/review`, ReviewView, init),
    /** Types one value the document shows but OCR could not read. No name or note is sent. */
    addCorrection: (id: string, body: Pick<z.input<typeof CorrectionRequest>, 'field' | 'value'>) =>
      apiFetch(`/verifications/${enc(id)}/corrections`, ReviewView, { method: 'POST', body: JSON.stringify({ field: body.field, value: body.value }) }),
  };
}

export type VerificationApi = ReturnType<typeof verificationApi>;

// Verification endpoints (API_SPECIFICATION 3.2-3.6) on top of the core client. Imported only by the check and
// result pages, so the verification schemas stay out of the initial bundle.
import { z } from 'zod';
import type { CreateVerificationRequest, UploadRequest } from '@ksh/shared';
import type { ApiClient } from './client.js';
import { UploadTicket, Verification, VerificationAccepted, VerificationStatus } from './schemas.js';

export function verificationApi(client: ApiClient) {
  const { apiFetch } = client;
  const enc = encodeURIComponent;
  return {
    requestUpload: (body: z.input<typeof UploadRequest>) => apiFetch('/uploads', UploadTicket, { method: 'POST', body: JSON.stringify(body) }),
    createVerification: (body: z.input<typeof CreateVerificationRequest>) => apiFetch('/verifications', VerificationAccepted, { method: 'POST', body: JSON.stringify(body) }),
    verificationStatus: (id: string, init?: RequestInit) => apiFetch(`/verifications/${enc(id)}/status`, VerificationStatus, init),
    verification: (id: string, init?: RequestInit) => apiFetch(`/verifications/${enc(id)}`, Verification, init),
    deleteVerification: (id: string) => apiFetch(`/verifications/${enc(id)}`, z.undefined(), { method: 'DELETE' }),
  };
}

export type VerificationApi = ReturnType<typeof verificationApi>;

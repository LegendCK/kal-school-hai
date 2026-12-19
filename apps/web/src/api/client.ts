// API client (FRONTEND_SPECIFICATION 5, "apiFetch"): same-origin `/v1` base, every response validated with zod, and
// every failure turned into one typed ApiError whose `messageKey` points at localized copy (locales/en/common.json).
import { z } from 'zod';
import type { CreateVerificationRequest } from '@ksh/shared';
import { ApiErrorBody, IndexStatus, UploadTicket, Verification, VerificationAccepted, VerificationStatus } from './schemas.js';

export type ApiErrorKind = 'http' | 'network' | 'bad-response';

export class ApiError extends Error {
  override readonly name = 'ApiError';
  constructor(
    readonly kind: ApiErrorKind,
    /** Localized message key: `error.<CODE>`, `error.NETWORK` or `error.BAD_RESPONSE`. */
    readonly messageKey: string,
    readonly status: number | null = null,
    readonly code: string | null = null,
    /** Seconds from the `Retry-After` header on 429/503, when present. */
    readonly retryAfterSeconds: number | null = null,
    readonly requestId: string | null = null,
  ) {
    super(messageKey);
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  /** Must be same-origin and `/v1`-relative outside development (FRONTEND 13). */
  apiBase?: string;
  fetch?: FetchLike;
}

function retryAfter(res: Response): number | null {
  const v = res.headers.get('retry-after');
  if (v === null || !/^\d+$/.test(v.trim())) return null;
  return Number(v.trim());
}

export function createApiClient(opts: ApiClientOptions = {}) {
  const base = (opts.apiBase ?? '/v1').replace(/\/+$/, '');
  const doFetch: FetchLike = opts.fetch ?? ((i, init) => globalThis.fetch(i, init));

  async function apiFetch<S extends z.ZodType>(path: string, schema: S, init: RequestInit = {}): Promise<z.infer<S>> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, { ...init, headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers } });
    } catch {
      throw new ApiError('network', 'error.NETWORK');
    }
    let body: unknown = null;
    const text = await res.text().catch(() => '');
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        throw new ApiError('bad-response', 'error.BAD_RESPONSE', res.status);
      }
    }
    if (!res.ok) {
      const err = ApiErrorBody.safeParse(body);
      if (!err.success) throw new ApiError('bad-response', 'error.BAD_RESPONSE', res.status);
      const { code, requestId } = err.data.error;
      throw new ApiError('http', `error.${code}`, res.status, code, retryAfter(res), requestId);
    }
    if (res.status === 204) return undefined as z.infer<S>;
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ApiError('bad-response', 'error.BAD_RESPONSE', res.status);
    return parsed.data;
  }

  const enc = encodeURIComponent;
  return {
    apiFetch,
    indexStatus: (districtCode = 'UP-LKO') => apiFetch(`/districts/${enc(districtCode)}/index-status`, IndexStatus),
    requestUpload: (body: unknown) => apiFetch('/uploads', UploadTicket, { method: 'POST', body: JSON.stringify(body) }),
    createVerification: (body: CreateVerificationRequest) => apiFetch('/verifications', VerificationAccepted, { method: 'POST', body: JSON.stringify(body) }),
    verificationStatus: (id: string) => apiFetch(`/verifications/${enc(id)}/status`, VerificationStatus),
    verification: (id: string) => apiFetch(`/verifications/${enc(id)}`, Verification),
    deleteVerification: (id: string) => apiFetch(`/verifications/${enc(id)}`, z.undefined(), { method: 'DELETE' }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

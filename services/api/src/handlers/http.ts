import type { ERROR_CODES } from '@ksh/shared';

type ErrorCode = (typeof ERROR_CODES)[number];

/** A transport-neutral HTTP response, adapted to API Gateway in M3 and to node:http by scripts/dev-server.ts. */
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/** API 1: every response carries X-Request-Id; errors repeat it in error.requestId and never leak internals. */
export function json(status: number, body: unknown, requestId: string): HttpResponse {
  return { status, headers: { 'content-type': 'application/json; charset=utf-8', 'x-request-id': requestId }, body };
}

export function errorResponse(status: number, code: ErrorCode, message: string, requestId: string): HttpResponse {
  return json(status, { error: { code, message, requestId } }, requestId);
}

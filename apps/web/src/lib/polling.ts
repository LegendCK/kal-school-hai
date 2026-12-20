// Status polling rules (FRONTEND 4.3; API_SPECIFICATION 3.4). Every 1.5 s for the first 20 s, then every 3 s; stop
// on COMPLETE or FAILED (terminal), on 404 (expired or deleted), or after repeated errors, when the page offers a
// manual retry of the *status request* (never a new check). A Retry-After from the server is always respected.
import { ApiError } from '../api/client.js';

export interface PollTiming {
  fastMs: number;
  slowMs: number;
  fastForMs: number;
  stillWorkingAfterMs: number;
  /** Consecutive failed status requests before polling pauses for a manual retry. */
  maxConsecutiveErrors: number;
  /** Upper bound of the wait between failed requests. */
  maxErrorDelayMs: number;
}

export const POLL_TIMING: PollTiming = {
  fastMs: 1500,
  slowMs: 3000,
  fastForMs: 20_000,
  stillWorkingAfterMs: 60_000,
  maxConsecutiveErrors: 5,
  maxErrorDelayMs: 15_000,
};

export const statusKey = (id: string) => ['verification-status', id] as const;
export const resultKey = (id: string) => ['verification', id] as const;

export const isTerminal = (s: string | undefined) => s === 'COMPLETE' || s === 'FAILED';
/** 404: the verification expired (7 days) or was deleted. Asking again cannot help. */
export const isGone = (e: unknown) => e instanceof ApiError && e.code === 'NOT_FOUND';
/** Errors that asking again cannot fix (malformed id, not allowed). Network, 5xx, 429 and 503 are temporary. */
export const isPermanent = (e: unknown) => e instanceof ApiError && (e.code === 'NOT_FOUND' || e.code === 'VALIDATION_ERROR' || e.code === 'FORBIDDEN');

export interface PollState {
  elapsedMs: number;
  status: string | undefined;
  error: unknown;
  /** Consecutive failed requests (reset by a success). */
  failureCount: number;
}

/** Milliseconds until the next status request, or false to stop polling. */
export function nextPollDelay(s: PollState, t: PollTiming = POLL_TIMING): number | false {
  if (isTerminal(s.status)) return false;
  if (s.error) {
    if (isPermanent(s.error)) return false;
    if (s.failureCount >= t.maxConsecutiveErrors) return false;
    const backoff = Math.min(t.slowMs * s.failureCount, t.maxErrorDelayMs);
    const retryAfter = s.error instanceof ApiError && s.error.retryAfterSeconds ? s.error.retryAfterSeconds * 1000 : 0;
    return Math.max(backoff, retryAfter);
  }
  return s.elapsedMs < t.fastForMs ? t.fastMs : t.slowMs;
}

interface StatusLike {
  status: string;
  stageIndex?: number | undefined;
  updatedAt: string;
}

/**
 * The status to keep when a response arrives. A response never replaces a terminal status, an older `updatedAt` or a
 * later stage, so a slow or reordered response cannot move the page backwards.
 */
export function keepNewer<T extends StatusLike>(prev: T | undefined, next: T): T {
  if (!prev) return next;
  if (isTerminal(prev.status)) return prev;
  if (Date.parse(next.updatedAt) < Date.parse(prev.updatedAt)) return prev;
  if (next.status !== 'FAILED' && (next.stageIndex ?? 0) < (prev.stageIndex ?? 0)) return prev;
  return next;
}

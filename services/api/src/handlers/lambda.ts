/**
 * API Gateway HTTP API (payload format 2.0) and async-invoke adapters for the Lambda entry points (BACKEND 1, 2, 11).
 * Translation only: routing, validation and business rules stay in createApp and processVerification.
 * The event and context types are the small subset used here (no @types/aws-lambda dependency).
 */
import { z } from 'zod';
import type { AppRequest } from '../app.js';
import type { LogEntry, Logger } from '../adapters/ports.js';
import { errorResponse, type HttpResponse } from './http.js';
import { ConfigError } from '../config.js';
import { LiveAwsRefused } from '../adapters/aws/clients.js';

export interface HttpApiEvent {
  rawPath: string;
  rawQueryString?: string;
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string; sourceIp: string } };
}

export interface LambdaContext {
  awsRequestId: string;
}

export interface HttpApiResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded: false;
}

/** The parts of the HTTP runtime a handler needs (an AwsRuntime in Lambda, a stand-in in tests). */
export interface HttpRuntime {
  app: { handle(req: AppRequest): Promise<HttpResponse> };
  queue: { flush(): Promise<void> };
  /** Values for the `x-ksh-*` headers (BACKEND 11). */
  region: string | null;
  runtime: string;
}

/** One JSON line per entry on stdout, which Lambda sends to the function's log group. Metadata only (see Logger). */
export const jsonLineLog: Logger = (entry: LogEntry) => process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);

export function toAppRequest(event: HttpApiEvent, requestId: string): AppRequest {
  const body = event.body === undefined || event.body === '' ? null : new Uint8Array(Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8'));
  return {
    method: event.requestContext.http.method.toUpperCase(),
    path: event.rawPath,
    query: new URLSearchParams(event.rawQueryString ?? ''),
    body,
    ip: event.requestContext.http.sourceIp,
    requestId,
  };
}

export function toHttpApiResult(r: HttpResponse, extra: Record<string, string>): HttpApiResult {
  return { statusCode: r.status, headers: { ...r.headers, ...extra }, body: r.body === null || r.body === undefined ? '' : JSON.stringify(r.body), isBase64Encoded: false };
}

/**
 * A handler for one HTTP API function. `serves` limits the paths it answers (the public function never serves
 * `/v1/admin/*`, the admin function serves nothing else); other paths get 404 without reaching the app. Any invoke the
 * request started is flushed before the response is returned.
 */
/**
 * A failure before the app answers (cold start or an unexpected throw) as one log line. The response stays generic.
 * Only configuration and live-AWS-guard refusals carry their message: those are written by this code and name
 * settings, never data or secrets. Any other error is logged by name only.
 */
export function failureLogEntry(e: unknown, lambdaRequestId: string): LogEntry {
  const name = (e as { name?: unknown })?.name;
  const errorName = e instanceof ConfigError ? 'ConfigError' : e instanceof LiveAwsRefused ? 'LiveAwsRefused' : typeof name === 'string' ? name : 'Error';
  const entry: LogEntry = { msg: 'request failed before the app answered', lambdaRequestId, error: errorName };
  if (e instanceof ConfigError || e instanceof LiveAwsRefused) entry.detail = e.message;
  return entry;
}

export function createHttpHandler(getRuntime: () => Promise<HttpRuntime>, serves: (path: string) => boolean, log: Logger = () => {}) {
  return async (event: HttpApiEvent, context: LambdaContext): Promise<HttpApiResult> => {
    const requestId = context.awsRequestId;
    let rt: HttpRuntime | undefined;
    let r: HttpResponse;
    try {
      rt = await getRuntime();
      r = serves(event.rawPath) ? await rt.app.handle(toAppRequest(event, requestId)) : errorResponse(404, 'NOT_FOUND', 'Not found', requestId);
    } catch (e) {
      log(failureLogEntry(e, requestId));
      r = errorResponse(500, 'INTERNAL', 'Something went wrong', requestId);
    } finally {
      await rt?.queue.flush();
    }
    const headers: Record<string, string> = { 'x-ksh-request-id': requestId };
    if (rt) {
      if (rt.region) headers['x-ksh-region'] = rt.region;
      headers['x-ksh-runtime'] = rt.runtime;
    }
    return toHttpApiResult(r, headers);
  };
}

/** The process function's event: `{verificationId}` from LambdaQueue. */
export const ProcessEvent = z.object({ verificationId: z.string().regex(/^ver_[A-Za-z0-9_-]{22}$/) }).strict();

export interface ProcessRuntime {
  process(verificationId: string, workerRequestId: string): Promise<void>;
  queue: { flush(): Promise<void> };
}

/** The worker entry: its own `context.awsRequestId` becomes processing.lambdaRequestId (BACKEND 11 rule 1). */
export function createProcessHandler(getRuntime: () => Promise<ProcessRuntime>, log: Logger = () => {}) {
  return async (event: unknown, context: LambdaContext): Promise<{ status: 'done' | 'ignored' }> => {
    const parsed = ProcessEvent.safeParse(event);
    if (!parsed.success) {
      log({ msg: 'process event ignored', lambdaRequestId: context.awsRequestId });
      return { status: 'ignored' };
    }
    const rt = await getRuntime();
    try {
      await rt.process(parsed.data.verificationId, context.awsRequestId);
    } finally {
      await rt.queue.flush();
    }
    return { status: 'done' };
  };
}

/** Builds a value once per container; a failed build is retried on the next invocation instead of being cached. */
export function once<T>(build: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () =>
    (p ??= build().catch((e: unknown) => {
      p = undefined;
      throw e;
    }));
}

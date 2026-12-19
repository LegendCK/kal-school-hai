import { ENGINE_VERSION } from '@ksh/engine';
import type { Config } from '../config.js';
import { json, type HttpResponse } from './http.js';

/**
 * API 3.1 GET /v1/health: liveness only, no dependency calls. `deployment` comes from validated configuration;
 * the region is whatever the platform supplies (null locally), never a literal.
 */
export function health(config: Config, runtime: string, requestId: string): HttpResponse {
  return json(
    200,
    {
      status: 'ok',
      engineVersion: ENGINE_VERSION,
      deployment: { region: config.AWS_REGION ?? null, runtime, adapters: config.ADAPTERS, stage: config.STAGE, requestId },
    },
    requestId,
  );
}

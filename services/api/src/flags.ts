/**
 * Runtime flags (INFRASTRUCTURE_DEPLOYMENT 11.3). Deployed, they come from the SSM parameter `/ksh/<stage>/flags`
 * (60 s cache; adapter built with deployment). Locally and in tests they come from an injectable in-process source.
 *
 * Only `pause` is acted on in M4: `pause=true` refuses new uploads, verifications and corrections with 503
 * (`SERVICE_PAUSED`) while every read keeps working and jobs already queued finish.
 */
import { z } from 'zod';

export const RuntimeFlags = z.object({ pause: z.boolean().default(false) });
export type RuntimeFlags = z.infer<typeof RuntimeFlags>;

export interface FlagsSource {
  get(): Promise<RuntimeFlags>;
}

/** Flags held in memory; `set` changes them at once (dev server and tests). Default: not paused. */
export class StaticFlags implements FlagsSource {
  private flags: RuntimeFlags;
  constructor(initial: Partial<RuntimeFlags> = {}) {
    this.flags = RuntimeFlags.parse(initial);
  }
  set(patch: Partial<RuntimeFlags>): void {
    this.flags = RuntimeFlags.parse({ ...this.flags, ...patch });
  }
  async get(): Promise<RuntimeFlags> {
    return { ...this.flags };
  }
}

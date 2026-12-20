import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';
import { RuntimeFlags, type FlagsSource } from '../../flags.js';
import type { Clock } from '../ports.js';

/**
 * Runtime flags from the SSM parameter `/ksh/<stage>/flags` (INFRASTRUCTURE_DEPLOYMENT 11.3), cached for 60 s.
 * Unknown keys are ignored (only `pause` is acted on). If a refresh fails, the last value read is kept; with no value
 * read yet, `get` throws, so write routes fail instead of running with flags nobody set.
 */
export class SsmFlags implements FlagsSource {
  private cached: { flags: RuntimeFlags; at: number } | null = null;

  constructor(
    private readonly ssm: SSMClient,
    private readonly name: string,
    private readonly clock: Clock = { now: () => new Date() },
    private readonly ttlMs = 60_000,
  ) {}

  async get(): Promise<RuntimeFlags> {
    const now = this.clock.now().getTime();
    if (this.cached && now - this.cached.at < this.ttlMs) return { ...this.cached.flags };
    try {
      const r = await this.ssm.send(new GetParameterCommand({ Name: this.name }));
      const flags = RuntimeFlags.parse(JSON.parse(r.Parameter?.Value ?? ''));
      this.cached = { flags, at: now };
      return { ...flags };
    } catch (e) {
      if (this.cached) return { ...this.cached.flags };
      throw e;
    }
  }
}

/** Reads a SecureString (the IP-hash key) once, decrypted. Fails if it is missing or empty. */
export async function readSecureParameter(ssm: SSMClient, name: string): Promise<string> {
  const r = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  const v = r.Parameter?.Value;
  if (!v) throw new Error(`SSM parameter ${name} is empty`);
  return v;
}

import { InvokeCommand, type LambdaClient } from '@aws-sdk/client-lambda';
import type { JobQueue, Logger } from '../ports.js';

/**
 * Hands a verification to the process function with an asynchronous invoke (`InvocationType: 'Event'`; BACKEND 2).
 * The JobQueue port is fire-and-forget, but a Lambda may be frozen once its handler returns, so every handler calls
 * `flush()` before returning. A failed invoke is logged and leaves the item QUEUED, where reads detect it as stuck
 * (BACKEND 9); nothing is retried here and the invoke response's request metadata is never stored (BACKEND 11 rule 3).
 */
export class LambdaQueue implements JobQueue {
  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly lambda: LambdaClient, private readonly functionName: string, private readonly log: Logger = () => {}) {}

  enqueue(verificationId: string): void {
    const p: Promise<void> = this.lambda
      .send(new InvokeCommand({ FunctionName: this.functionName, InvocationType: 'Event', Payload: new TextEncoder().encode(JSON.stringify({ verificationId })) }))
      .then(
        () => undefined,
        (e: unknown) => {
          try {
            this.log({ msg: 'enqueue failed', verificationId, errorName: (e as { name?: string })?.name ?? 'Error' });
          } catch {
            // A failing log sink never changes the request.
          }
        },
      )
      .finally(() => this.pending.delete(p));
    this.pending.add(p);
  }

  /** Waits for every invoke started so far (never rejects). */
  async flush(): Promise<void> {
    while (this.pending.size) await Promise.all([...this.pending]);
  }
}

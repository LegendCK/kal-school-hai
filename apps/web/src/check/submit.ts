// The J-2 submit sequence (API_SPECIFICATION 3.2-3.3): upload ticket -> objects to the ticket targets -> create
// the verification. Stages are reported for the progress display. The client request id is kept with the upload, so
// a retry after a failed create asks for the same verification (the API answers a repeat with the first one).
import type { Query } from '@ksh/shared';
import type { VerificationApi } from '../api/verifications.js';
import type { PreparedDocument } from './prepare.js';
import type { UploadTarget, UploadTransport } from './upload.js';

export type SubmitStage = 'requesting' | 'uploading' | 'creating';

export interface PendingUpload {
  doc: PreparedDocument;
  uploadId: string;
  clientRequestId: string;
  queryKey: string;
}

export interface SubmitDeps {
  api: VerificationApi;
  transport: UploadTransport;
  newId?: () => string;
  onStage: (stage: SubmitStage, percent: number | null) => void;
}

/** Ticket targets out of step with what was declared (a missing render target) count as a bad response. */
export class TicketMismatchError extends Error {
  override readonly name = 'TicketMismatchError';
}

const queryKeyOf = (q: Query) => JSON.stringify([q.districtCode, q.classLevel, q.schoolCategory, q.targetDate]);

export async function submitCheck(doc: PreparedDocument, query: Query, deps: SubmitDeps, pending: PendingUpload | null, remember: (p: PendingUpload) => void) {
  const key = queryKeyOf(query);
  let p = pending && pending.doc === doc && pending.queryKey === key ? pending : null;
  if (!p) {
    deps.onStage('requesting', null);
    const { original, renders } = doc;
    const ticket = await deps.api.requestUpload({
      original: { contentType: original.contentType, sizeBytes: original.sizeBytes, sha256: original.sha256, ...(original.pageCount ? { pageCount: original.pageCount } : {}) },
      renders: renders.map((r) => ({ page: r.page, sizeBytes: r.sizeBytes, sha256: r.sha256 })),
    });
    const targets: [UploadTarget, Uint8Array, string][] = [[{ url: ticket.url, method: ticket.method, fields: ticket.fields }, original.bytes, original.contentType]];
    for (const r of renders) {
      const t = ticket.renders?.find((x) => x.page === r.page);
      if (!t) throw new TicketMismatchError(`no upload target for page ${r.page}`);
      targets.push([{ url: t.url, method: t.method ?? ticket.method, fields: t.fields }, r.bytes, 'image/png']);
    }
    const total = targets.reduce((s, [, b]) => s + b.byteLength, 0);
    let done = 0;
    deps.onStage('uploading', 0);
    for (const [target, bytes, type] of targets) {
      await deps.transport(target, bytes, type, (loaded) => deps.onStage('uploading', Math.min(100, Math.round(((done + loaded) / total) * 100))));
      done += bytes.byteLength;
      deps.onStage('uploading', Math.round((done / total) * 100));
    }
    p = { doc, uploadId: ticket.uploadId, clientRequestId: (deps.newId ?? (() => crypto.randomUUID()))(), queryKey: key };
    remember(p);
  }
  deps.onStage('creating', null);
  return deps.api.createVerification({ uploadId: p.uploadId, clientRequestId: p.clientRequestId, uiLanguage: 'en', query });
}

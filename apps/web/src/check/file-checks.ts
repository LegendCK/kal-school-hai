// Client-side file checks (FRONTEND 4.2, M3-0 design section 4). Fast feedback only: the API and the worker repeat
// every check and are authoritative. The type comes from the file's first bytes, as the API checks it, never from
// its name or the browser's guess.
import { DEFAULT_DOCUMENT_LIMITS, type UPLOAD_CONTENT_TYPES } from '@ksh/shared';

export type UploadType = (typeof UPLOAD_CONTENT_TYPES)[number];

/** FRONTEND 4.2: one page by default ("Please upload only the page with the order"). The API allows more pages
 * (DocumentLimits.maxPages); the browser keeps to one until multi-page upload is decided. */
export const MAX_PDF_PAGES = 1;
export const MAX_UPLOAD_BYTES = DEFAULT_DOCUMENT_LIMITS.maxUploadBytes;

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x);

/** The same signatures the API sniffs (API_SPECIFICATION 3.3). */
export function sniffType(bytes: Uint8Array): UploadType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  return null;
}

export type FileCheck = { ok: true; type: UploadType } | { ok: false; messageKey: string; values?: Record<string, unknown> };

/** Size first (no need to read a huge file), then the type from the first bytes. */
export function checkFile(sizeBytes: number, head: Uint8Array): FileCheck {
  if (sizeBytes === 0) return { ok: false, messageKey: 'check.fileErrors.empty' };
  if (sizeBytes > MAX_UPLOAD_BYTES) return { ok: false, messageKey: 'check.fileErrors.tooLarge' };
  const type = sniffType(head);
  return type ? { ok: true, type } : { ok: false, messageKey: 'check.fileErrors.type' };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** SHA-256 as 64 lowercase hex characters (crypto.subtle; FRONTEND 4.2). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

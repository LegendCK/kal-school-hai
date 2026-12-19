// Sends one object to the target the upload ticket names (API_SPECIFICATION 3.2). S3 takes a presigned POST:
// multipart form with the ticket's fields first and the file last. The local backend's stand-in takes a PUT of the
// bytes. XMLHttpRequest is used for upload progress events (FRONTEND 4.2).
export interface UploadTarget {
  url: string;
  method?: 'POST' | 'PUT' | undefined;
  fields: Record<string, string>;
}

export type UploadTransport = (target: UploadTarget, bytes: Uint8Array, contentType: string, onProgress: (loaded: number) => void) => Promise<void>;

export class UploadFailedError extends Error {
  override readonly name = 'UploadFailedError';
  constructor(readonly status: number | null) {
    super(`upload failed${status === null ? '' : ` (${status})`}`);
  }
}

/** The request body for a target: raw bytes for PUT, a multipart form (fields, then `file`) for POST. */
export function uploadBody(target: UploadTarget, bytes: Uint8Array, contentType: string): Blob | FormData {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: contentType });
  if ((target.method ?? 'POST') === 'PUT') return blob;
  const form = new FormData();
  for (const [k, v] of Object.entries(target.fields)) form.append(k, v);
  form.append('file', blob);
  return form;
}

export const xhrTransport: UploadTransport = (target, bytes, contentType, onProgress) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const method = target.method ?? 'POST';
    xhr.open(method, target.url);
    if (method === 'PUT') xhr.setRequestHeader('content-type', contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadFailedError(xhr.status)));
    xhr.onerror = () => reject(new UploadFailedError(null));
    xhr.onabort = () => reject(new UploadFailedError(null));
    xhr.send(uploadBody(target, bytes, contentType));
  });

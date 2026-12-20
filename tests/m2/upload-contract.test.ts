// M2 slice 2: the presigned POST contract end to end, without AWS. The backend's S3UploadSigner (local signing, dummy
// credentials, a non-existent region) produces a ticket; the web app's uploadBody turns it into the multipart form the
// browser sends. S3 requires the policy fields before the `file` part and a Content-Type that satisfies the policy.
import { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { S3UploadSigner } from '@ksh/api';

// The web module uses DOM types; the root (Node-only) tsconfig must not pull it in, so it is loaded by a computed path
// and typed here. The web project's own typecheck covers upload.ts itself.
type UploadBody = (target: { url: string; method?: 'POST' | 'PUT' | undefined; fields: Record<string, string> }, bytes: Uint8Array, contentType: string) => Blob | FormData;
const webModule = ['..', '..', 'apps', 'web', 'src', 'check', 'upload.js'].join('/');
const { uploadBody } = (await import(webModule)) as { uploadBody: UploadBody };

const signer = new S3UploadSigner(new S3Client({ region: 'test-region-1', credentials: { accessKeyId: 'AKIDLOCALTEST', secretAccessKey: 'local-test-secret' } }), 'ksh-dev-data-000000000000-test-region-1');

describe('presigned POST: backend ticket -> browser form', () => {
  it('fields come first in ticket order, the file part last, and the declared type satisfies the policy', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const { url, fields } = await signer.sign('uploads/upl_AAAAAAAAAAAAAAAAAAAAAA/original', { contentType: 'image/png', maxBytes: bytes.byteLength, expiresInSeconds: 600 });
    const form = uploadBody({ url, method: 'POST', fields }, bytes, 'image/png');
    expect(form).toBeInstanceOf(FormData);
    const entries = [...(form as FormData).entries()];
    expect(entries.map(([k]) => k)).toEqual([...Object.keys(fields), 'file']);
    for (const [k, v] of entries.slice(0, -1)) expect(v, k).toBe(fields[k]);
    const file = entries.at(-1)![1] as Blob;
    expect(file.size).toBe(bytes.byteLength);
    expect(file.type).toBe('image/png');
    const policy = JSON.parse(Buffer.from(fields.Policy!, 'base64').toString('utf8')) as { conditions: unknown[] };
    expect(policy.conditions).toContainEqual(['eq', '$Content-Type', 'image/png']);
    expect(policy.conditions).toContainEqual(['content-length-range', 1, bytes.byteLength]);
    expect(fields['Content-Type']).toBe('image/png');
  });

  it('a PDF page render uses its own key and image/png', async () => {
    const { fields } = await signer.sign('uploads/upl_AAAAAAAAAAAAAAAAAAAAAA/p2.png', { contentType: 'image/png', maxBytes: 900, expiresInSeconds: 600 });
    expect(fields.key).toBe('uploads/upl_AAAAAAAAAAAAAAAAAAAAAA/p2.png');
  });

  it('the local PUT target still sends raw bytes (dev server path unchanged)', () => {
    const body = uploadBody({ url: 'http://127.0.0.1:8787/local-uploads/x/original', method: 'PUT', fields: {} }, new Uint8Array([1, 2]), 'image/png');
    expect(body).toBeInstanceOf(Blob);
  });
});

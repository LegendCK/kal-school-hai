import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageError, type BlobStore, type SourceLinker, type UploadSigner } from '../ports.js';

/**
 * S3 adapters (INFRASTRUCTURE_DEPLOYMENT 4; API 3.2, 4.5). The client is injected (built only by clients.ts) and the
 * bucket names come from the template's environment. Every object is written with SSE-S3 (AES256).
 */

const isNotFound = (e: unknown) => {
  const name = (e as { name?: string })?.name;
  return name === 'NoSuchKey' || name === 'NotFound';
};

/** The private `data` bucket: uploads under `uploads/<id>/`, OCR JSON under `ocr/`. */
export class S3BlobStore implements BlobStore {
  constructor(private readonly s3: S3Client, private readonly bucket: string) {}

  async put(key: string, bytes: Uint8Array): Promise<void> {
    try {
      await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ServerSideEncryption: 'AES256' }));
    } catch {
      throw new StorageError('object write failed');
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return r.Body ? await r.Body.transformToByteArray() : new Uint8Array();
    } catch (e) {
      if (isNotFound(e)) return null;
      throw new StorageError('object read failed');
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    // An empty prefix would empty the bucket: never meant by any caller.
    if (!prefix) throw new StorageError('refusing to delete with an empty prefix');
    try {
      let token: string | undefined;
      do {
        const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
        const keys = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
        if (keys.length) await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys, Quiet: true } }));
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    } catch {
      throw new StorageError('object delete failed');
    }
  }
}

/** Presigned POST into the data bucket with the policy conditions of API 3.2. */
export class S3UploadSigner implements UploadSigner {
  constructor(private readonly s3: S3Client, private readonly bucket: string) {}

  async sign(key: string, opts: { contentType: string; maxBytes: number; expiresInSeconds: number }) {
    const { url, fields } = await createPresignedPost(this.s3, {
      Bucket: this.bucket,
      Key: key,
      Conditions: [
        ['content-length-range', 1, opts.maxBytes],
        ['eq', '$Content-Type', opts.contentType],
        ['eq', '$x-amz-server-side-encryption', 'AES256'],
      ],
      Fields: { 'Content-Type': opts.contentType, 'x-amz-server-side-encryption': 'AES256' },
      Expires: opts.expiresInSeconds,
    });
    return { url, fields };
  }
}

/** Short-lived GET links to saved copies of official files in the corpus bucket (API 4.5). */
export class S3SourceLinker implements SourceLinker {
  constructor(private readonly s3: S3Client, private readonly bucket: string) {}

  link(fileKey: string, expiresInSeconds: number): Promise<string> {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: fileKey }), { expiresIn: expiresInSeconds });
  }
}

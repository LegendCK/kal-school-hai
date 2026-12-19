// M5 slice 4: pure parts of the check flow: type sniffing, size limits, the upload body per target, the form schema.
import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES, checkFile, sniffType } from './file-checks.js';
import { checkFormSchema, dateWindow } from './form.js';
import { uploadBody } from './upload.js';

const b = (...x: number[]) => new Uint8Array(x);

describe('sniffType: the API signatures (API 3.3)', () => {
  it.each<[string, Uint8Array, string | null]>([
    ['JPEG', b(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg'],
    ['PNG', b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'image/png'],
    ['PDF', new TextEncoder().encode('%PDF-1.7'), 'application/pdf'],
    ['PNG missing its last byte', b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a), null],
    ['"%PDF" without the dash', new TextEncoder().encode('%PDF1.7'), null],
    ['GIF', new TextEncoder().encode('GIF89a'), null],
    ['HTML', new TextEncoder().encode('<html>'), null],
  ])('%s', (_n, bytes, type) => expect(sniffType(bytes)).toBe(type));
});

describe('checkFile', () => {
  const png = b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  it('accepts exactly 8 MiB and refuses one byte more', () => {
    expect(MAX_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
    expect(checkFile(MAX_UPLOAD_BYTES, png)).toEqual({ ok: true, type: 'image/png' });
    expect(checkFile(MAX_UPLOAD_BYTES + 1, png)).toMatchObject({ ok: false, messageKey: 'check.fileErrors.tooLarge' });
  });
  it('refuses an empty file and an unknown type', () => {
    expect(checkFile(0, png)).toMatchObject({ ok: false, messageKey: 'check.fileErrors.empty' });
    expect(checkFile(10, b(1, 2, 3))).toMatchObject({ ok: false, messageKey: 'check.fileErrors.type' });
  });
});

describe('uploadBody (API 3.2)', () => {
  const bytes = b(1, 2, 3);
  it('PUT (local stand-in): the raw bytes with their type', () => {
    const body = uploadBody({ url: 'http://127.0.0.1:5173/local-uploads/u/original', method: 'PUT', fields: {} }, bytes, 'image/png');
    expect(body).toBeInstanceOf(Blob);
    expect((body as Blob).type).toBe('image/png');
    expect((body as Blob).size).toBe(3);
  });
  it('POST (S3 presigned): multipart with the ticket fields first, in order, and the file last', () => {
    const fields = { key: 'uploads/u/original', 'Content-Type': 'image/png', policy: 'p', 'x-amz-signature': 's' };
    const body = uploadBody({ url: 'https://bucket.example/', method: 'POST', fields }, bytes, 'image/png') as FormData;
    expect([...body.keys()]).toEqual(['key', 'Content-Type', 'policy', 'x-amz-signature', 'file']);
    expect(body.get('key')).toBe('uploads/u/original');
  });
  it('no method means POST, as S3 tickets may omit it', () => {
    expect(uploadBody({ url: 'https://bucket.example/', fields: { key: 'k' } }, bytes, 'image/png')).toBeInstanceOf(FormData);
  });
});

describe('check form schema', () => {
  const now = new Date('2026-12-19T06:00:00Z');
  const parse = (v: Record<string, unknown>) => checkFormSchema(now).safeParse({ classLevel: '5', schoolCategory: 'GOVERNMENT', targetDate: '2026-12-20', ...v });
  it('gives the API query fields with a numeric class', () => {
    expect(parse({}).data).toEqual({ classLevel: 5, schoolCategory: 'GOVERNMENT', targetDate: '2026-12-20' });
    expect(parse({ classLevel: '0' }).data?.classLevel).toBe(0);
    expect(parse({ classLevel: '12' }).data?.classLevel).toBe(12);
  });
  it.each([['13'], ['-1'], [''], [null], ['5.5']])('refuses class %s', (c) => {
    expect(parse({ classLevel: c }).error?.issues[0]?.message).toBe('check.formErrors.class');
  });
  it('refuses an unknown school type', () => {
    expect(parse({ schoolCategory: 'PRIVATE' }).error?.issues[0]?.message).toBe('check.formErrors.schoolType');
  });
  it('the date window is today ±30 days in India time, inclusive', () => {
    const w = dateWindow(now);
    expect(w).toEqual({ today: '2026-12-19', tomorrow: '2026-12-20', min: '2026-11-19', max: '2027-01-18' });
    expect(parse({ targetDate: w.min }).success).toBe(true);
    expect(parse({ targetDate: w.max }).success).toBe(true);
    expect(parse({ targetDate: '2026-11-18' }).error?.issues[0]?.message).toBe('check.formErrors.dateRange');
    expect(parse({ targetDate: '2027-01-19' }).error?.issues[0]?.message).toBe('check.formErrors.dateRange');
    expect(parse({ targetDate: '' }).error?.issues[0]?.message).toBe('check.formErrors.date');
  });
});

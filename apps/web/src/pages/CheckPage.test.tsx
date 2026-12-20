// M5 slice 4: check page, journey J-2 (FRONTEND 4.2; API_SPECIFICATION 3.2-3.3). The end-to-end cases run the
// real local backend (createLocalApp, in-memory adapters) behind a stubbed fetch; no network is used.
import { randomUUID } from 'node:crypto';
import { QueryClient } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { AppProviders } from '../App.js';
import { createApiClient, type FetchLike } from '../api/client.js';
import type { PdfPreparer } from '../check/prepare.js';
import type { UploadTransport } from '../check/upload.js';
import { createI18n } from '../i18n.js';
import en from '../locales/en/common.json';
import pageCopy from '../locales/en/result.json';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SAMPLES } from '../samples/samples.js';
import { ROOT } from '../../../../tests/helpers.js';
import { CheckPage, type CheckPageServices } from './CheckPage.js';
import { FORBIDDEN } from '../../../../tests/lint/forbidden.js';
import { NOW, PNG, setup } from '../../../../tests/m4/helpers.js';
import { makePdf } from '../../../../tests/m3/helpers.js';

// Vitest's jsdom environment cannot turn a jsdom Blob into an object URL; browsers can. The preview only needs a URL.
beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:test-preview');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Local = Awaited<ReturnType<typeof setup>>;
interface Seen {
  method: string;
  path: string;
  body: any;
}

/** fetch and upload transport backed by the local app; records every API call it sees. */
function backend(local: Local, seen: Seen[] = []) {
  const call = async (method: string, path: string, query: URLSearchParams, body: Uint8Array | null) => {
    const r = await local.app.handle({ method, path, query, body, ip: '127.0.0.1', requestId: randomUUID() });
    return new Response(r.status === 204 || r.body === null ? null : JSON.stringify(r.body), { status: r.status, headers: r.headers });
  };
  const fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input, 'http://127.0.0.1');
    const text = typeof init.body === 'string' ? init.body : null;
    seen.push({ method: init.method ?? 'GET', path: url.pathname, body: text ? JSON.parse(text) : null });
    return call(init.method ?? 'GET', url.pathname, url.searchParams, text ? new TextEncoder().encode(text) : null);
  };
  const transport: UploadTransport = async (target, bytes, _type, onProgress) => {
    expect(target.method).toBe('PUT');
    onProgress(bytes.byteLength);
    const r = await call('PUT', new URL(target.url).pathname, new URLSearchParams(), bytes);
    if (r.status !== 204) throw new Error(`upload ${r.status}`);
  };
  return { fetch, transport, seen };
}

function ResultMarker() {
  return <p data-testid="result-route">{useParams().verificationId}</p>;
}

function renderCheck(fetch: FetchLike, services: CheckPageServices = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={queryClient}>
      <MemoryRouter initialEntries={['/check']}>
        <Routes>
          <Route path="/check" element={<CheckPage services={{ now: () => NOW, ...services }} />} />
          <Route path="/check/:verificationId" element={<ResultMarker />} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  );
}

const offline: FetchLike = async () => Promise.reject(new TypeError('Failed to fetch'));
const png = (name = 'circular.png') => new File([PNG as Uint8Array<ArrayBuffer>], name, { type: 'image/png' });
const fileInput = () => screen.getByTestId('file-input') as HTMLInputElement;
const fileError = () => document.getElementById('file-error');

async function fillForm(user: ReturnType<typeof userEvent.setup>, opts: { cls?: string; type?: string } = {}) {
  await user.click(screen.getByRole('radio', { name: opts.cls ?? 'Class 5' }));
  await user.click(screen.getByRole('radio', { name: new RegExp(`^${opts.type ?? 'Government / Council'}`) }));
}
async function choose(user: ReturnType<typeof userEvent.setup>, file: File) {
  await user.upload(fileInput(), file);
  await waitFor(() => expect(screen.queryByText(en.check.preparing)).toBeNull());
}

describe('check page layout (J-2)', () => {
  it('has the three cards, camera and file choices, and no name, phone or school-name fields', () => {
    renderCheck(offline);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(en.page.check);
    for (const h of [en.check.documentTitle, en.check.childTitle, en.check.dateTitle]) expect(screen.getByRole('heading', { level: 2, name: h })).toBeTruthy();
    expect(screen.getByRole('button', { name: en.check.takePhoto })).toBeTruthy();
    expect(screen.getByRole('button', { name: en.check.chooseFile })).toBeTruthy();
    expect(screen.getByTestId('camera-input').getAttribute('capture')).toBe('environment');
    for (const id of ['camera-input', 'file-input']) expect(screen.getByTestId(id).getAttribute('accept')).toBe('image/jpeg,image/png,application/pdf');
    expect(screen.getByText(en.check.childNote)).toBeTruthy();
    // The only free inputs are the file pickers and the date; no text box exists.
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(document.querySelectorAll('input:not([type=radio]):not([type=file]):not([type=date])')).toHaveLength(0);
  });

  it('offers 13 classes (Pre-primary to 12) and the four school types with help text', () => {
    renderCheck(offline);
    const classes = within(screen.getByRole('group', { name: en.check.classLabel })).getAllByRole('radio');
    expect(classes.map((r) => (r as HTMLInputElement).value)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    expect(screen.getByRole('radio', { name: en.check.classPrePrimary })).toBeTruthy();
    const types = within(screen.getByRole('group', { name: en.check.schoolTypeLabel })).getAllByRole('radio');
    expect(types.map((r) => (r as HTMLInputElement).value)).toEqual(['GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED', 'NOT_SURE']);
    expect(screen.getByText(en.check.schoolType.NOT_SURE.help)).toBeTruthy();
  });

  it('the date defaults to tomorrow in India time, limited to ±30 days, with Today and Tomorrow buttons', async () => {
    renderCheck(offline); // NOW = 2026-12-19T06:00Z, 11:30 IST
    const date = screen.getByLabelText(en.check.dateLabel) as HTMLInputElement;
    expect(date.value).toBe('2026-12-20');
    expect(date.min).toBe('2026-11-19');
    expect(date.max).toBe('2027-01-18');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.check.today }));
    expect(date.value).toBe('2026-12-19');
    await user.click(screen.getByRole('button', { name: en.check.tomorrow }));
    expect(date.value).toBe('2026-12-20');
  });

  it('uses India time near midnight: 19:00 UTC on 19 Dec is already 20 Dec in India', () => {
    renderCheck(offline, { now: () => new Date('2026-12-19T19:00:00Z') });
    expect((screen.getByLabelText(en.check.dateLabel) as HTMLInputElement).value).toBe('2026-12-21');
  });
});

describe('check page validation', () => {
  it('reports every missing piece at once, linked to its field, and sends nothing', async () => {
    const seen: Seen[] = [];
    renderCheck(async (i, init) => (seen.push({ method: init?.method ?? 'GET', path: i, body: null }), new Response('{}')));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    expect(fileError()?.textContent).toBe(en.check.fileErrors.required);
    expect(screen.getByText(en.check.formErrors.class)).toBeTruthy();
    expect(screen.getByText(en.check.formErrors.schoolType)).toBeTruthy();
    const classGroup = screen.getByRole('group', { name: en.check.classLabel });
    expect(classGroup.getAttribute('aria-invalid')).toBe('true');
    expect(classGroup.getAttribute('aria-describedby')).toBe('class-error');
    expect(screen.getByRole('button', { name: en.check.chooseFile }).getAttribute('aria-describedby')).toBe('file-error');
    expect(seen).toHaveLength(0);
  });

  it('refuses a date outside the ±30-day window', async () => {
    renderCheck(offline);
    const user = userEvent.setup();
    await fillForm(user);
    const date = screen.getByLabelText(en.check.dateLabel);
    await user.clear(date);
    await user.type(date, '2027-03-01');
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    expect(await screen.findByText(en.check.formErrors.dateRange)).toBeTruthy();
    expect(date.getAttribute('aria-invalid')).toBe('true');
    expect(date.getAttribute('aria-describedby')).toBe('date-help date-error');
  });

  it.each<[string, () => File, string]>([
    ['an empty file', () => new File([], 'empty.png', { type: 'image/png' }), en.check.fileErrors.empty],
    ['a file over 8 MB', () => new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }), en.check.fileErrors.tooLarge],
    ['text named .png', () => new File(['hello, not an image'], 'notice.png', { type: 'image/png' }), en.check.fileErrors.type],
    ['a GIF', () => new File([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0])], 'a.gif', { type: 'image/gif' }), en.check.fileErrors.type],
  ])('refuses %s in the browser, before any upload', async (_n, make, message) => {
    renderCheck(offline);
    const user = userEvent.setup({ applyAccept: false });
    await choose(user, make());
    expect(fileError()?.textContent).toBe(message);
    expect(fileError()?.getAttribute('role')).toBe('alert');
  });

  it('a JPEG or PNG is checked by its bytes and shown as selected', async () => {
    renderCheck(offline);
    const user = userEvent.setup();
    await choose(user, png());
    expect(fileError()).toBeNull();
    expect(screen.getByText(/Selected: circular\.png/)).toBeTruthy();
    expect((await screen.findByRole('img', { name: en.check.previewAlt })).getAttribute('src')).toBe('blob:test-preview');
  });

  it.each<[string, PdfPreparer, string]>([
    ['a PDF with 3 pages', async () => ({ pageCount: 3, render: null }), 'This PDF has 3 pages. Please upload only the page with the order.'],
    ['a PDF pdf.js cannot open', async () => Promise.reject(new Error('bad pdf')), en.check.fileErrors.pdfUnreadable],
    ['a page render below the minimum size', async () => ({ pageCount: 1, render: { bytes: PNG, widthPx: 300, heightPx: 400 } }), en.check.fileErrors.renderLimits],
  ])('refuses %s', async (_n, preparePdf, message) => {
    renderCheck(offline, { preparePdf });
    await choose(userEvent.setup(), new File([makePdf([['Line one of the order']]) as Uint8Array<ArrayBuffer>], 'order.pdf', { type: 'application/pdf' }));
    expect(fileError()?.textContent).toBe(message);
  });
});

describe('check page submission against the local backend', () => {
  it('image: ticket -> upload -> create, then opens /check/<id>; the API gets exactly the selection', async () => {
    const local = await setup();
    const b = backend(local);
    renderCheck(b.fetch, { transport: b.transport });
    const user = userEvent.setup();
    await choose(user, png('Rahul school notice.png'));
    await fillForm(user, { cls: 'Class 5', type: 'Aided' });
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    const id = (await screen.findByTestId('result-route')).textContent!;
    expect(id).toMatch(/^ver_[A-Za-z0-9_-]{22}$/);

    const posts = b.seen.filter((s) => s.method === 'POST');
    expect(posts.map((p) => p.path)).toEqual(['/v1/uploads', '/v1/verifications']);
    expect(posts[0]!.body).toEqual({ original: { contentType: 'image/png', sizeBytes: PNG.byteLength, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }, renders: [] });
    expect(posts[1]!.body).toEqual({
      uploadId: expect.stringMatching(/^upl_/),
      clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      uiLanguage: 'en',
      query: { districtCode: 'UP-LKO', classLevel: 5, schoolCategory: 'AIDED', targetDate: '2026-12-20' },
    });
    // The file name never leaves the browser.
    expect(JSON.stringify(b.seen)).not.toContain('Rahul');
    const v = await local.call('GET', `/v1/verifications/${id}`);
    expect(v.body.query).toEqual({ districtCode: 'UP-LKO', classLevel: 5, schoolCategory: 'AIDED', targetDate: '2026-12-20' });
  });

  it('PDF: the original and the page-1 PNG are declared, uploaded and accepted', async () => {
    const local = await setup();
    const b = backend(local);
    const preparePdf: PdfPreparer = async () => ({ pageCount: 1, render: { bytes: PNG, widthPx: 1190, heightPx: 1684 } });
    renderCheck(b.fetch, { transport: b.transport, preparePdf });
    const user = userEvent.setup();
    const pdf = makePdf([['कार्यालय जिलाधिकारी, लखनऊ', 'आदेश']]);
    await choose(user, new File([pdf as Uint8Array<ArrayBuffer>], 'order.pdf', { type: 'application/pdf' }));
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    await screen.findByTestId('result-route');
    const upload = b.seen.find((s) => s.path === '/v1/uploads')!;
    expect(upload.body.original).toMatchObject({ contentType: 'application/pdf', sizeBytes: pdf.byteLength, pageCount: 1 });
    expect(upload.body.renders).toEqual([{ page: 1, sizeBytes: PNG.byteLength, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
  });

  it('shows the stage and upload progress, and disables the form while working', async () => {
    const local = await setup();
    const b = backend(local);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: UploadTransport = async (t, bytes, type, onProgress) => {
      onProgress(Math.floor(bytes.byteLength / 2));
      await gate;
      return b.transport(t, bytes, type, onProgress);
    };
    renderCheck(b.fetch, { transport: slow });
    const user = userEvent.setup();
    await choose(user, png());
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    const status = await screen.findByText(/Uploading · 50% uploaded/);
    expect(status.closest('[role=status]')?.getAttribute('aria-live')).toBe('polite');
    expect(screen.getByRole('button', { name: en.check.submit }).matches(':disabled')).toBe(true);
    // Disabled through its fieldset, as are the other choices and the file buttons.
    expect(screen.getByRole('radio', { name: 'Class 5' }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('radio', { name: /^Aided/ }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: en.check.chooseFile }).matches(':disabled')).toBe(true);
    release();
    await screen.findByTestId('result-route');
  });

  it('rate limited: says so with the wait from Retry-After, and keeps the form', async () => {
    const local = await setup({ rate: 'documented' });
    const b = backend(local);
    for (let i = 0; i < 10; i++) await local.call('POST', '/v1/uploads', { original: { contentType: 'image/png', sizeBytes: 10, sha256: '0'.repeat(64) } });
    renderCheck(b.fetch, { transport: b.transport });
    const user = userEvent.setup();
    await choose(user, png());
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(en.error.RATE_LIMITED);
    expect(alert.textContent).toMatch(/Please try again in about \d+ minutes\./);
    expect((screen.getByRole('button', { name: en.check.submit }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('paused service: shows SERVICE_PAUSED copy', async () => {
    const local = await setup();
    local.flags.set({ pause: true });
    const b = backend(local);
    renderCheck(b.fetch, { transport: b.transport });
    const user = userEvent.setup();
    await choose(user, png());
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.SERVICE_PAUSED);
  });

  it('backend unreachable: network message, nothing navigates', async () => {
    renderCheck(offline);
    const user = userEvent.setup();
    await choose(user, png());
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.NETWORK);
    expect(screen.queryByTestId('result-route')).toBeNull();
  });

  it('upload transport failure: upload-failed message', async () => {
    const local = await setup();
    const b = backend(local);
    const { UploadFailedError } = await import('../check/upload.js');
    renderCheck(b.fetch, { transport: async () => Promise.reject(new UploadFailedError(null)) });
    const user = userEvent.setup();
    await choose(user, png());
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    expect((await screen.findByRole('alert')).textContent).toContain(en.check.uploadFailed);
  });

  it('a failed create is retried with the same upload and client request id (no second upload)', async () => {
    const local = await setup();
    const b = backend(local);
    let failCreate = true;
    const flaky: FetchLike = async (i, init) => {
      if (failCreate && init?.method === 'POST' && i.endsWith('/verifications')) {
        failCreate = false;
        b.seen.push({ method: 'POST', path: '/v1/verifications (dropped)', body: JSON.parse(String(init.body)) });
        throw new TypeError('Failed to fetch');
      }
      return b.fetch(i, init);
    };
    renderCheck(flaky, { transport: b.transport });
    const user = userEvent.setup();
    await choose(user, png());
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.NETWORK);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    await screen.findByTestId('result-route');
    expect(b.seen.filter((s) => s.path === '/v1/uploads')).toHaveLength(1);
    const creates = b.seen.filter((s) => s.path.startsWith('/v1/verifications'));
    expect(creates).toHaveLength(2);
    expect(creates[1]!.body.clientRequestId).toBe(creates[0]!.body.clientRequestId);
    expect(creates[1]!.body.uploadId).toBe(creates[0]!.body.uploadId);
  });

  it('changing the selection after a failed create starts a new upload (an upload is used once)', async () => {
    const local = await setup();
    const b = backend(local);
    let failCreate = true;
    const flaky: FetchLike = async (i, init) => {
      if (failCreate && init?.method === 'POST' && i.endsWith('/verifications')) {
        failCreate = false;
        throw new TypeError('Failed to fetch');
      }
      return b.fetch(i, init);
    };
    renderCheck(flaky, { transport: b.transport });
    const user = userEvent.setup();
    await choose(user, png());
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('radio', { name: 'Class 6' }));
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    await screen.findByTestId('result-route');
    expect(b.seen.filter((s) => s.path === '/v1/uploads')).toHaveLength(2);
  });

  it('no forbidden wording on the page, including error states', async () => {
    const { container } = renderCheck(offline);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: en.check.submit }));
    for (const re of [...FORBIDDEN, /\blive\b/i]) expect(container.textContent).not.toMatch(re);
  });
});

describe('try a sample (FRONTEND 4.2, 12 "Samples")', () => {
  const sampleCopy = pageCopy.sample;
  /** The local backend plus the web app's static files (apps/web/public) for `/samples/...`. */
  function withSamples(b: ReturnType<typeof backend>, override?: (path: string) => Response | null) {
    const fetch: FetchLike = async (input, init) => {
      const path = new URL(input, 'http://127.0.0.1').pathname;
      if (path.startsWith('/samples/')) {
        const o = override?.(path);
        if (o) return o;
        return new Response(new Uint8Array(readFileSync(join(ROOT, 'apps/web/public', path))), { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return b.fetch(input, init);
    };
    return fetch;
  }

  it('lists the labelled samples with the fixed selection each is checked for, and never the expected outcome', () => {
    renderCheck(offline);
    const panel = screen.getByRole('region', { name: sampleCopy.title });
    expect(panel.textContent).toContain(sampleCopy.intro);
    for (const s of SAMPLES) {
      const item = panel.querySelector(`[data-sample="${s.id}"]`)!;
      expect(item.textContent).toContain(sampleCopy.items[s.id as keyof typeof sampleCopy.items].title);
      expect(item.textContent).toMatch(/Checked for: (Class \d+|Pre-primary \/ Nursery), .+, \d{1,2} \w{3} \d{4}/);
    }
    for (const v of ['Matches', 'Differs', 'Not found', 'newer official order']) expect(panel.textContent).not.toContain(v);
    expect(screen.getAllByRole('button', { name: new RegExp(`^${sampleCopy.run}: `) })).toHaveLength(SAMPLES.length);
  });

  it('runs a sample through the normal upload and create, with the sample bytes and its fixed selection', async () => {
    const local = await setup();
    const b = backend(local);
    renderCheck(withSamples(b), { transport: b.transport });
    const s = SAMPLES.find((x) => x.id === 'sample-past-order')!;
    await userEvent.click(screen.getByRole('button', { name: `${sampleCopy.run}: ${sampleCopy.items['sample-past-order'].title}` }));
    const id = (await screen.findByTestId('result-route')).textContent!;
    const posts = b.seen.filter((x) => x.method === 'POST');
    expect(posts.map((p) => p.path)).toEqual(['/v1/uploads', '/v1/verifications']);
    expect(posts[0]!.body.original.sha256).toBe(s.sha256);
    expect(posts[1]!.body.query).toEqual(s.query);
    const v = await local.call('GET', `/v1/verifications/${id}`);
    expect(v.body.query).toEqual(s.query);
    expect(v.body.document.sha256).toBe(s.sha256);
  });

  it('refuses to upload anything when the fetched file is not exactly the sample', async () => {
    const local = await setup();
    const b = backend(local);
    renderCheck(withSamples(b, () => new Response(PNG as Uint8Array<ArrayBuffer>, { status: 200 })), { transport: b.transport });
    await userEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${sampleCopy.run}: `) })[0]!);
    expect((await screen.findByRole('alert')).textContent).toContain(sampleCopy.loadFailed);
    expect(b.seen).toHaveLength(0);
    expect(screen.queryByTestId('result-route')).toBeNull();
  });

  it('a sample that cannot be fetched says so, and a backend error is shown with its own message', async () => {
    const local = await setup();
    const b = backend(local);
    renderCheck(withSamples(b, () => new Response('nope', { status: 404 })), { transport: b.transport });
    await userEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${sampleCopy.run}: `) })[0]!);
    expect((await screen.findByRole('alert')).textContent).toContain(sampleCopy.loadFailed);
    cleanup();
    const paused: FetchLike = async (input, init) => {
      const path = new URL(input, 'http://127.0.0.1').pathname;
      if (path.startsWith('/samples/')) return new Response(new Uint8Array(readFileSync(join(ROOT, 'apps/web/public', path))), { status: 200 });
      return new Response(JSON.stringify({ error: { code: 'SERVICE_PAUSED', message: 'x', requestId: 'r' } }), { status: 503 });
    };
    renderCheck(paused, { transport: b.transport });
    await userEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${sampleCopy.run}: `) })[0]!);
    expect((await screen.findByRole('alert')).textContent).toContain(en.error.SERVICE_PAUSED);
    expect(screen.queryByTestId('result-route')).toBeNull();
  });
});

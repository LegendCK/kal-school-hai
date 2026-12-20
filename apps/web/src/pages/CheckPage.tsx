// Check `/check` (FRONTEND 4.2, journey J-2). Lazy-loaded: react-hook-form, the form schema, the verification API
// and (on demand) pdf.js load only here. No name, phone or school-name fields exist.
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ApiError } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import { verificationApi } from '../api/verifications.js';
import { checkFormResolver, dateWindow, type CheckFormValues } from '../check/form.js';
import { formatBytes } from '../check/file-checks.js';
import { PrepareError, prepareDocument, type PdfPreparer, type PreparedDocument } from '../check/prepare.js';
import { TicketMismatchError, submitCheck, type PendingUpload, type SubmitStage } from '../check/submit.js';
import { UploadFailedError, xhrTransport, type UploadTransport } from '../check/upload.js';
import { ClassPicker } from '../components/ClassPicker.js';
import { DatePickerField } from '../components/DatePickerField.js';
import { DocumentPreview } from '../components/DocumentPreview.js';
import { FileDropzone } from '../components/FileDropzone.js';
import { SchoolTypeRadio } from '../components/SchoolTypeRadio.js';
import { SamplePanel } from '../components/SamplePanel.js';
import { SubmitBar } from '../components/SubmitBar.js';
import { usePageCopy } from '../lib/lazy-copy.js';
import type { Sample } from '../samples/samples.js';

/** Injectable for tests: the PDF step (pdf.js needs a real canvas), the upload transport and the clock. */
export interface CheckPageServices {
  preparePdf?: PdfPreparer;
  transport?: UploadTransport;
  now?: () => Date;
}

type FileState =
  | { kind: 'none' }
  | { kind: 'preparing'; name: string }
  | { kind: 'ready'; name: string; doc: PreparedDocument }
  | { kind: 'error'; name: string; messageKey: string; values: Record<string, unknown> };

interface SubmitError {
  messageKey: string;
  values?: Record<string, unknown>;
  extraKey?: string;
  extraValues?: Record<string, unknown>;
}

const STAGE_KEYS: Record<SubmitStage, string> = { requesting: 'check.progress.requesting', uploading: 'check.progress.uploading', creating: 'check.progress.creating' };

function toSubmitError(e: unknown): SubmitError {
  if (e instanceof ApiError) {
    if (e.code === 'RATE_LIMITED' && e.retryAfterSeconds) return { messageKey: e.messageKey, extraKey: 'check.retryAfter', extraValues: { minutes: Math.max(1, Math.ceil(e.retryAfterSeconds / 60)) } };
    return { messageKey: e.messageKey };
  }
  if (e instanceof UploadFailedError) return { messageKey: 'check.uploadFailed' };
  if (e instanceof TicketMismatchError) return { messageKey: 'error.BAD_RESPONSE' };
  return { messageKey: 'error.INTERNAL' };
}

export function CheckPage({ services = {} }: { services?: CheckPageServices }) {
  usePageCopy();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useApiClient();
  const api = useMemo(() => verificationApi(client), [client]);
  const now = services.now ?? (() => new Date());
  const w = dateWindow(now());

  const [file, setFile] = useState<FileState>({ kind: 'none' });
  const [fileRequired, setFileRequired] = useState(false);
  const [stage, setStage] = useState<{ key: string; percent: number | null } | null>(null);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const pending = useRef<PendingUpload | null>(null);
  const [sampleRun, setSampleRun] = useState<{ id: string; errorKey: string | null } | null>(null);
  const selection = useRef(0);

  const form = useForm<CheckFormValues, unknown, { classLevel: number; schoolCategory: 'GOVERNMENT' | 'AIDED' | 'PRIVATE_RECOGNISED' | 'NOT_SURE'; targetDate: string }>({
    resolver: checkFormResolver(now),
    defaultValues: { classLevel: '', schoolCategory: '', targetDate: w.tomorrow },
    shouldFocusError: true,
  });
  const { errors } = form.formState;
  const busy = stage !== null;

  async function onFile(f: File | null) {
    const id = ++selection.current;
    setSubmitError(null);
    pending.current = null;
    if (!f) return setFile({ kind: 'none' });
    setFileRequired(false);
    setFile({ kind: 'preparing', name: f.name });
    try {
      const doc = await prepareDocument(f, services.preparePdf);
      if (id === selection.current) setFile({ kind: 'ready', name: f.name, doc });
    } catch (e) {
      if (id !== selection.current) return;
      const err = e instanceof PrepareError ? e : new PrepareError('check.fileErrors.pdfUnreadable');
      setFile({ kind: 'error', name: f.name, messageKey: err.messageKey, values: err.values });
    }
  }

  const submitValid = form.handleSubmit(async (values) => {
    if (file.kind !== 'ready') return;
    setSubmitError(null);
    try {
      const accepted = await submitCheck(
        file.doc,
        { districtCode: 'UP-LKO', ...values },
        { api, transport: services.transport ?? xhrTransport, onStage: (s, percent) => setStage({ key: STAGE_KEYS[s], percent }) },
        pending.current,
        (p) => (pending.current = p),
      );
      pending.current = null;
      navigate(`/check/${accepted.verificationId}`);
    } catch (e) {
      setSubmitError(toSubmitError(e));
      setStage(null);
    }
  });

  // A sample is the labelled file at its fixed URL, checked for its fixed selection, through the same upload and
  // create calls as any check. Its bytes must be exactly the sample's (SHA-256), or nothing is uploaded.
  async function runSample(sample: Sample) {
    setSubmitError(null);
    setSampleRun({ id: sample.id, errorKey: null });
    try {
      let doc: PreparedDocument;
      try {
        const res = await client.fetch(sample.file);
        if (!res.ok) throw new Error(`sample ${res.status}`);
        doc = await prepareDocument(await res.blob(), services.preparePdf);
        if (doc.original.sha256 !== sample.sha256) throw new Error('sample bytes differ');
      } catch {
        setSampleRun({ id: sample.id, errorKey: 'sample.loadFailed' });
        return;
      }
      const accepted = await submitCheck(doc, sample.query, { api, transport: services.transport ?? xhrTransport, onStage: (s, percent) => setStage({ key: STAGE_KEYS[s], percent }) }, null, () => undefined);
      navigate(`/check/${accepted.verificationId}`);
    } catch (e) {
      setStage(null);
      setSampleRun({ id: sample.id, errorKey: toSubmitError(e).messageKey });
    }
  }

  // The file is checked with the form, so every missing piece is reported at once.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (file.kind === 'none') setFileRequired(true);
    return submitValid(e);
  };

  const fileErrorKey = file.kind === 'error' ? file.messageKey : fileRequired ? 'check.fileErrors.required' : null;
  const preview = file.kind === 'ready' ? (file.doc.renders[0] ? { bytes: file.doc.renders[0].bytes, type: 'image/png' } : { bytes: file.doc.original.bytes, type: file.doc.original.contentType }) : null;

  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title" className="text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">
        {t('page.check')}
      </h1>
      <p className="mt-2 text-muted">{t('check.intro')}</p>
      <div className="mt-4">
        <SamplePanel onRun={(s) => void runSample(s)} busyId={busy ? (sampleRun?.id ?? null) : null} disabled={busy || file.kind === 'preparing'} errorKey={sampleRun?.errorKey ?? null} />
      </div>

      <form noValidate onSubmit={onSubmit} className="mt-6 space-y-6" aria-describedby={submitError ? 'submit-error' : undefined}>
        <section aria-labelledby="doc-title" className="rounded-xl border border-hairline bg-surface p-4">
          <h2 id="doc-title" className="text-[22px] font-semibold leading-[30px]">
            {t('check.documentTitle')}
          </h2>
          <div className="mt-3 space-y-3">
            <FileDropzone onFile={onFile} disabled={busy} errorId={fileErrorKey ? 'file-error' : undefined} />
            {file.kind === 'preparing' ? (
              <p role="status" className="text-sm">
                {t('check.preparing')}
              </p>
            ) : null}
            {file.kind === 'ready' ? (
              <div className="space-y-2">
                <p className="text-sm">
                  {t('check.selected', { name: file.name, size: formatBytes(file.doc.original.sizeBytes) })}{' '}
                  <button type="button" disabled={busy} onClick={() => void onFile(null)} className="text-primary underline">
                    {t('check.removeFile')}
                  </button>
                </p>
                {preview ? <DocumentPreview bytes={preview.bytes} type={preview.type} /> : null}
              </div>
            ) : null}
            {fileErrorKey ? (
              <p id="file-error" role="alert" className="text-sm font-semibold text-[#7F1D1D]">
                {t(fileErrorKey, file.kind === 'error' ? file.values : {})}
              </p>
            ) : null}
          </div>
        </section>

        <section aria-labelledby="child-title" className="space-y-4 rounded-xl border border-hairline bg-surface p-4">
          <div>
            <h2 id="child-title" className="text-[22px] font-semibold leading-[30px]">
              {t('check.childTitle')}
            </h2>
            <p className="text-sm text-muted">{t('check.childNote')}</p>
          </div>
          <ClassPicker field={form.register('classLevel')} error={errors.classLevel?.message} disabled={busy} />
          <SchoolTypeRadio field={form.register('schoolCategory')} error={errors.schoolCategory?.message} disabled={busy} />
        </section>

        <section aria-labelledby="date-title" className="rounded-xl border border-hairline bg-surface p-4">
          <h2 id="date-title" className="text-[22px] font-semibold leading-[30px]">
            {t('check.dateTitle')}
          </h2>
          <div className="mt-3">
            <DatePickerField
              field={form.register('targetDate')}
              min={w.min}
              max={w.max}
              today={w.today}
              tomorrow={w.tomorrow}
              onQuickPick={(d) => form.setValue('targetDate', d, { shouldValidate: form.formState.isSubmitted })}
              error={errors.targetDate?.message}
              disabled={busy}
            />
          </div>
        </section>

        {submitError ? (
          <div id="submit-error" role="alert" className="rounded-xl border-2 border-[#C53030] bg-[#FDECEC] p-4 text-[#7F1D1D]">
            <p className="font-semibold">{t(submitError.messageKey, submitError.values ?? {})}</p>
            {submitError.extraKey ? <p>{t(submitError.extraKey, submitError.extraValues ?? {})}</p> : null}
          </div>
        ) : null}

        <SubmitBar busy={busy || file.kind === 'preparing'} stageKey={stage?.key ?? null} percent={stage?.percent ?? null} />
      </form>
    </section>
  );
}

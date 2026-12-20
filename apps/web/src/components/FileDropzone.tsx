// Choose a file, take a photo or drop one (FRONTEND 4.2, 5). Two buttons on mobile; the card also accepts a drop.
// The inputs accept only the three upload types; the real type check reads the file's first bytes (check/).
import { Camera, FileUp } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';

export const ACCEPT = 'image/jpeg,image/png,application/pdf';

export function FileDropzone({ onFile, disabled, errorId }: { onFile: (file: File | null) => void; disabled?: boolean; errorId?: string | undefined }) {
  const { t } = useTranslation();
  const camera = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pick = (files: FileList | null) => onFile(files?.[0] ?? null);
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!disabled) pick(e.dataTransfer.files);
  };
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      data-drag-over={over || undefined}
      className={`rounded-xl border-2 border-dashed p-4 ${over ? 'border-primary bg-[#E8F1F8]' : 'border-border'}`}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" disabled={disabled} onClick={() => camera.current?.click()} aria-describedby={errorId} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-primary px-4 font-semibold text-white disabled:opacity-60">
          <Camera aria-hidden="true" className="size-5" />
          {t('check.takePhoto')}
        </button>
        <button type="button" disabled={disabled} onClick={() => chooser.current?.click()} aria-describedby={errorId} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-primary px-4 font-semibold text-primary disabled:opacity-60">
          <FileUp aria-hidden="true" className="size-5" />
          {t('check.chooseFile')}
        </button>
      </div>
      <p className="mt-3 hidden text-sm text-muted md:block">{t('check.dropHint')}</p>
      <p className="mt-1 text-sm text-muted">{t('check.fileRules')}</p>
      <input ref={camera} type="file" accept={ACCEPT} capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="camera-input" onChange={(e) => pick(e.currentTarget.files)} />
      <input ref={chooser} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="file-input" onChange={(e) => pick(e.currentTarget.files)} />
    </div>
  );
}

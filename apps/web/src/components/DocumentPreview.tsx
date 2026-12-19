// Preview of the image that will be read: the photo itself, or the PNG made from a PDF page (FRONTEND 5).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function DocumentPreview({ bytes, type }: { bytes: Uint8Array; type: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return;
    const u = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [bytes, type]);
  if (!url) return <p className="text-sm text-muted">{t('check.previewUnavailable')}</p>;
  return (
    <div className="rounded-lg bg-[#E2E0DA] p-2">
      <img src={url} alt={t('check.previewAlt')} className="mx-auto max-h-80 w-auto bg-white shadow" />
    </div>
  );
}

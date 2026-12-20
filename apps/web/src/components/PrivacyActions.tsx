// "Delete my upload now" with a confirmation step, and the retention note (FRONTEND 4.3 item 9; API 3.6).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api/client.js';

export function PrivacyActions({ onDelete }: { onDelete: () => Promise<void> }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await onDelete();
    } catch (e) {
      setError(e instanceof ApiError ? e.messageKey : 'error.INTERNAL');
      setBusy(false);
    }
  };

  return (
    <section aria-label={t('privacy.delete')} className="mt-6 border-t border-hairline pt-4 text-sm">
      <p className="text-muted">{t('privacy.kept')}</p>
      {confirming ? (
        <div className="mt-3 space-y-2">
          <p>{t('privacy.confirm')}</p>
          <div className="flex gap-2">
            <button type="button" onClick={remove} disabled={busy} aria-busy={busy || undefined} className="min-h-11 rounded-lg bg-[#C53030] px-4 font-semibold text-white disabled:opacity-60">
              {busy ? t('privacy.deleting') : t('privacy.confirmYes')}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="min-h-11 rounded-lg border border-hairline px-4">
              {t('privacy.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="mt-3 min-h-11 rounded-lg border border-hairline px-4">
          {t('privacy.delete')}
        </button>
      )}
      {error ? (
        <p role="alert" className="mt-2 font-semibold text-[#7F1D1D]">
          {t(error)}
        </p>
      ) : null}
    </section>
  );
}

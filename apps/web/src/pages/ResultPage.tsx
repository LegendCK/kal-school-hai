// M5 slice 5: progress page, journey J-3 (FRONTEND 2, 4.3; API_SPECIFICATION 3.4-3.6). `/check/:verificationId`
// shows the processing view and then the result on the same URL; the URL is the source of truth. The result view
// (slice 6, components/result/ResultView) is shown once the status is COMPLETE and the full resource has loaded.
//
// Polling: only GET .../status, through TanStack Query (one query per id, so there is never more than one request
// in flight). Intervals and stop rules are in lib/polling.ts. Nothing here ever creates, re-creates or re-uploads
// a check: uploads are single-use (API 3.3), so the only way to try a failed check again is a new check.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { ApiError } from '../api/client.js';
import { useApiClient } from '../api/context.js';
import type { VerificationStatus } from '../api/schemas.js';
import { verificationApi } from '../api/verifications.js';
import { PrivacyActions } from '../components/PrivacyActions.js';
import { ProcessingTimeline } from '../components/ProcessingTimeline.js';
import { ResultView } from '../components/result/ResultView.js';
import { useResultCopy } from '../lib/lazy-copy.js';
import { POLL_TIMING, isGone, isPermanent, isTerminal, keepNewer, nextPollDelay, resultKey, statusKey, type PollTiming } from '../lib/polling.js';

export interface ResultPageServices {
  timing?: Partial<PollTiming>;
  now?: () => number;
}


const linkButton = 'inline-flex min-h-12 items-center justify-center rounded-lg bg-primary px-6 font-semibold text-white';
const quietButton = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-hairline px-4';

export function ResultPage({ services = {} }: { services?: ResultPageServices }) {
  useResultCopy();
  const { t } = useTranslation();
  const id = useParams().verificationId ?? '';
  const client = useApiClient();
  const api = useMemo(() => verificationApi(client), [client]);
  const qc = useQueryClient();
  const timing = useMemo(() => ({ ...POLL_TIMING, ...services.timing }), [services.timing]);
  const now = useRef(services.now ?? Date.now).current;
  const [startedAt] = useState(now);
  const failures = useRef(0);
  const [deleted, setDeleted] = useState(false);
  const [stillWorking, setStillWorking] = useState(false);

  const status = useQuery({
    queryKey: statusKey(id),
    queryFn: async ({ signal }) => {
      try {
        const next = await api.verificationStatus(id, { signal });
        failures.current = 0;
        return keepNewer(qc.getQueryData<VerificationStatus>(statusKey(id)), next);
      } catch (e) {
        if (!signal.aborted) failures.current += 1;
        throw e;
      }
    },
    enabled: !deleted,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => nextPollDelay({ elapsedMs: now() - startedAt, status: query.state.data?.status, error: query.state.error, failureCount: failures.current }, timing),
  });

  const current = status.data;
  const terminal = isTerminal(current?.status);

  useEffect(() => {
    if (terminal || deleted) return;
    const timer = setTimeout(() => setStillWorking(true), Math.max(0, timing.stillWorkingAfterMs - (now() - startedAt)));
    return () => clearTimeout(timer);
  }, [terminal, deleted, timing.stillWorkingAfterMs, now, startedAt]);

  const onDelete = async () => {
    await qc.cancelQueries({ queryKey: statusKey(id) });
    await api.deleteVerification(id);
    setDeleted(true);
    qc.removeQueries({ queryKey: statusKey(id) });
    qc.removeQueries({ queryKey: resultKey(id) });
  };

  const privacy = <PrivacyActions onDelete={onDelete} />;

  let body;
  if (deleted) {
    body = (
      <Panel>
        <p role="status">{t('privacy.deleted')}</p>
        <NewCheckLinks />
      </Panel>
    );
  } else if (current?.status === 'COMPLETE') {
    body = (
      <>
        <ResultReady id={id} />
        {privacy}
      </>
    );
  } else if (current?.status === 'FAILED') {
    const code = current.failure?.code;
    body = (
      <>
        <div role="alert" className="rounded-xl border-2 border-[#C53030] bg-[#FDECEC] p-4 text-[#7F1D1D]">
          <h2 className="font-bold">{t('status.FAILED')}</h2>
          <p className="mt-1">{t(code ? `failure.${code}` : 'error.INTERNAL', { defaultValue: t('error.INTERNAL') })}</p>
          <p className="mt-1">{t('progress.failedHelp')}</p>
        </div>
        <NewCheckLinks />
        {privacy}
      </>
    );
  } else if (isGone(status.error)) {
    body = (
      <Panel>
        <p role="alert">{t('error.NOT_FOUND')}</p>
        <NewCheckLinks />
      </Panel>
    );
  } else if (isPermanent(status.error)) {
    body = (
      <Panel>
        <p role="alert">{t((status.error as ApiError).messageKey)}</p>
        <p className="mt-1">{t('progress.problemHelp')}</p>
        <NewCheckLinks />
      </Panel>
    );
  } else {
    const err = status.error instanceof ApiError ? status.error : status.error ? new ApiError('network', 'error.NETWORK') : null;
    const stopped = err !== null && failures.current >= timing.maxConsecutiveErrors;
    body = (
      <>
        <p className="mb-4 text-muted">{t('progress.intro')}</p>
        <ProcessingTimeline status={current?.status} stageIndex={current?.stageIndex} stillWorking={stillWorking} />
        {err ? (
          <div role="alert" className="mt-4 rounded-xl border-2 border-[#B7791F] bg-[#FFF8E6] p-4">
            <p>{t(err.messageKey)}</p>
            {stopped ? (
              <>
                <p className="mt-1">{t('progress.stopped')}</p>
                <button type="button" onClick={() => void status.refetch()} disabled={status.isFetching} className={`mt-3 ${quietButton}`}>
                  {t('progress.checkAgain')}
                </button>
              </>
            ) : (
              <p className="mt-1">{err.retryAfterSeconds ? t('progress.waitSeconds', { seconds: err.retryAfterSeconds }) : t('progress.connectionTrouble')}</p>
            )}
          </div>
        ) : null}
        {privacy}
      </>
    );
  }

  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title" className="mb-4 text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">
        {t('page.result')}
      </h1>
      {body}
    </section>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-hairline bg-surface p-4">{children}</div>;
}

function NewCheckLinks() {
  const { t } = useTranslation();
  return (
    <div className="mt-4 flex flex-wrap gap-3">
      <Link to="/check" className={linkButton}>
        {t('progress.startNew')}
      </Link>
      <Link to="/" className={quietButton}>
        {t('progress.home')}
      </Link>
    </div>
  );
}

/** Loaded once the status is COMPLETE: the full resource, then the result view. */
function ResultReady({ id }: { id: string }) {
  const { t } = useTranslation();
  const api = verificationApi(useApiClient());
  const verification = useQuery({ queryKey: resultKey(id), queryFn: ({ signal }) => api.verification(id, { signal }), retry: false, refetchOnWindowFocus: false, staleTime: Infinity });
  if (verification.isPending) {
    return (
      <p role="status" aria-busy="true" className="text-muted">
        {t('progress.loadingResult')}
      </p>
    );
  }
  if (verification.isError) {
    return (
      <Panel>
        <p role="alert">{t(verification.error instanceof ApiError ? verification.error.messageKey : 'error.INTERNAL')}</p>
        {isGone(verification.error) ? (
          <NewCheckLinks />
        ) : (
          <button type="button" onClick={() => void verification.refetch()} className={`mt-3 ${quietButton}`}>
            {t('check.tryAgain')}
          </button>
        )}
      </Panel>
    );
  }
  const v = verification.data;
  // The status said COMPLETE; a resource without a result (or not COMPLETE) is a bad response, never a verdict.
  if (v.status !== 'COMPLETE' || !v.result) {
    return (
      <Panel>
        <p role="alert">{t('error.BAD_RESPONSE')}</p>
        <button type="button" onClick={() => void verification.refetch()} className={`mt-3 ${quietButton}`}>
          {t('check.tryAgain')}
        </button>
      </Panel>
    );
  }
  return <ResultView verification={v} result={v.result} />;
}

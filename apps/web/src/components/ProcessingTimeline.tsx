// Four-step timeline for a running check (FRONTEND 4.3, J-3). Steps come only from the backend status: the upload
// is already done when this page opens, and stages 1-3 are the worker's OCR_RUNNING, EXTRACTING and VERIFYING.
// No percentage or time estimate is shown, because the backend reports neither.
import { Check, Circle, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const STEPS = ['progress.upload', 'status.OCR_RUNNING', 'status.EXTRACTING', 'status.VERIFYING'] as const;

type StepState = 'done' | 'current' | 'pending';

/** Step states for a backend stage index (QUEUED 0 ... VERIFYING 3); undefined before the first status arrives. */
export function stepStates(stageIndex: number | undefined): StepState[] {
  return STEPS.map((_, i) => (i === 0 ? 'done' : stageIndex === undefined || stageIndex < i ? 'pending' : stageIndex === i ? 'current' : 'done'));
}

export function ProcessingTimeline({ status, stageIndex, stillWorking }: { status: string | undefined; stageIndex: number | undefined; stillWorking: boolean }) {
  const { t } = useTranslation();
  const states = stepStates(stageIndex);
  const currentKey = status ? `status.${status}` : 'progress.checking';
  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <ol aria-label={t('progress.stepsLabel')} className="space-y-3">
        {STEPS.map((key, i) => {
          const state = states[i]!;
          const Icon = state === 'done' ? Check : state === 'current' ? LoaderCircle : Circle;
          return (
            <li key={key} data-state={state} aria-current={state === 'current' ? 'step' : undefined} className={`flex items-center gap-3 ${state === 'pending' ? 'text-muted' : ''}`}>
              <Icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${state === 'current' ? 'motion-safe:animate-spin' : ''}`} />
              <span className={state === 'current' ? 'font-semibold' : ''}>{t(key)}</span>
              <span className="sr-only">({t(`progress.step${state === 'done' ? 'Done' : state === 'current' ? 'Current' : 'Pending'}`)})</span>
            </li>
          );
        })}
      </ol>
      <p role="status" aria-live="polite" className="mt-4 min-h-6 text-sm">
        {t('progress.current', { step: t(currentKey) })}
        {stillWorking ? ` ${t('status.stillWorking')}` : ''}
      </p>
    </div>
  );
}

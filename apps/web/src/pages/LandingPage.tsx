// Landing `/` (FRONTEND 4.1, journey J-1): promise, primary action, three steps, what the tool will never do, and a
// clearly labelled example card. Uses no server data itself, so it works when the backend is unreachable.
import { CircleCheck, FileSearch, ListChecks, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { VERDICT_STYLES } from '../lib/verdict.js';

const STEPS = [
  { n: 1, icon: Upload, title: 'landing.step1Title', body: 'landing.step1Body' },
  { n: 2, icon: FileSearch, title: 'landing.step2Title', body: 'landing.step2Body' },
  { n: 3, icon: ListChecks, title: 'landing.step3Title', body: 'landing.step3Body' },
] as const;
const NEVER = [1, 2, 3, 4] as const;

export function LandingPage() {
  const { t } = useTranslation();
  const m = VERDICT_STYLES.MATCH;
  return (
    <div className="space-y-10">
      <section aria-labelledby="page-title" className="space-y-5">
        <h1 id="page-title" className="text-[28px] font-bold leading-9 md:text-4xl md:leading-[44px]">{t('app.promise')}</h1>
        <Link
          to="/check"
          className="inline-flex min-h-12 items-center justify-center rounded-lg bg-primary px-6 text-base font-semibold text-white hover:opacity-90"
        >
          {t('shell.checkCircular')}
        </Link>
        <p>
          <Link to="/check#try-sample" className="inline-flex min-h-11 items-center text-primary underline">
            {t('landing.trySample')}
          </Link>
        </p>
      </section>

      <section aria-labelledby="how-title">
        <h2 id="how-title" className="text-[22px] font-semibold leading-[30px]">{t('landing.howTitle')}</h2>
        <ol className="mt-4 grid gap-3 md:grid-cols-3">
          {STEPS.map(({ n, icon: Icon, title, body }) => (
            <li key={n} className="rounded-xl border border-hairline bg-surface p-4">
              <p className="flex items-center gap-2 font-semibold">
                <Icon aria-hidden="true" className="size-5 text-primary" />
                <span>
                  <span className="sr-only">{n}. </span>
                  {t(title)}
                </span>
              </p>
              <p className="mt-2 text-sm text-muted">{t(body)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="never-title" className="rounded-xl border border-hairline bg-surface p-4">
        <h2 id="never-title" className="text-[22px] font-semibold leading-[30px]">{t('landing.neverTitle')}</h2>
        <ul className="mt-3 space-y-3">
          {NEVER.map((i) => (
            <li key={i}>
              <p className="font-semibold">{t(`landing.never${i}Title`)}</p>
              <p className="text-sm text-muted">{t(`landing.never${i}Body`)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="example-title">
        <h2 id="example-title" className="text-[22px] font-semibold leading-[30px]">{t('landing.exampleTitle')}</h2>
        <figure className="mt-3 rounded-xl border border-hairline bg-surface p-4" aria-describedby="example-note">
          <p className="inline-block rounded-full border border-border px-3 py-0.5 text-sm font-semibold">{t('landing.exampleLabel')}</p>
          <div className="mt-3 rounded-lg border-2 p-3" style={{ color: m.text, background: m.background, borderColor: m.border, borderStyle: m.borderPattern }}>
            <p className="flex items-center gap-2 text-lg font-bold">
              <CircleCheck aria-hidden="true" className="size-5" />
              {t('verdict.MATCH.title')}
            </p>
            <p className="mt-1 text-sm">{t('verdict.MATCH.meaning')}</p>
          </div>
          <figcaption id="example-note" className="mt-2 text-sm text-muted">{t('landing.exampleNote')}</figcaption>
        </figure>
      </section>
    </div>
  );
}

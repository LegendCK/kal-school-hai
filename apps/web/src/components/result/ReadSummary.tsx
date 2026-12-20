// "What we read from your document" (FRONTEND 4.3 item 3). Values are shown as read, with their quote and reading
// confidence; an unread field is "not found in your document" and an ambiguous one shows no value at all. Only a
// MATCH may say the values agree with an official order; every other verdict says none of them is confirmed.
import { ExtractedDocument } from '@ksh/shared';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { fieldLabel, fieldValueLabel } from '../../lib/format.js';

const Extraction = z.object({ fields: ExtractedDocument }).loose();

interface FieldLike {
  status: 'FOUND' | 'AMBIGUOUS' | 'ABSENT';
  value: unknown;
  quote: string | null;
  ocrConfidence: number | null;
}

function FieldRow({ name, field }: { name: string; field: FieldLike }) {
  const { t } = useTranslation();
  const label = fieldLabel(t, name);
  if (!label) return null;
  return (
    <div className="border-t border-hairline py-2 first:border-t-0" data-field={name} data-status={field.status}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd>
        {field.status === 'FOUND' ? (
          <>
            <span className="font-semibold">{fieldValueLabel(t, name, field.value)}</span>
            {field.quote ? <q className="mt-1 block text-sm text-muted">{t('result.quote', { text: field.quote })}</q> : null}
            <span className="mt-1 block text-xs text-muted">{field.ocrConfidence === null ? t('result.notScored') : t('result.confidence', { value: Math.round(field.ocrConfidence) })}</span>
          </>
        ) : (
          <span className="italic">{field.status === 'AMBIGUOUS' ? t('result.ambiguous') : t('result.notFoundInDocument')}</span>
        )}
      </dd>
    </div>
  );
}

export function ReadSummary({ extraction, confirmed }: { extraction: unknown; confirmed: boolean }) {
  const { t } = useTranslation();
  const parsed = Extraction.safeParse(extraction);
  return (
    <section aria-labelledby="read-title" className="rounded-xl border border-hairline bg-surface p-4">
      <h2 id="read-title" className="text-lg font-semibold">
        {t('result.readTitle')}
      </h2>
      {!parsed.success ? (
        <p className="mt-2 text-muted">{t('result.readUnavailable')}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">{confirmed ? t('result.readNoteMatch') : t('result.readNoteUnconfirmed')}</p>
          <dl className="mt-2">
            {(['issuerAuthority', 'orderNumber', 'issueDate', 'districtMentioned'] as const).map((k) => (
              <FieldRow key={k} name={k} field={parsed.data.fields[k]} />
            ))}
          </dl>
          {parsed.data.fields.instructions.map((ins, i) => (
            <div key={i} className="mt-3">
              {parsed.data.fields.instructions.length > 1 ? <h3 className="font-semibold">{t('result.instructionN', { n: i + 1 })}</h3> : null}
              <dl>
                {(Object.keys(ins) as (keyof typeof ins)[]).map((k) => (
                  <FieldRow key={k} name={k} field={ins[k]} />
                ))}
              </dl>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

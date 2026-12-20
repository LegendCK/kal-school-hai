// Display formatting for result and order values (FRONTEND 12 display rules). Every formatter takes `unknown` and
// returns null for a value it cannot show, so a malformed field is shown as "could not be shown", never guessed.
import { AUTHORITIES, DISTRICTS } from '@ksh/shared';
import type { TFunction } from 'i18next';
import type { OrderPublic } from '../api/schemas.js';
import { currentLang, dateLocale } from './locale.js';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

/** `YYYY-MM-DD` as "21 Dec 2026" (a calendar date, not an instant; formatted in UTC so it never shifts a day). */
export function formatDate(v: unknown, locale = dateLocale()): string | null {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

/** An ISO instant as "19 Dec 2026" (or with the time) in India time, whatever the device's time zone. */
export function formatInstant(v: unknown, withTime = false, locale = dateLocale()): string | null {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}) }).format(d);
}

export function districtLabel(t: TFunction, v: unknown): string | null {
  if (v === 'OTHER') return t('result.otherDistrict');
  return typeof v === 'string' && v in DISTRICTS ? DISTRICTS[v as keyof typeof DISTRICTS][currentLang() === 'hi' ? 'nameHi' : 'nameEn'] : null;
}

export function classLabel(t: TFunction, v: unknown): string | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 12) return null;
  return v === 0 ? t('check.classPrePrimary') : t('check.classN', { n: v });
}

export function classRangeLabel(t: TFunction, v: unknown): string | null {
  if (!isObj(v)) return null;
  const lo = classLabel(t, v.lo);
  const hi = classLabel(t, v.hi);
  if (!lo || !hi || (v.lo as number) > (v.hi as number)) return null;
  return v.lo === v.hi ? lo : t('order.classRange', { from: lo, to: hi });
}

const CATEGORIES = ['GOVERNMENT', 'AIDED', 'PRIVATE_RECOGNISED', 'NOT_SURE'];

export function schoolTypeLabel(t: TFunction, v: unknown): string | null {
  return typeof v === 'string' && CATEGORIES.includes(v) ? t(`check.schoolType.${v}.label`) : null;
}

export function schoolCategoriesLabel(t: TFunction, v: unknown): string | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  if (v.length === 1 && v[0] === 'ALL') return t('order.allSchoolTypes');
  const labels = v.map((c) => schoolTypeLabel(t, c));
  return labels.every((l) => l !== null) ? labels.join(', ') : null;
}

export function authorityLabel(v: unknown): string | null {
  return typeof v === 'string' && v in AUTHORITIES ? AUTHORITIES[v as keyof typeof AUTHORITIES][currentLang() === 'hi' ? 'nameHi' : 'nameEn'] : null;
}

const INSTRUCTIONS = ['CLOSED', 'REVISED_TIMING', 'ONLINE_PERMITTED', 'OTHER'];
export function instructionLabel(t: TFunction, v: unknown): string | null {
  return typeof v === 'string' && INSTRUCTIONS.includes(v) ? t(`order.instructionType.${v}`) : null;
}

const OPS = ['AFTER', 'AT_OR_AFTER', 'AT', 'BEFORE', 'AT_OR_BEFORE'];
const isTime = (v: unknown): v is { op: string; time: string } => isObj(v) && typeof v.op === 'string' && OPS.includes(v.op) && typeof v.time === 'string' && TIME_RE.test(v.time);

/** A time constraint with its operator words: AFTER 09:30 is "classes begin after 09:30", never "at 09:30". */
export function timeLabel(t: TFunction, which: 'start' | 'end', v: unknown): string | null {
  return isTime(v) ? t(`order.${which}.${v.op}`, { time: v.time }) : null;
}

/** Start and end together: AT 10:00 and AT 14:00 read "10:00 to 14:00"; a missing end shows nothing for it. */
export function timingLabel(t: TFunction, start: unknown, end: unknown): string | null {
  if (isTime(start) && isTime(end) && start.op === 'AT' && end.op === 'AT') return t('order.between', { start: start.time, end: end.time });
  const parts = [start ? timeLabel(t, 'start', start) : null, end ? timeLabel(t, 'end', end) : null].filter((p): p is string => p !== null);
  return parts.length ? parts.join('; ') : null;
}

/** A value of a compared field (FieldDiff.uploadedValue / officialValue), by field. Null value: "not stated". */
export function fieldValueLabel(t: TFunction, field: string, v: unknown): string {
  if (v === null || v === undefined) return t('result.notStated');
  let out: string | null = null;
  switch (field) {
    case 'issueDate':
    case 'effectiveFrom':
    case 'effectiveTo':
      out = formatDate(v);
      break;
    case 'orderNumber':
      out = typeof v === 'string' && v.trim() ? v : null;
      break;
    case 'issuerAuthority':
      out = authorityLabel(v);
      break;
    case 'districtMentioned':
      out = districtLabel(t, v);
      break;
    case 'instructionType':
      out = instructionLabel(t, v);
      break;
    case 'classRange':
      out = classRangeLabel(t, v);
      break;
    case 'schoolCategories':
      out = schoolCategoriesLabel(t, v);
      break;
    case 'schoolStart':
      out = timeLabel(t, 'start', v);
      break;
    case 'schoolEnd':
      out = timeLabel(t, 'end', v);
      break;
  }
  return out ?? t('result.unknownValue');
}

const FIELDS = ['issueDate', 'orderNumber', 'issuerAuthority', 'districtMentioned', 'instructionType', 'classRange', 'schoolCategories', 'effectiveFrom', 'effectiveTo', 'schoolStart', 'schoolEnd'];
/** The label of a field name, or null for a name this page does not know (it is then not shown). */
export function fieldLabel(t: TFunction, field: unknown): string | null {
  return typeof field === 'string' && FIELDS.includes(field) ? t(`result.field.${field}`) : null;
}

/** Today's calendar date in India time. */
export const istToday = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** The last stated end date when every clause states one and all of them are before today; otherwise null. */
export function endedOn(order: OrderPublic, today: string): string | null {
  const ends = order.clauses.map((c) => (c.effectiveToStatus === 'STATED' ? c.effectiveTo : null));
  if (!ends.length || ends.some((e) => !e)) return null;
  const last = (ends as string[]).sort().at(-1)!;
  return last < today ? last : null;
}


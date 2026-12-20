// Verdict presentation (FRONTEND_SPECIFICATION 1, 8.1, 10.2-10.3). A verdict is always shown by icon + text + border
// pattern, never by colour alone. MATCH is the only green; UNVERIFIED and REVIEW_REQUIRED are neutral and uncertain.
import type { Verdict } from '@ksh/shared';

export type BorderPattern = 'solid' | 'double' | 'dashed' | 'dotted';
/** lucide-react icon names; the icon is decorative and always paired with the verdict title. */
export type VerdictIcon = 'check-circle' | 'split' | 'replace' | 'circle-help' | 'eye' | 'map-pin';

export interface VerdictStyle {
  text: string;
  background: string;
  border: string;
  borderPattern: BorderPattern;
  icon: VerdictIcon;
  /** Uncertain outcomes must carry the "does not mean false / check the original" sentence (10.3). */
  uncertain: boolean;
}

export const VERDICT_STYLES: { readonly [V in Verdict]: VerdictStyle } = {
  MATCH: { text: '#14532D', background: '#E6F4EA', border: '#2F855A', borderPattern: 'solid', icon: 'check-circle', uncertain: false },
  CONFLICT: { text: '#7F1D1D', background: '#FDECEC', border: '#C53030', borderPattern: 'double', icon: 'split', uncertain: false },
  SUPERSEDED: { text: '#7A4B00', background: '#FFF4DB', border: '#B7791F', borderPattern: 'dashed', icon: 'replace', uncertain: false },
  UNVERIFIED: { text: '#1A202C', background: '#EDF2F7', border: '#718096', borderPattern: 'dotted', icon: 'circle-help', uncertain: true },
  REVIEW_REQUIRED: { text: '#44337A', background: '#F1ECFB', border: '#6B46C1', borderPattern: 'dotted', icon: 'eye', uncertain: true },
  NOT_APPLICABLE: { text: '#1A365D', background: '#E8F1F8', border: '#2B6CB0', borderPattern: 'solid', icon: 'map-pin', uncertain: false },
};

/** Locale keys for a verdict banner: title, meaning and what it does not mean. */
export function verdictCopyKeys(v: Verdict) {
  return { title: `verdict.${v}.title`, meaning: `verdict.${v}.meaning`, notMeaning: `verdict.${v}.notMeaning` } as const;
}

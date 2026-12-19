import { z } from 'zod';

/**
 * Registry of known issuing authorities. No precedence ranking is stored here:
 * precedence exists only through curator-recorded relations (BACKEND 6.5).
 */
export const AUTHORITY_IDS = [
  'DM_LUCKNOW',
  'BSA_LUCKNOW',
  'DIOS_LUCKNOW',
  'UP_BASIC_EDUCATION_DEPT',
  'UP_GOVT',
] as const;
export const AuthorityId = z.enum(AUTHORITY_IDS);
export type AuthorityId = z.infer<typeof AuthorityId>;

export interface AuthorityInfo {
  id: AuthorityId;
  nameEn: string;
  nameHi: string;
  districtCode: 'UP-LKO' | null;
}

export const AUTHORITIES: Record<AuthorityId, AuthorityInfo> = {
  DM_LUCKNOW: { id: 'DM_LUCKNOW', nameEn: 'District Magistrate, Lucknow', nameHi: 'जिलाधिकारी, लखनऊ', districtCode: 'UP-LKO' },
  BSA_LUCKNOW: { id: 'BSA_LUCKNOW', nameEn: 'Basic Education Officer, Lucknow', nameHi: 'बेसिक शिक्षा अधिकारी, लखनऊ', districtCode: 'UP-LKO' },
  DIOS_LUCKNOW: { id: 'DIOS_LUCKNOW', nameEn: 'District Inspector of Schools, Lucknow', nameHi: 'जिला विद्यालय निरीक्षक, लखनऊ', districtCode: 'UP-LKO' },
  UP_BASIC_EDUCATION_DEPT: { id: 'UP_BASIC_EDUCATION_DEPT', nameEn: 'Basic Education Department, Uttar Pradesh', nameHi: 'बेसिक शिक्षा विभाग, उत्तर प्रदेश', districtCode: null },
  UP_GOVT: { id: 'UP_GOVT', nameEn: 'Government of Uttar Pradesh', nameHi: 'उत्तर प्रदेश शासन', districtCode: null },
};

export function isKnownAuthority(id: unknown): id is AuthorityId {
  return typeof id === 'string' && (AUTHORITY_IDS as readonly string[]).includes(id);
}

export const DISTRICTS = {
  'UP-LKO': { code: 'UP-LKO', nameEn: 'Lucknow', nameHi: 'लखनऊ' },
} as const;

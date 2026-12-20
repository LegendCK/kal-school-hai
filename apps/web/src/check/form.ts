// The check form (FRONTEND 4.2): class, school type and date, validated with zod into the API's `query`.
// A small resolver adapts zod to react-hook-form (no extra dependency); error values are locale keys.
import { addDays, istDate, USER_SCHOOL_CATEGORIES, type Query } from '@ksh/shared';
import type { FieldErrors, Resolver } from 'react-hook-form';
import { z } from 'zod';

export interface CheckFormValues {
  classLevel: string;
  schoolCategory: string;
  targetDate: string;
}

/** Today, its ±30-day window and tomorrow, as India dates (the API checks the same window, API 3.3). */
export function dateWindow(now: Date = new Date()) {
  const today = istDate(now);
  return { today, tomorrow: addDays(today, 1), min: addDays(today, -30), max: addDays(today, 30) };
}

export function checkFormSchema(now: Date = new Date()) {
  const w = dateWindow(now);
  return z.object({
    classLevel: z
      .string({ error: 'check.formErrors.class' })
      .regex(/^(?:[0-9]|1[0-2])$/, { error: 'check.formErrors.class' })
      .transform(Number),
    schoolCategory: z.enum(USER_SCHOOL_CATEGORIES, { error: 'check.formErrors.schoolType' }),
    targetDate: z
      .string({ error: 'check.formErrors.date' })
      .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'check.formErrors.date' })
      .refine((d) => d >= w.min && d <= w.max, { error: 'check.formErrors.dateRange' }),
  });
}

export type CheckFormOutput = Omit<Query, 'districtCode'>;

export function checkFormResolver(now: () => Date = () => new Date()): Resolver<CheckFormValues, unknown, CheckFormOutput> {
  return async (values) => {
    const r = checkFormSchema(now()).safeParse(values);
    if (r.success) return { values: r.data, errors: {} };
    const errors: Record<string, { type: string; message: string }> = {};
    for (const issue of r.error.issues) {
      const key = String(issue.path[0]);
      errors[key] ??= { type: issue.code, message: issue.message };
    }
    return { values: {}, errors: errors as FieldErrors<CheckFormValues> };
  };
}

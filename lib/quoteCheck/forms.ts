// The owner's forms on Quote check, checked before anything is saved (the database checks them again:
// 20261225000001_quote_check.sql). Pure.
import { z } from 'zod';
import { issuesMessage, numberField, optionalNumberField, optionalTextField, percentField } from '@/lib/admin/forms';

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const check = <T>(r: { success: true; data: T } | { success: false; error: z.ZodError }): Checked<T> => (r.success ? { ok: true, value: r.data } : { ok: false, error: issuesMessage(r.error) });

const settings = z.object({
  crew_hourly: numberField('The crew cost an hour', { min: 1, max: 500 }),
  keep_share: percentField('The share left after job costs', { min: 0, max: 95 }),
  rim_height_ft: numberField('The rim joist height', { min: 0.25, max: 10 }),
  drive_minutes: numberField('The drive', { min: 0, max: 300, integer: true }),
});
export const validateSettings = (raw: Record<string, string>) => check(settings.safeParse(raw));

const size = z.object({
  size: numberField('The size', { min: 0, max: 50_000 }),
  unit: z.enum(['sqft', 'lnft'], { error: 'Pick square feet or linear feet' }),
  added_r: optionalNumberField('The R-value', { min: 1, max: 100 }),
  inches: optionalNumberField('The inches', { min: 0.5, max: 30 }),
});
export const validateSize = (raw: Record<string, string>) => check(size.safeParse(raw));

const review = z.object({
  note: optionalTextField('The note', 2000),
  left_out: z.enum(['true', 'false']).transform((v) => v === 'true'),
  reason: optionalTextField('The reason', 300),
});
export function validateReview(raw: Record<string, string>): Checked<z.output<typeof review>> {
  const r = check(review.safeParse(raw));
  if (r.ok && r.value.left_out && !r.value.reason) return { ok: false, error: 'Type why this quote is left out.' };
  return r.ok ? { ok: true, value: { ...r.value, reason: r.value.left_out ? r.value.reason : null } } : r;
}

// The numbers behind the check that nobody has confirmed yet: Koala's starting guesses in Pricing, and
// Quote check's own. Listed right by the totals, because the result is only as good as they are. Pure.
import { isPlaceholder } from '@/lib/admin/forms';
import type { Coefficient } from '@/lib/pricing';
import { num, usd } from '@/lib/format';
import type { QuoteCheckSettings } from './types';

/** The Pricing settings a job cost is made of. Overhead, margin and the minimum job price are not. */
export const COST_SETTINGS: Record<string, string> = {
  vehicle_cost_per_trip: 'Vehicle cost per trip',
  disposal_cost_per_sqft: 'Disposal cost per sq ft',
  productive_hours_per_day: 'Working hours in a day',
};
const TIME_KINDS: ReadonlyArray<Coefficient['kind']> = ['labor_hrs_per_unit', 'setup_hours', 'waste_factor', 'drive_time_factor'];

export function startingGuesses(x: {
  settings: ReadonlyArray<{ key: string; description: string | null }>;
  /** Names of the materials Pricing marks as needing the owner. */
  materials: readonly string[];
  coefficients: readonly Coefficient[];
  own: QuoteCheckSettings;
  /** The owner has saved Quote check's settings at least once. */
  ownSaved: boolean;
}): string[] {
  const out: string[] = [];
  for (const s of x.settings) if (COST_SETTINGS[s.key] && isPlaceholder(s.description)) out.push(`${COST_SETTINGS[s.key]} on Pricing.`);
  if (x.materials.length) out.push(`The price of ${x.materials.join(', ')} on Pricing.`);
  const times = x.coefficients.filter((c) => TIME_KINDS.includes(c.kind));
  const started = times.filter((c) => !c.sampleSize).length;
  if (started) out.push(`How long work takes, setup time and waste: ${started === times.length ? 'all' : `${num(started)} of ${num(times.length)}`} are Koala’s starting numbers, not measured on your finished jobs yet.`);
  if (!x.ownSaved) out.push(`Quote check’s own numbers: ${usd(x.own.crewHourly)} an hour for the crew, a ${num(x.own.driveMinutes)} minutes drive each way and a rim joist ${num(x.own.rimHeightFt, 2)} ft high.`);
  return out;
}

// How far the check can be trusted, in plain words, said the same on the page, on paper and in the
// download: what is not in the figures, what every job is taken to be, and the numbers nobody has
// confirmed yet (Koala's starting guesses in Pricing, and Quote check's own). Pure.
import { isPlaceholder } from '@/lib/admin/forms';
import type { Coefficient } from '@/lib/pricing';
import { num, usd } from '@/lib/format';
import { ACCESS } from './cost';
import { DEFAULT_SETTINGS, type QuoteCheckSettings } from './types';

export const OVERHEAD_NOTE = 'Overhead is not included, so what is left still has to pay for rent, office, insurance and advertising.';
export const ALWAYS_TRUE: readonly string[] = [
  'Every quote is checked with today’s costs in Koala, not the costs on the day it was written.',
  'These are the whole business’s quotes. ServiceMinder does not tell Koala who wrote each one.',
  'Nothing here changes a price in ServiceMinder or in Koala.',
];

/** What the check takes every job to be, because a quote does not say it, with the numbers in use. */
export function assumptions(own: QuoteCheckSettings, coefficients: readonly Coefficient[], people: number): string[] {
  const access = (level: string) => coefficients.find((c) => c.kind === 'access_mult' && c.accessLevel === level)?.value ?? 1;
  const more = Math.round((access(ACCESS) / access('easy') - 1) * 100);
  const longer = Math.round(((coefficients.find((c) => c.kind === 'drive_time_factor')?.value ?? 1) - 1) * 100);
  return [
    `The crew costs ${usd(own.crewHourly, !Number.isInteger(own.crewHourly))} an hour for each person, working or driving.`,
    `Every job has a ${num(own.driveMinutes)} minute drive each way, because a quote does not say how far the house is.`,
    `Each job is done by a crew of ${num(people)}, and everyone drives there and back each day.`,
    ...(longer > 0 ? [`Koala adds ${num(longer)} percent to the drive time.`] : []),
    `A rim joist is taken as ${num(own.rimHeightFt, 2)} ft high, because a quote gives only its length.`,
    `Every job is taken as moderately hard to reach, because a quote does not say.${more > 0 ? ` That is ${num(more)} percent more crew time than an easy one.` : ''}`,
  ];
}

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
}): string[] {
  const out: string[] = [];
  for (const s of x.settings) if (COST_SETTINGS[s.key] && isPlaceholder(s.description)) out.push(`${COST_SETTINGS[s.key]} on Pricing.`);
  if (x.materials.length) out.push(`The price of ${x.materials.join(', ')} on Pricing.`);
  const times = x.coefficients.filter((c) => TIME_KINDS.includes(c.kind));
  const started = times.filter((c) => !c.sampleSize).length;
  if (started) out.push(`How long work takes, setup time, waste and the time added to a drive: ${started === times.length ? 'all' : `${num(started)} of ${num(times.length)}`} are Koala’s starting numbers, not measured on your finished jobs yet.`);
  // Each by itself. The crew's cost and the share are the owner's own rule, not a guess of Koala's.
  if (x.own.driveMinutes === DEFAULT_SETTINGS.driveMinutes) out.push(`The ${num(x.own.driveMinutes)} minute drive each way, in the numbers for this check.`);
  if (x.own.rimHeightFt === DEFAULT_SETTINGS.rimHeightFt) out.push(`The rim joist ${num(x.own.rimHeightFt, 2)} ft high, in the numbers for this check.`);
  return out;
}

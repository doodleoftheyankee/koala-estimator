// Made-up jobs for the garage screen's tests: one description of a job gives both what the database's
// function gives the TV and what the crew app's own view gives a phone, so a test can hold the two together.
import { nyOffsetMinutes } from '@/lib/jobs/dates';
import { crewBookedViewRowSchema, type CrewBookedViewRow } from '@/lib/jobs/crewBooked';
import type { GarageData, GarageJob } from './wire';

/** An instant by New York's wall clock: at('2026-12-24', '09:00'). */
export function at(day: string, hm: string): string {
  const asUtc = Date.parse(`${day}T${hm}:00Z`);
  return new Date(asUtc - nyOffsetMinutes(new Date(asUtc + 5 * 3_600_000)) * 60_000).toISOString();
}

export interface JobSketch {
  n: number;
  status?: GarageJob['status'];
  /** Each booking: its days, its crew, and its start's time. */
  visits?: Array<{ days: string[]; crew?: string | null; at?: string; timeframe?: string | null; street?: string; parts?: string[] }>;
  /** A signed quote with no booking: its start and days. */
  signed?: { start: string | null; days?: number; crew?: string | null };
  started?: string | null;
  completed?: string | null;
  name?: string | null;
  over?: Partial<GarageJob>;
}

const key = (n: number) => n.toString(16).padStart(12, '0');

export function garageJob(s: JobSketch): GarageJob {
  const visits = (s.visits ?? []).map((v) => ({
    days: v.days,
    starts_at: at(v.days[0]!, v.at ?? '09:00'),
    timeframe: v.timeframe ?? null,
    street: v.street ?? `${s.n} Sample Ct`,
    town: 'Testville',
    crew: v.crew === undefined ? 'Crew A' : v.crew,
    parts: v.parts ?? ['Fiberglass'],
  }));
  const days = [...new Set(visits.flatMap((v) => v.days))].sort();
  return {
    key: key(s.n),
    kind: s.signed ? 'signed' : 'booked',
    booked: visits.length > 0,
    status: s.status ?? 'scheduled',
    scheduled_start: days[0] ?? s.signed?.start ?? null,
    scheduled_days: days.length || (s.signed?.days ?? 1),
    started_at: s.started ?? null,
    completed_at: s.completed ?? null,
    last_name: s.name === undefined ? `Sample${s.n}` : s.name,
    street: visits[0]?.street ?? `${s.n} Sample Ct`,
    town: 'Testville',
    crew: visits[0] ? visits[0].crew : s.signed?.crew === undefined ? 'Crew A' : s.signed.crew,
    job_types: s.signed ? ['attic'] : [],
    products: s.signed ? ['cellulose'] : [],
    work: [],
    materials: [],
    visits,
    ...s.over,
  };
}

/** A booked install on no job. */
export function looseJob(n: number, day: string, hm = '10:00'): GarageJob {
  return { ...garageJob({ n, visits: [{ days: [day], at: hm }] }), kind: 'loose' };
}

export const garageData = (jobs: GarageJob[], messages: string[] = []): GarageData => ({ on: true, show: { last_name: true, street: true }, messages, jobs });

/** The same job as crew_booked_job_view gives it to a phone; `crew`: only that crew's own days, as each crew's phone has them. */
export function phoneRow(s: JobSketch, crew?: string): CrewBookedViewRow | null {
  const mine = (s.visits ?? []).filter((v) => !crew || (v.crew === undefined ? 'Crew A' : v.crew) === crew);
  if (!mine.length) return null;
  const days = [...new Set(mine.flatMap((v) => v.days))].sort();
  return crewBookedViewRowSchema.parse({
    job_id: `00000000-0000-4000-8000-${key(s.n)}`,
    status: s.status ?? 'scheduled',
    scheduled_start: days[0],
    scheduled_days: days.length,
    started_at: s.started ?? null,
    completed_at: s.completed ?? null,
    signed: false,
    booking_days: days,
    starts_at: at(mine[0]!.days[0]!, mine[0]!.at ?? '09:00'),
    timeframe: null,
    service: 'Retrofit',
    customer_name: `Pat Sample${s.n}`,
    street: `${s.n} Sample Ct`,
    city: 'Testville',
    crew_parts: ['Fiberglass'],
    bookings: mine.map((v) => ({ days: v.days, starts_at: at(v.days[0]!, v.at ?? '09:00'), street: `${s.n} Sample Ct`, crew_parts: ['Fiberglass'] })),
  });
}

export const phoneKey = (jobId: string) => jobId.slice(-12);

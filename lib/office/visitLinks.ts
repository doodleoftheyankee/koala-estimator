// The owner's and the office's Link estimate on a booked estimate visit (the Schedule,
// app/appointments): which Koala estimates to offer for a visit, in what order, and in what words.
// The estimates that match the visit's customer (phone, email, or street and ZIP: the database's
// rule, lib/appointments/matchKeys.ts) come first, saying what matched; then the others, newest
// first. Only estimates not linked to a visit yet are offered (the page reads them). Pure.
import { z } from 'zod';
import { matchedOn } from '@/lib/appointments/matchKeys';
import { uuidField } from '@/lib/admin/forms';
import { businessDate } from '@/lib/format';
import { formatYmd } from '@/lib/jobs/dates';

/** The most estimates one visit's picker lists. */
export const LINK_CHOICES_MAX = 25;
/** How far back the page reads estimates to offer: from this many days before the first visit it shows. */
export const LINK_ESTIMATES_DAYS_BEFORE = 30;

/** An estimate the page read, as the picker needs it. */
export interface LinkableEstimate {
  id: string;
  createdAt: string;
  customerName: string;
  phone: string | null;
  email: string | null;
  street: string | null;
  city: string | null;
  zip: string | null;
}

/** A visit's customer, as the booking gives it. */
export interface VisitCustomer {
  phone: string | null;
  email: string | null;
  street: string | null;
  /** The visit's Address2 (a unit of the street's house). */
  street2?: string | null;
  zip: string | null;
}

export interface EstimateChoice {
  id: string;
  label: string;
  /** What it shares with the visit's customer; empty when nothing. */
  matches: Array<'phone' | 'email' | 'address'>;
}

const MATCH_WORDS = { phone: 'phone', email: 'email', address: 'address' } as const;

/** "same phone and address" */
function matchWords(m: EstimateChoice['matches']): string {
  const w = m.map((k) => MATCH_WORDS[k]);
  return `same ${w.length > 1 ? `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` : w[0]}`;
}

/** "Alex Sample · 12 Example Rd · started Dec 1 · same phone and address" */
export function estimateChoiceLabel(e: LinkableEstimate, matches: EstimateChoice['matches'], today: string): string {
  const day = businessDate(e.createdAt);
  return [
    e.customerName.trim() || 'No name yet',
    e.street?.trim() || null,
    day ? `started ${formatYmd(day, today)}` : null,
    matches.length ? matchWords(matches) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The house weighs most: a phone or an email may be a landlord's (two rentals) or a family's. */
const WEIGHT: Record<EstimateChoice['matches'][number], number> = { address: 3, phone: 1, email: 1 };
const weight = (m: EstimateChoice['matches']) => m.reduce((n, k) => n + WEIGHT[k], 0);

/** The estimates to offer for a visit: matching ones first (the same house first, then most in common, then newest), then the rest newest first. */
export function estimateChoices(visit: VisitCustomer, estimates: readonly LinkableEstimate[], today: string): EstimateChoice[] {
  const scored = estimates.map((e) => ({ e, matches: matchedOn(e, visit) }));
  scored.sort((a, b) => weight(b.matches) - weight(a.matches) || b.e.createdAt.localeCompare(a.e.createdAt) || a.e.id.localeCompare(b.e.id));
  return scored.slice(0, LINK_CHOICES_MAX).map(({ e, matches }) => ({ id: e.id, label: estimateChoiceLabel(e, matches, today), matches }));
}

/**
 * The estimate the picker starts on: the first choice only when it is for the visit's house. A phone
 * or an email alone picks nothing (a landlord's other house, a family's): the office checks the
 * house and picks, and a link to a visit cannot be undone.
 */
export function preselectedEstimate(choices: readonly EstimateChoice[]): string {
  const first = choices[0];
  return first && first.matches.includes('address') ? first.id : '';
}

/** The Link estimate form (link_appointment_estimate). */
export const linkVisitForm = z.object({
  appointment_id: uuidField('Visit'),
  estimate_id: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? null : v.trim()))
    .pipe(z.guid({ error: 'Pick an estimate to link' })),
});

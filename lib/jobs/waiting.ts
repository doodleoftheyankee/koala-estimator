// Signed quotes waiting for their booking, and the booked jobs they may be for (owner and office,
// on Jobs and on a job's page). When installs are scheduled in ServiceMinder, signing makes no job:
// the signed estimate waits until it is on a booked job. Koala puts it there by itself only through
// the estimate's ServiceMinder visit (supabase/migrations/20261205000001_booked_jobs.sql); otherwise
// the office links it. These are the suggestions the office sees ("Possible match"): the booked jobs
// with no quote whose booking has the same ServiceMinder customer as a visit linked to the estimate,
// or the same phone, email or house (street, unit and ZIP) as the estimate's customer. Only a
// suggestion: the office checks the house and taps Link. A job that already has a quote is offered
// when it has more than one booking: a second quote for the house, booked the same week, goes on
// the booking the office makes a job of its own. Pure.
import { matchedOn, type MatchFields } from '@/lib/appointments/matchKeys';
import type { JobStatus } from './status';

/** What a booked job and a signed estimate have in common, in words. */
export type MatchReason = 'serviceminder' | 'phone' | 'email' | 'address';

export const MATCH_REASON_TEXT: Record<MatchReason, string> = {
  serviceminder: 'the same ServiceMinder customer as the estimate visit',
  phone: 'phone',
  email: 'email',
  address: 'address',
};

/** "same ServiceMinder customer as the estimate visit, and same phone and address". */
export function matchText(reasons: readonly MatchReason[]): string {
  const sm = reasons.includes('serviceminder');
  const rest = reasons.filter((r) => r !== 'serviceminder').map((r) => MATCH_REASON_TEXT[r]);
  const same = rest.length ? `same ${rest.length > 1 ? `${rest.slice(0, -1).join(', ')} and ${rest[rest.length - 1]}` : rest[0]}` : '';
  if (sm && same) return `${MATCH_REASON_TEXT.serviceminder}, and ${same}`;
  return sm ? MATCH_REASON_TEXT.serviceminder : same;
}

/** A ServiceMinder customer: the source family ("serviceminder", the download's and the emails' rows alike) and its contact id. */
export function contactKey(source: string, contactId: string | null | undefined): string | null {
  const id = (contactId ?? '').trim();
  return id ? `${source.split('.')[0]}:${id}` : null;
}

/** A signed quote with no booked job yet (or whose job is cancelled for good, or a job signed before installs followed ServiceMinder). */
export interface WaitingQuote {
  quoteId: string;
  estimateId: string;
  version: number;
  customer: string;
  address: string;
  signedAt: string | null;
  signedPrice: number | null;
  signedTier: string | null;
  /** The estimate's customer and property, for the suggestions. */
  match: MatchFields;
  /** The ServiceMinder customers of the visits linked to the estimate (contactKey). */
  visitContacts: string[];
  /** The cancelled job the quote was on, closed for good (ServiceMinder no longer has its booking). */
  cancelledJobId: string | null;
  /**
   * The job Koala made when the quote was signed, before installs followed ServiceMinder (no booking,
   * never started, no actuals): Link puts the quote on the booked install in its place.
   */
  signedJobId: string | null;
}

/**
 * A booked job a waiting quote may be for, as the suggestions read it: one with no quote, or one with
 * a quote already and more than one booking (hasQuote: one of its bookings may be the second quote's,
 * once the office makes it a job of its own; never linked as it is).
 */
export interface OpenBookedJob {
  jobId: string;
  status: JobStatus;
  scheduledStart: string | null;
  customer: string;
  address: string;
  crew: string | null;
  service: string | null;
  /** The booking's phone, email and address. */
  match: MatchFields;
  /** The ServiceMinder customers of its bookings (contactKey). */
  contacts: string[];
  /** It has a signed quote already: the office makes the right booking a job of its own first. */
  hasQuote: boolean;
}

export interface PossibleMatch<T> {
  item: T;
  reasons: MatchReason[];
}

/** Why a booked job may be the quote's: the same ServiceMinder customer as its visit, then the same phone, email or house. */
export function matchReasons(quote: Pick<WaitingQuote, 'match' | 'visitContacts'>, job: Pick<OpenBookedJob, 'match' | 'contacts'>): MatchReason[] {
  const out: MatchReason[] = [];
  if (job.contacts.some((c) => quote.visitContacts.includes(c))) out.push('serviceminder');
  out.push(...matchedOn(quote.match, job.match));
  return out;
}

/** The visit's ServiceMinder customer weighs most, then the house (a phone or an email may be a landlord's or a family's). */
const WEIGHT: Record<MatchReason, number> = { serviceminder: 10, address: 3, phone: 1, email: 1 };
const rank = (reasons: readonly MatchReason[]) => reasons.reduce((n, r) => n + WEIGHT[r], 0);

/**
 * The booked jobs a waiting quote may be for, the likeliest first (then the earliest booked). A
 * completed job with no quote is one (the install done before its visit was linked: the chain leaves
 * it to the office); a cancelled job never.
 */
export function possibleJobs(quote: WaitingQuote, jobs: readonly OpenBookedJob[]): Array<PossibleMatch<OpenBookedJob>> {
  return jobs
    .filter((j) => j.status === 'scheduled' || j.status === 'in_progress' || (j.status === 'completed' && !j.hasQuote))
    .map((j) => ({ item: j, reasons: matchReasons(quote, j) }))
    .filter((m) => m.reasons.length > 0)
    .sort(
      (a, b) =>
        rank(b.reasons) - rank(a.reasons) ||
        Number(a.item.hasQuote) - Number(b.item.hasQuote) ||
        (a.item.scheduledStart ?? '').localeCompare(b.item.scheduledStart ?? '') ||
        a.item.jobId.localeCompare(b.item.jobId),
    );
}

/** The waiting quotes a booked job with no quote may be for, the likeliest first (then the latest signed). */
export function possibleQuotes(job: Pick<OpenBookedJob, 'match' | 'contacts'>, quotes: readonly WaitingQuote[]): Array<PossibleMatch<WaitingQuote>> {
  return quotes
    .map((q) => ({ item: q, reasons: matchReasons(q, job) }))
    .filter((m) => m.reasons.length > 0)
    .sort((a, b) => rank(b.reasons) - rank(a.reasons) || (b.item.signedAt ?? '').localeCompare(a.item.signedAt ?? '') || a.item.quoteId.localeCompare(b.item.quoteId));
}

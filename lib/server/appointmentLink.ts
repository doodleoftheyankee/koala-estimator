// After /api/sync applied an estimate started from a booked visit (EstimateDraft.appointmentId),
// the visit is linked to it (appointments.estimate_id, set only while it is empty) by the
// link_appointment_estimate function, with the signed-in user's client: the function checks the
// caller owns the estimate and is the visit's estimator (or the owner or the office).
//
// The link is a convenience for the office's list, never part of saving the estimate: whatever
// happens here (refused, already linked to another estimate, the function missing on an older
// database, no connection), the sync's answer is the same. Nothing about the visit is written to
// the estimate, its customer, its property or any quote.

import { z } from 'zod';
import { matchKeys, sameCustomer, type MatchFields } from '@/lib/appointments/matchKeys';

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/** Links the visit to the estimate when the draft names one. True when it is linked to this estimate (newly or already). Never throws. */
export async function linkAppointmentEstimate(supabase: RpcClient, appointmentId: string | null | undefined, estimateId: string): Promise<boolean> {
  if (!appointmentId) return false;
  try {
    const { data, error } = await supabase.rpc('link_appointment_estimate', { p_appointment: appointmentId, p_estimate: estimateId });
    if (error) {
      console.warn(`[sync] could not link booked visit ${appointmentId} to estimate ${estimateId}: ${error.message}`);
      return false;
    }
    return data === true;
  } catch (e) {
    console.warn(`[sync] could not link booked visit ${appointmentId} to estimate ${estimateId}: ${(e as Error)?.message ?? String(e)}`);
    return false;
  }
}

// ---------------------------------------------------------------------------
// A new estimate not started from a visit: the one visit it is for, found by the customer
// ---------------------------------------------------------------------------
//
// When a phone first syncs an estimate that names no visit (started from New estimate, not from a
// booked visit), the visit it is for is found by the customer: the one estimate visit still booked,
// with no estimate yet, from 7 days before the estimate was started to 30 days after, at the
// estimate's house (street, Address2 and ZIP), or sharing its phone or email when one of the two has
// no street (lib/appointments/matchKeys.ts sameCustomer: never a visit at another house, as a
// landlord's or a family's; the visit's link is what puts a signed quote on its booked job by itself). None, or two or more: nothing is linked (the office links it on the Schedule). The visits
// are read with the signed-in user's client, so an estimator only ever finds their own visits; the
// link itself goes through link_appointment_estimate, which checks the rights again.

/** How far before and after the estimate was started its visit may be. */
export const AUTO_LINK_DAYS_BEFORE = 7;
export const AUTO_LINK_DAYS_AFTER = 30;
/** More unlinked visits than one person has in that window; a cap on the read. */
export const AUTO_LINK_LIMIT = 300;

const DAY_MS = 86_400_000;

/** The visits' starts_at range for an estimate started at `createdAt` (ISO instants); null for a bad date. */
export function autoLinkWindow(createdAt: string): { from: string; to: string } | null {
  const at = Date.parse(createdAt);
  if (!Number.isFinite(at)) return null;
  return { from: new Date(at - AUTO_LINK_DAYS_BEFORE * DAY_MS).toISOString(), to: new Date(at + AUTO_LINK_DAYS_AFTER * DAY_MS).toISOString() };
}

export interface LinkableVisit extends MatchFields {
  id: string;
}

/** The one visit matching the customer, or null when none or more than one does. */
export function pickVisit(visits: readonly LinkableVisit[], customer: MatchFields): string | null {
  const ids = [...new Set(visits.filter((v) => sameCustomer(v, customer)).map((v) => v.id))];
  return ids.length === 1 ? ids[0]! : null;
}

// The client's own types are deep; only these calls are used (and checked by the tests).
type QueryClient = RpcClient & { from: (table: 'appointments') => unknown };
type VisitTable = { select: (cols: string) => VisitQuery };
interface VisitQuery extends PromiseLike<{ data: unknown; error: { message: string } | null }> {
  eq: (col: string, v: unknown) => VisitQuery;
  is: (col: string, v: null) => VisitQuery;
  gte: (col: string, v: string) => VisitQuery;
  lt: (col: string, v: string) => VisitQuery;
  order: (col: string, opts?: { ascending?: boolean }) => VisitQuery;
  limit: (n: number) => VisitQuery;
}

const visitRows = z.array(
  z.object({
    id: z.guid(),
    phone: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    street: z.string().nullable().optional(),
    street2: z.string().nullable().optional(),
    zip: z.string().nullable().optional(),
  }),
);

/**
 * Links a new estimate to the one visit it matches (see above). The visit's id when linked, else
 * null. Never throws, and never part of the sync's answer.
 */
export async function autoLinkVisit(
  supabase: QueryClient,
  estimate: { id: string; createdAt: string; customer: { phone?: string | null; email?: string | null }; property: { street?: string | null; zip?: string | null } },
): Promise<string | null> {
  const range = autoLinkWindow(estimate.createdAt);
  const customer: MatchFields = { phone: estimate.customer.phone, email: estimate.customer.email, street: estimate.property.street, zip: estimate.property.zip };
  if (!range || matchKeys(customer).length === 0) return null;
  try {
    const { data, error } = await (supabase.from('appointments') as VisitTable)
      .select('id, phone, email, street, street2, zip')
      .eq('kind', 'estimate')
      .eq('status', 'scheduled')
      .is('estimate_id', null)
      .gte('starts_at', range.from)
      .lt('starts_at', range.to)
      .order('starts_at', { ascending: true })
      .limit(AUTO_LINK_LIMIT);
    if (error) {
      console.warn(`[sync] could not look for the booked visit of estimate ${estimate.id}: ${error.message}`);
      return null;
    }
    const rows = visitRows.safeParse(data);
    if (!rows.success) return null;
    const visit = pickVisit(rows.data, customer);
    if (!visit) return null;
    return (await linkAppointmentEstimate(supabase, visit, estimate.id)) ? visit : null;
  } catch (e) {
    console.warn(`[sync] could not look for the booked visit of estimate ${estimate.id}: ${(e as Error)?.message ?? String(e)}`);
    return null;
  }
}

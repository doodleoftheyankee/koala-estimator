// GET /api/crew/jobs: the signed-in crew's jobs for the offline crew app (the owner and the office:
// every crew's; an estimator too, to look only: the database's views decide, 20261224000001). Scheduled and in-progress
// jobs, plus jobs completed in the last 14 days (New York dates), each with its signed scope
// (quantities and hours), its notes for the crew and the actuals entered so far (no cost columns);
// and the owner's always-bring list for the load list (app_settings.load_list, the one setting besides
// blower_door a crew may read). Crews see the customer's prices on their own jobs (the owner's
// decision, Dec 2026), never Koala's own costs, margins or crew pay: no view read here has any.
//
// A job booked in ServiceMinder (crew_booked_job_view) is one card: a signed job carries its
// booking, and a job with no Koala quote yet is built from its booking (its parts are its scope).
// Crews see a job once it has a date or has started (owner decision 6). A phone still running the
// app from before bookings were jobs (no x-koala-crew-app header) gets a booked job's booking in
// its notes (lib/jobs/crewBooked.ts forOlderCrewApp).
//
// What was sold in ServiceMinder (crew_serviceminder_scope_view: the work on the card, and every
// counted line of the proposals on it at the customer's price with each proposal's total; on a job of
// two crews, what the signed-in crew's own bookings bring, as its card has its own days) comes on each
// job (soldScope, soldPrices), and Koala's own signed quote's items and price (crew_signed_quote_view,
// signedQuote). A phone on an app that does not show prices (no x-koala-crew-prices header) gets the
// work on the card as before, no amount; one that does not show the scope (no x-koala-crew-scope
// header) gets it in the notes it shows (lib/jobs/crewScope.ts, lib/jobs/crewPrices.ts). The scope is
// read in job order past Supabase's cap on rows a read (1,000), each job's lines all from one read, so
// a busy crew's card never loses a line (a rebate) its proposal's total counts (readScopeRows). Not being
// able to read them never costs the crew its jobs; a read that fails part way gives no scope, never part.
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recentCutoffIso } from '@/lib/jobs/dates';
import { parseAlwaysBring } from '@/lib/jobs/loadList';
import { CREW_BOOKED_VIEW_COLUMNS, crewBookedViewRowSchema, crewJobsFor, readsBookings, withBookedJobs } from '@/lib/jobs/crewBooked';
import {
  actualDbRowSchema,
  CREW_ACTUAL_COLUMNS,
  CREW_VIEW_COLUMNS,
  crewViewRowSchema,
  groupViewRows,
  toServerActual,
  type ActualDbRow,
  type CrewJobsResponse,
} from '@/lib/jobs/crew';
import { CREW_SIGNED_QUOTE_COLUMNS, crewSignedQuoteRowSchema, readsPrices, withSignedQuote, type CrewSignedQuoteRow } from '@/lib/jobs/crewPrices';
import { CREW_SCOPE_VIEW_COLUMNS, crewScopeRowSchema, readScopeRows, readsSoldScope, withSoldScope, type CrewScopeRow, type ScopeReadStart } from '@/lib/jobs/crewScope';
import { authorize } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const RECENT_DAYS = 14;

export async function GET(request: Request) {
  const { profile, error } = await authorize('crew', 'owner', 'office', 'estimator');
  if (error) return error;
  const supabase = await createClient();

  // crew_job_view only returns jobs of crews the user belongs to (owner/office see all).
  const cutoff = recentCutoffIso(new Date(), RECENT_DAYS);
  const current = `status.in.(scheduled,in_progress),and(status.eq.completed,completed_at.gte."${cutoff}")`;
  const [view, bookedView] = await Promise.all([
    supabase
      .from('crew_job_view')
      .select(CREW_VIEW_COLUMNS)
      .or(current)
      .order('scheduled_start', { ascending: true, nullsFirst: false })
      .order('job_id')
      .order('area_sort')
      .limit(1000),
    // Same visibility as crew_job_view: the crew's own jobs, once they have a date or have started.
    supabase
      .from('crew_booked_job_view')
      .select(CREW_BOOKED_VIEW_COLUMNS)
      .or(current)
      .order('scheduled_start', { ascending: true, nullsFirst: false })
      .order('job_id')
      .limit(1000),
  ]);
  if (view.error) return NextResponse.json({ error: `Could not load jobs: ${view.error.message}` }, { status: 500 });
  if (bookedView.error) return NextResponse.json({ error: `Could not load the booked jobs: ${bookedView.error.message}` }, { status: 500 });
  const rows = z.array(crewViewRowSchema).safeParse(view.data);
  const bookedRows = z.array(crewBookedViewRowSchema).safeParse(bookedView.data);
  if (!rows.success || !bookedRows.success) return NextResponse.json({ error: 'Unexpected job data from the server.' }, { status: 500 });
  // A phone still running the app from before bookings were jobs gets a booking's words in the notes.
  const booked = crewJobsFor(withBookedJobs(groupViewRows(rows.data), bookedRows.data), { readsBookings: readsBookings(request.headers) });
  const ids = booked.map((j) => j.jobId);

  // What was sold in ServiceMinder, at the customer's prices, and Koala's own signed quote (for the app
  // that shows prices). Unreadable: the jobs as they are.
  const prices = readsPrices(request.headers);
  let scopeRows: CrewScopeRow[] = [];
  let signedRows: CrewSignedQuoteRow[] = [];
  if (ids.length) {
    // The scope in job order, read on past Supabase's cap on rows a read, each job's lines from one read
    // (readScopeRows): a busy crew's card never loses a line its proposal's total counts.
    const scopeRead = (start: ScopeReadStart, rows: number) => {
      let q = supabase.from('crew_serviceminder_scope_view').select(CREW_SCOPE_VIEW_COLUMNS, { count: 'exact' }).in('job_id', ids);
      if (start && 'from' in start) q = q.gte('job_id', start.from);
      if (start && 'after' in start) q = q.gt('job_id', start.after);
      return q.order('job_id').order('sort').order('proposal_id').order('line_no').range(0, rows - 1);
    };
    const [sc, sq] = await Promise.all([
      readScopeRows(scopeRead).catch(() => null),
      prices ? supabase.from('crew_signed_quote_view').select(CREW_SIGNED_QUOTE_COLUMNS).in('job_id', ids).limit(1000) : null,
    ]);
    const parsed = sc ? z.array(crewScopeRowSchema).safeParse(sc) : null;
    if (parsed?.success) scopeRows = parsed.data;
    const signed = !sq || sq.error ? null : z.array(crewSignedQuoteRowSchema).safeParse(sq.data);
    if (signed?.success) signedRows = signed.data;
  }
  const jobs = withSignedQuote(withSoldScope(booked, scopeRows, { readsScope: readsSoldScope(request.headers), readsPrices: prices }), signedRows, { readsPrices: prices });

  // crew_actuals_view: the crew's own jobs' rows (verified ones too), never costs.
  let actuals: ActualDbRow[] = [];
  if (ids.length) {
    const res = await supabase.from('crew_actuals_view').select(CREW_ACTUAL_COLUMNS).in('job_id', ids).order('entered_at');
    if (res.error) return NextResponse.json({ error: `Could not load actuals: ${res.error.message}` }, { status: 500 });
    const parsed = z.array(actualDbRowSchema).safeParse(res.data);
    if (!parsed.success) return NextResponse.json({ error: 'Unexpected actuals data from the server.' }, { status: 500 });
    actuals = parsed.data;
  }

  const verified = new Set(actuals.filter((a) => a.verified_at !== null).map((a) => a.job_id));

  // Where each job's roof lookup stands (crew_job_roof_view: never a figure of a lookup, only its
  // stamp), so the phone knows when the roof it keeps for a job is old (lib/offline/crewRoof.ts).
  // Not being able to read it never costs the crew its jobs.
  const roofs = new Map<string, { state: string; stamp: string | null }>();
  if (ids.length) {
    const rv = await supabase.from('crew_job_roof_view').select('job_id, roof_state, stamp').in('job_id', ids).limit(1000);
    const rows = z.array(z.object({ job_id: z.string(), roof_state: z.string(), stamp: z.string().nullable() })).safeParse(rv.error ? [] : rv.data);
    if (rows.success) for (const r of rows.data) roofs.set(r.job_id, { state: r.roof_state, stamp: r.stamp });
  }

  // A crew member on no crew is told so (the empty list then says why). Their own rows only.
  let noCrew = false;
  if (profile.role === 'crew') {
    const mine = await supabase.from('crew_members').select('crew_id').eq('profile_id', profile.userId).limit(1);
    noCrew = !mine.error && Array.isArray(mine.data) && mine.data.length === 0;
  }

  // The always-bring list. Not being able to read it never costs the crew its jobs: the phone keeps
  // the copy it has (alwaysBring left out).
  const setting = await supabase.from('app_settings').select('value').eq('key', 'load_list').maybeSingle();
  const alwaysBring = setting.error ? undefined : parseAlwaysBring(setting.data?.value ?? null);

  const body: CrewJobsResponse = {
    jobs: jobs.map((j) => ({
      ...j,
      actuals: actuals.filter((a) => a.job_id === j.jobId).map(toServerActual),
      verified: verified.has(j.jobId),
      ...(roofs.has(j.jobId) ? { roof: roofs.get(j.jobId)! } : {}),
    })),
    fetchedAt: new Date().toISOString(),
    ...(alwaysBring ? { alwaysBring } : {}),
    ...(noCrew ? { noCrew: true } : {}),
  };
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}

// GET /api/crew/jobs: the signed-in crew's jobs for the offline crew app. Scheduled and in-progress
// jobs, plus jobs completed in the last 14 days (New York dates), each with its signed scope
// (quantities and hours, never money), its notes for the crew and the actuals entered so far (no
// cost columns); and the owner's always-bring list for the load list (app_settings.load_list, the
// one setting besides blower_door a crew may read).
//
// A job booked in ServiceMinder (crew_booked_job_view) is one card: a signed job carries its
// booking, and a job with no Koala quote yet is built from its booking (its parts are its scope).
// Crews see a job once it has a date or has started (owner decision 6). A phone still running the
// app from before bookings were jobs (no x-koala-crew-app header) gets a booked job's booking in
// its notes (lib/jobs/crewBooked.ts forOlderCrewApp).
//
// The scope sold in ServiceMinder (crew_serviceminder_scope_view: part, quantity and description of
// each line of the job's proposals in scope, no price, the hidden lines left out; on a job of two
// crews, what the signed-in crew's own bookings bring, as its card has its own days) comes on each job
// (soldScope); a phone on an app that does not show it (no x-koala-crew-scope header) gets it in the
// notes it shows (lib/jobs/crewScope.ts). Not being able to read it never costs the crew its jobs.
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
import { CREW_SCOPE_VIEW_COLUMNS, crewScopeRowSchema, readsSoldScope, withSoldScope, type CrewScopeRow } from '@/lib/jobs/crewScope';
import { authorize } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const RECENT_DAYS = 14;

export async function GET(request: Request) {
  const { error } = await authorize('crew', 'owner', 'office');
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

  // The scope sold in ServiceMinder (no price). Unreadable: the jobs as they are.
  let scopeRows: CrewScopeRow[] = [];
  if (ids.length) {
    const sc = await supabase.from('crew_serviceminder_scope_view').select(CREW_SCOPE_VIEW_COLUMNS).in('job_id', ids).limit(5000);
    const parsed = sc.error ? null : z.array(crewScopeRowSchema).safeParse(sc.data);
    if (parsed?.success) scopeRows = parsed.data;
  }
  const jobs = withSoldScope(booked, scopeRows, { readsScope: readsSoldScope(request.headers) });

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

  // The always-bring list. Not being able to read it never costs the crew its jobs: the phone keeps
  // the copy it has (alwaysBring left out).
  const setting = await supabase.from('app_settings').select('value').eq('key', 'load_list').maybeSingle();
  const alwaysBring = setting.error ? undefined : parseAlwaysBring(setting.data?.value ?? null);

  const body: CrewJobsResponse = {
    jobs: jobs.map((j) => ({
      ...j,
      actuals: actuals.filter((a) => a.job_id === j.jobId).map(toServerActual),
      verified: verified.has(j.jobId),
    })),
    fetchedAt: new Date().toISOString(),
    ...(alwaysBring ? { alwaysBring } : {}),
  };
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
}

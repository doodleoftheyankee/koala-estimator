// GET /api/field/appointments: the signed-in person's booked estimate visits for the field app's
// home (app/field/AppointmentList.tsx), from the start of the day 7 days ago to the end of the 30th
// day after today (business days, BUSINESS_TIME_ZONE), in time order: every visit the Schedule's
// Next 30 days and Past 7 days list for them. The phone shows the past ones that still have no
// estimate. The phone keeps the answer in IndexedDB
// (lib/offline/sync.ts refreshAppointments), so the list reads with no signal.
//
// Only visits assigned to the caller, for every role: estimators may read nothing else (RLS on
// appointments: estimate visits assigned to them), and on the phone the owner and the office
// still only want their own work (as GET /api/estimates). Removed visits (no longer in the booking
// system's download) are left out. A visit's estimate is sent only when the caller may open it (read
// through the database's rules: a visit moved to another estimator keeps the first one's estimate,
// so the new one gets Start estimate, not an Open estimate that cannot open). The field app asks for
// this every minute in the background, so it never starts an automatic update from ServiceMinder
// (opening a page does, when one is due: components/shell/StaffShell.tsx).
//
// ?id=<visit>: that one scheduled estimate visit, on any day (an empty list when there is none the
// caller may start from), for a /field?appt= link the phone's own list does not have: the owner and
// the office starting an estimate from any visit on the Schedule (lib/office/visitLinks.ts), an
// estimator one of theirs from further ahead. Never kept as the phone's list.
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { FIELD_APPOINTMENT_COLUMNS, fieldAppointmentRowSchema, type FieldAppointmentsResponse } from '@/lib/appointments/wire';
import { fieldAppointmentWindow } from '@/lib/field/appointments';
import { authorize } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** More than a person can be booked for in 38 days; a cap on the answer's size. */
const LIMIT = 500;

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
  const { profile, error } = await authorize('owner', 'office', 'estimator');
  if (error) return error;
  const supabase = await createClient();
  const now = new Date();
  const one = new URL(request.url).searchParams.get('id');
  if (one !== null) {
    if (!z.guid().safeParse(one).success) return NextResponse.json({ error: 'Not a booked visit.' }, { status: 400, headers: NO_STORE });
    let q = supabase.from('appointments').select(FIELD_APPOINTMENT_COLUMNS).eq('id', one).eq('kind', 'estimate').eq('status', 'scheduled');
    // An estimator: only a visit assigned to them (as the database's rules); the owner and the office: any.
    if (profile.role === 'estimator') q = q.eq('assigned_profile_id', profile.userId);
    const res = await q.limit(1);
    if (res.error) return NextResponse.json({ error: `Could not load the booked visit: ${res.error.message}` }, { status: 500, headers: NO_STORE });
    const rows = z.array(fieldAppointmentRowSchema).safeParse(res.data);
    if (!rows.success) return NextResponse.json({ error: 'Unexpected appointment data from the server.' }, { status: 500, headers: NO_STORE });
    const body: FieldAppointmentsResponse = { appointments: rows.data, fetchedAt: now.toISOString() };
    return NextResponse.json(body, { headers: NO_STORE });
  }
  const range = fieldAppointmentWindow(now);
  const res = await supabase
    .from('appointments')
    .select(FIELD_APPOINTMENT_COLUMNS)
    .eq('kind', 'estimate')
    .eq('status', 'scheduled')
    .eq('assigned_profile_id', profile.userId)
    .gte('starts_at', range.from)
    .lt('starts_at', range.to)
    .order('starts_at', { ascending: true })
    .order('id')
    .limit(LIMIT);
  if (res.error) return NextResponse.json({ error: `Could not load the booked visits: ${res.error.message}` }, { status: 500, headers: NO_STORE });
  const rows = z.array(fieldAppointmentRowSchema).safeParse(res.data);
  if (!rows.success) return NextResponse.json({ error: 'Unexpected appointment data from the server.' }, { status: 500, headers: NO_STORE });
  const body: FieldAppointmentsResponse = { appointments: rows.data, fetchedAt: now.toISOString() };
  return NextResponse.json(body, { headers: NO_STORE });
}

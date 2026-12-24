// GET /api/crew/appointments: the signed-in crew's booked installs for the offline crew app (the
// booking system's download, app/crew/CrewAppointments.tsx and the Load list), from the start of
// today to the end of the 7th day after it (business days, BUSINESS_TIME_ZONE), in time order. The
// phone keeps the answer in IndexedDB (lib/offline/crewSync.ts pullAppointments), so it reads with
// no signal. Separate from GET /api/crew/jobs, so a booking never stops the crew's jobs loading.
//
// A booking that is part of a job (crew_appointment_view.job_id) is left out: the crew sees it as
// that job (GET /api/crew/jobs), one card per house.
//
// Only through crew_appointment_view (security_barrier): installs still in the download, of crews
// the caller belongs to (owner, office and an estimator looking at the crew app see every crew's), with $ amounts taken out of every text
// in SQL. Every text goes through the app's stripper again here (crewAppointmentRowSchema), the view
// never gives the crew its crew id, and no key of the answer names a price, cost, revenue or margin.
// The crew app asks for this every minute in the background, so it never starts an automatic update
// from ServiceMinder (opening a page does, when one is due: components/shell/StaffShell.tsx).
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { CREW_APPOINTMENT_COLUMNS, crewAppointmentRowSchema, type CrewAppointmentsResponse } from '@/lib/appointments/wire';
import { CREW_APPOINTMENT_LIMIT, crewAppointmentWindow } from '@/lib/jobs/crewAppointments';
import { authorize } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET() {
  const { error } = await authorize('crew', 'owner', 'office', 'estimator');
  if (error) return error;
  const supabase = await createClient();
  const now = new Date();
  const range = crewAppointmentWindow(now);
  const res = await supabase
    .from('crew_appointment_view')
    .select(CREW_APPOINTMENT_COLUMNS)
    .gte('starts_at', range.from)
    .lt('starts_at', range.to)
    .is('job_id', null)
    .order('starts_at', { ascending: true })
    .order('appointment_id')
    .limit(CREW_APPOINTMENT_LIMIT);
  if (res.error) return NextResponse.json({ error: `Could not load the booked installs: ${res.error.message}` }, { status: 500, headers: NO_STORE });
  const rows = z.array(crewAppointmentRowSchema).safeParse(res.data);
  if (!rows.success) return NextResponse.json({ error: 'Unexpected booking data from the server.' }, { status: 500, headers: NO_STORE });
  const body: CrewAppointmentsResponse = { appointments: rows.data, fetchedAt: now.toISOString() };
  return NextResponse.json(body, { headers: NO_STORE });
}

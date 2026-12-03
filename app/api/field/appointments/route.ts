// GET /api/field/appointments: the signed-in person's booked estimate visits for the field app's
// home (app/field/AppointmentList.tsx), from the start of today to the end of the 7th day after it
// (business days, BUSINESS_TIME_ZONE), in time order. The phone keeps the answer in IndexedDB
// (lib/offline/sync.ts refreshAppointments), so the list reads with no signal.
//
// Only visits assigned to the caller, for every role: estimators may read nothing else (RLS on
// appointments: estimate visits assigned to them), and on the phone the owner and the office
// still only want their own work (as GET /api/estimates). Removed visits (no longer in the booking
// system's download) are left out. A visit's estimate is sent only when the caller may open it (read
// through the database's rules: a visit moved to another estimator keeps the first one's estimate,
// so the new one gets Start estimate, not an Open estimate that cannot open). Opening the field app
// also starts an automatic update from ServiceMinder when one is due.
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { startAutoSync } from '@/lib/appointments/sync/server';
import { FIELD_APPOINTMENT_COLUMNS, fieldAppointmentRowSchema, type FieldAppointmentsResponse } from '@/lib/appointments/wire';
import { fieldAppointmentWindow } from '@/lib/field/appointments';
import { authorize } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** More than a person can be booked for in 8 days; a cap on the answer's size. */
const LIMIT = 500;

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET() {
  const { profile, error } = await authorize('owner', 'office', 'estimator');
  if (error) return error;
  // The field app opened: an automatic update from ServiceMinder, if one is due, after this answer.
  startAutoSync();
  const supabase = await createClient();
  const now = new Date();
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

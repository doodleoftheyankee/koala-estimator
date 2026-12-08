'use server';
// The owner's and the office's Link estimate on a booked estimate visit (the Schedule). The link
// goes through link_appointment_estimate with the signed-in user's client: it checks the role
// again, links only an estimate visit with no estimate yet, writes appointments.estimate_id and
// nothing else, and is audited.
import { revalidatePath } from 'next/cache';
import { failure, formToObject, parseWith, success, type ActionResult } from '@/lib/admin/forms';
import { linkVisitForm } from '@/lib/office/visitLinks';
import { actionRefusal } from '@/lib/server/actionAuth';
import { getSessionProfile } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

const NOT_STAFF = 'Only the office or the owner can link estimates to visits.';

export async function linkVisitEstimate(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const profile = await getSessionProfile();
  if (!profile || (profile.role !== 'owner' && profile.role !== 'office')) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(linkVisitForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const db = await createClient();
  const res = await db.rpc('link_appointment_estimate', { p_appointment: parsed.data.appointment_id, p_estimate: parsed.data.estimate_id });
  if (res.error) return failure(res.error.code === '42501' ? NOT_STAFF : `Linking the estimate failed: ${res.error.message}`);
  if (res.data !== true) return failure('That visit already has an estimate, or is not an estimate visit. Reload the page.');
  revalidatePath('/appointments');
  revalidatePath('/estimates');
  return success('Estimate linked to the visit.');
}

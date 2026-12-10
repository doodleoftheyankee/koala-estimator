'use server';
// Office/owner actions on jobs. Every action re-checks the caller's role, validates with zod,
// and writes with the signed-in user's client so staff RLS and the audit triggers apply.
import { revalidatePath } from 'next/cache';
import { redirect, RedirectType } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile, type SessionProfile } from '@/lib/server/auth';
import { actionRefusal } from '@/lib/server/actionAuth';
import { failure, formToObject, parseWith, success, UNIQUE_VIOLATION, type ActionResult } from '@/lib/admin/forms';
import {
  actualCosts,
  actualForm,
  actualValues,
  crewNotesForm,
  excludeForm,
  jobIdForm,
  linkQuoteForm,
  proposalRemoveForm,
  proposalUseForm,
  scheduleForm,
  splitBookingForm,
  statusForm,
  unlinkQuoteForm,
  valuesChanged,
} from '@/lib/jobs/forms';
import { FOLLOWS_BOOKING_TEXT } from '@/lib/jobs/booked';
import { JOB_STATUS_LABELS } from '@/lib/jobs/status';

type Db = Awaited<ReturnType<typeof createClient>>;

const NOT_STAFF = 'Only the office or the owner can change jobs.';

async function staff(): Promise<{ db: Db; profile: SessionProfile } | null> {
  const profile = await getSessionProfile();
  if (!profile || (profile.role !== 'owner' && profile.role !== 'office')) return null;
  return { db: await createClient(), profile };
}

function refresh(jobId: string) {
  revalidatePath('/jobs');
  revalidatePath(`/jobs/${jobId}`);
}

export async function saveSchedule(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(scheduleForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { id, crew_id, scheduled_start, scheduled_days } = parsed.data;
  const res = await s.db.from('jobs').update({ crew_id, scheduled_start, scheduled_days }).eq('id', id).select('id');
  // A job booked in ServiceMinder keeps the booking's date and crew (the database refuses the change).
  if (res.error?.code === '22023') return failure(FOLLOWS_BOOKING_TEXT);
  if (res.error) return failure(`Saving the schedule failed: ${res.error.message}`);
  if (!res.data?.length) return failure('That job was not found.');
  refresh(id);
  return success('Schedule saved.');
}

/**
 * The office's notes for the crew on a booked job (the signed estimate is locked, so direction the
 * office adds after booking goes here). The crew app shows them on the job and its load list after
 * its next sync, with any price taken out (crew_job_view). The database audits each change.
 */
export async function saveCrewNotes(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(crewNotesForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { id, crew_notes } = parsed.data;
  const res = await s.db.from('jobs').update({ crew_notes }).eq('id', id).select('id');
  if (res.error) return failure(`Saving the notes failed: ${res.error.message}`);
  if (!res.data?.length) return failure('That job was not found.');
  refresh(id);
  return success(crew_notes ? 'Notes saved. The crew sees them on the job after their next sync.' : 'Notes cleared.');
}

export async function changeStatus(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(statusForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { id, status, confirm } = parsed.data;
  if (status === 'cancelled' && !confirm) return failure('Tick the box to confirm cancelling this job.');
  const res = await s.db.rpc('crew_set_job_status', { p_job_id: id, p_status: status });
  if (res.error) {
    if (res.error.code === '22023') return failure(`This job cannot move to ${JOB_STATUS_LABELS[status].toLowerCase()} from its current status. Reload the page.`);
    if (res.error.code === 'P0002') return failure('That job was not found.');
    return failure(`Changing the status failed: ${res.error.message}`);
  }
  refresh(id);
  // Reopened beside a job of the same install booked meanwhile: the two are one job now, and it may
  // be the other one (the one with the signed quote). Open the job that stays.
  const stays = (res.data as { id?: string | null } | null)?.id ?? id;
  if (stays !== id) {
    refresh(stays);
    redirect(`/jobs/${stays}`, RedirectType.replace);
  }
  return success(`Marked ${JOB_STATUS_LABELS[status].toLowerCase()}.`);
}

/**
 * Puts a signed quote on a booked job (link_job_quote: owner and office, audited): the job's quote,
 * estimate and price only. Its date, days and crew keep following the booking, and no job is made,
 * merged or deleted, so the crew's phone keeps the same job.
 */
export async function linkQuote(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(linkQuoteForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { job_id, quote_id } = parsed.data;
  const res = await s.db.rpc('link_job_quote', { p_job: job_id, p_quote: quote_id });
  if (res.error) {
    if (res.error.code === 'P0002') return failure('That job or quote was not found. Reload the page.');
    if (res.error.code === '42501') return failure(NOT_STAFF);
    if (res.error.code === '22023') {
      if (/already has a quote/.test(res.error.message)) return failure('This job already has a quote. Unlink it on the job’s page first.');
      if (/on another job/.test(res.error.message)) return failure('That quote is on another job already. Unlink it there first.');
      if (/cancelled/.test(res.error.message)) return failure('This job is cancelled. Reopen it first, or link the quote to the job booked now.');
      return failure('Only a signed quote can go on a job.');
    }
    return failure(`Linking the quote failed: ${res.error.message}`);
  }
  const from = (res.data as { from_job?: string | null } | null)?.from_job ?? null;
  refresh(job_id);
  if (from) revalidatePath(`/jobs/${from}`);
  return success('Quote linked. The crew sees the signed scope on this job after their next sync.');
}

/**
 * The owner's or the office's one tap on a booked job (serviceminder_office_choose: audited, kept by
 * every update): Use for this job (a proposal of the job's customer listed as possible or as another
 * accepted one), or No proposal for this job. Kept on the bookings the job holds now; the job, its
 * quote and its bookings stay as they are.
 */
export async function useProposal(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(proposalUseForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { job_id, proposal_id } = parsed.data;
  const res = await s.db.rpc('serviceminder_office_choose', { p_job: job_id, p_proposal: proposal_id });
  if (res.error) {
    if (res.error.code === 'P0002') return failure('That job or proposal was not found. Reload the page.');
    if (res.error.code === '42501') return failure(NOT_STAFF);
    if (res.error.code === '55000') {
      // No update reads ServiceMinder (not connected yet, disconnected, automatic updates off): nothing to choose from now.
      if (/not running/.test(res.error.message)) return failure('Automatic updates from ServiceMinder are not running, so Koala reads no proposal now. Choose once they run.');
      // Where a booking of the job, or of its customer's other install, came from is not read yet: the
      // next update says (a page opened before it).
      if (/other install/.test(res.error.message)) return failure('Which proposal this customer’s other install was booked from is being read. Reload the page after the next update.');
      if (/being read/.test(res.error.message)) return failure('Which proposal this install was booked from is being read. Reload the page after the next update.');
      return failure('This job has no booking still booked in ServiceMinder. Choose once it is booked again.');
    }
    if (res.error.code === '23505') {
      // One proposal is on one job by a tap (serviceminder_office_choose): the other job's day, in plain words.
      const day = /\(the job of ([^)]+)\)/.exec(res.error.message)?.[1];
      return failure(`That proposal is already on another job${day ? ` (the job of ${day})` : ''}. Open that job to take it off there first.`);
    }
    if (res.error.code === '22023') {
      if (/not accepted/.test(res.error.message)) return failure('That proposal is not accepted yet. Only an accepted proposal can be used for a job.');
      if (/change order|bundled/.test(res.error.message)) return failure('That proposal goes with the proposal it is a change order of, or bundled into. Use that one.');
      if (/no longer has/.test(res.error.message)) return failure('ServiceMinder no longer has that proposal.');
      if (/no ServiceMinder customer/.test(res.error.message)) return failure('This job has no ServiceMinder customer to choose a proposal for.');
      return failure('That proposal is for another ServiceMinder customer than this job’s booking.');
    }
    return failure(`Saving the choice failed: ${res.error.message}`);
  }
  refresh(job_id);
  revalidatePath('/estimates');
  return success(
    proposal_id === null
      ? 'Saved: no proposal for this job. The Jobs list stops asking.'
      : 'Saved: this proposal is used for this job. The crew sees its scope after their next sync, and every update keeps your choice.',
  );
}

/** The office takes its own choice off a booked job (serviceminder_office_remove: audited). */
export async function removeProposalChoice(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(proposalRemoveForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { job_id, choice_id } = parsed.data;
  const res = await s.db.rpc('serviceminder_office_remove', { p_job: job_id, p_choice: choice_id });
  if (res.error) {
    if (res.error.code === 'P0002') return failure('That choice is no longer on this job. Reload the page.');
    if (res.error.code === '42501') return failure(NOT_STAFF);
    return failure(`Removing the choice failed: ${res.error.message}`);
  }
  refresh(job_id);
  revalidatePath('/estimates');
  return success('Removed. Koala does not put it back by itself.');
}

/**
 * Makes one booking of a booked job a job of its own (split_job_booking: owner and office, audited),
 * so a second signed quote for the same house, booked the same week, can be linked to it. The two
 * jobs are never merged again; neither is deleted, so a crew phone keeps the job it has. Opens the
 * new job, where its Possible match lists the quote.
 */
export async function splitBooking(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(splitBookingForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { job_id, appointment_id } = parsed.data;
  const res = await s.db.rpc('split_job_booking', { p_job: job_id, p_appointment: appointment_id });
  if (res.error) {
    if (res.error.code === 'P0002') return failure('That job or booking was not found. Reload the page.');
    if (res.error.code === '42501') return failure(NOT_STAFF);
    if (res.error.code === '22023') {
      if (/at least one/.test(res.error.message)) return failure('A job keeps at least one booking.');
      if (/began on/.test(res.error.message)) return failure('The crew started this job: it keeps the day it began on.');
      if (/no longer in ServiceMinder/.test(res.error.message)) return failure('That booking is no longer in ServiceMinder. Import again, then reload the page.');
      return failure('Only a job not completed or cancelled can be split. Reload the page.');
    }
    return failure(`Making the booking a job of its own failed: ${res.error.message}`);
  }
  const created = typeof res.data === 'string' ? res.data : null;
  refresh(job_id);
  if (!created) return success('Done. Reload the page.');
  refresh(created);
  redirect(`/jobs/${created}`, RedirectType.push);
}

/**
 * Takes the quote off a booked job (unlink_job_quote: owner and office, audited). The job keeps its
 * booking, date and crew; the signed quote waits on Jobs for its booking again, and Koala never
 * puts it back on this job by itself.
 */
export async function unlinkQuote(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(unlinkQuoteForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { job_id } = parsed.data;
  const res = await s.db.rpc('unlink_job_quote', { p_job: job_id });
  if (res.error) {
    if (res.error.code === 'P0002') return failure('That job was not found. Reload the page.');
    if (res.error.code === '42501') return failure(NOT_STAFF);
    if (res.error.code === '22023') {
      if (/areas/.test(res.error.message)) return failure('The crew already entered actuals on this quote’s areas, so it stays on this job.');
      return failure('A job signed in Koala with no booking keeps its quote.');
    }
    return failure(`Unlinking the quote failed: ${res.error.message}`);
  }
  refresh(job_id);
  return success('Quote unlinked. It waits on Jobs for its booking again; this job keeps its booking, date and crew.');
}

/**
 * The office enters or corrects one actuals row. Costs can change at any time; quantities, hours
 * and notes of a verified row only after the owner unverifies the job (verification is what feeds
 * learning, so verified numbers must not drift; the database enforces it too). A verified row's
 * form only shows those values, so its save writes the costs alone.
 */
export async function saveActual(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(actualForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const f = parsed.data;
  const values = actualValues(f);
  const costs = actualCosts(f);

  if (f.id) {
    const cur = await s.db
      .from('job_actuals')
      .select('job_id, verified_at, actual_material_qty, actual_material_unit, actual_hours, actual_crew_size, actual_drive_minutes, actual_days, notes')
      .eq('id', f.id)
      .maybeSingle();
    if (cur.error) return failure(`Loading the row failed: ${cur.error.message}`);
    const row = cur.data as Record<string, unknown> | null;
    if (!row || row.job_id !== f.job_id) return failure('That actuals row was not found. Reload the page.');
    const changed = !row.verified_at && valuesChanged(values, row);
    const patch = changed ? { ...costs, ...values, entered_by: s.profile.userId, entered_at: new Date().toISOString() } : costs;
    const res = await s.db.from('job_actuals').update(patch).eq('id', f.id).select('id');
    if (res.error) return failure(`Saving failed: ${res.error.message}`);
    if (!res.data?.length) return failure('That actuals row was not found. Reload the page.');
  } else {
    const job = await s.db.from('jobs').select('estimate_id').eq('id', f.job_id).maybeSingle();
    if (job.error || !job.data) return failure('That job was not found.');
    if (f.area_id) {
      // The table only checks that the area exists; make sure it is this job's.
      const estimateId = (job.data as { estimate_id: string | null }).estimate_id;
      if (!estimateId) return failure('This job has no Koala estimate, so it has no areas. Enter the whole job’s numbers instead.');
      const area = await s.db.from('estimate_areas').select('id').eq('id', f.area_id).eq('estimate_id', estimateId).maybeSingle();
      if (area.error || !area.data) return failure('That area is not part of this job.');
    }
    const res = await s.db.from('job_actuals').insert({
      id: crypto.randomUUID(),
      job_id: f.job_id,
      area_id: f.area_id,
      product: f.product,
      ...values,
      ...costs,
      entered_by: s.profile.userId,
    });
    if (res.error) {
      if (res.error.code === UNIQUE_VIOLATION) return failure('Actuals for this area and product already exist (perhaps the crew just synced). Reload the page.');
      return failure(`Saving failed: ${res.error.message}`);
    }
  }
  refresh(f.job_id);
  return success();
}

export async function verifyActuals(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(jobIdForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { id } = parsed.data;
  const job = await s.db.from('jobs').select('status').eq('id', id).maybeSingle();
  if (job.error || !job.data) return failure('That job was not found.');
  if ((job.data as { status: string }).status !== 'completed') return failure('Only completed jobs can be verified.');
  const res = await s.db
    .from('job_actuals')
    .update({ verified_by: s.profile.userId, verified_at: new Date().toISOString() })
    .eq('job_id', id)
    .is('verified_at', null)
    .select('id');
  if (res.error) return failure(`Verifying failed: ${res.error.message}`);
  if (!res.data?.length) {
    const any = await s.db.from('job_actuals').select('id', { count: 'exact', head: true }).eq('job_id', id);
    return failure(any.count ? 'Every row is already verified.' : 'There are no actuals to verify yet.');
  }
  refresh(id);
  return success(`Verified ${res.data.length} row${res.data.length === 1 ? '' : 's'}. They now feed the nightly learning run.`);
}

export async function unverifyActuals(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const profile = await getSessionProfile();
  if (!profile || profile.role !== 'owner') return failure(await actionRefusal('Only the owner can unverify actuals.'));
  const parsed = parseWith(jobIdForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { id } = parsed.data;
  const db = await createClient();
  const res = await db.from('job_actuals').update({ verified_by: null, verified_at: null }).eq('job_id', id).not('verified_at', 'is', null).select('id');
  if (res.error) return failure(`Unverifying failed: ${res.error.message}`);
  if (!res.data?.length) return failure('Nothing was verified.');
  refresh(id);
  return success('Unverified. The crew and office can edit the actuals again.');
}

export async function setExcluded(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await staff();
  if (!s) return failure(await actionRefusal(NOT_STAFF));
  const parsed = parseWith(excludeForm, formToObject(fd));
  if (!parsed.ok) return failure(parsed.error);
  const { job_id, id, exclude, reason } = parsed.data;
  const res = await s.db
    .from('job_actuals')
    .update({ exclude_from_learning: exclude, exclude_reason: exclude ? reason : null })
    .eq('id', id)
    .eq('job_id', job_id)
    .select('id');
  if (res.error) return failure(`Saving failed: ${res.error.message}`);
  if (!res.data?.length) return failure('That actuals row was not found. Reload the page.');
  refresh(job_id);
  return success(exclude ? 'Left out of learning.' : 'Included in learning again.');
}

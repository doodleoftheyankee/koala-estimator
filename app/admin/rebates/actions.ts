'use server';
// Owner-only save of the blower door tool's rebate programs (app_settings.blower_door).
// Re-checks the owner, validates every rule (lib/blowerdoor/settings.ts), and writes with the
// signed-in user's client so RLS applies and the audit trigger records the owner as the actor.
// Phones pick the change up the next time they sync; readings already saved keep the program as it
// was when they were taken.
import { revalidatePath } from 'next/cache';
import { failure, formToObject, success, type ActionResult } from '@/lib/admin/forms';
import { SETTINGS_KEY, validateBlowerDoorSettings } from '@/lib/blowerdoor';
import { actionRefusal } from '@/lib/server/actionAuth';
import { getSessionProfile } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { parseRebateSettings, REBATE_SETTINGS_KEY, validateRebateChoices } from '@/lib/proposals/rebates';

const DESCRIPTION = 'Blower door tool: rebate programs, the gauge and its defaults (Rebate programs page)';
const NOT_OWNER = 'Only the owner can change the rebate programs.';

export async function saveRebatePrograms(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const profile = await getSessionProfile();
  // Koala unreachable is not "not allowed" (L36, review B flow-B10): actionRefusal says so.
  if (!profile || profile.role !== 'owner') return failure(await actionRefusal(NOT_OWNER));

  const raw = fd.get('settings');
  let input: unknown;
  try {
    input = typeof raw === 'string' ? JSON.parse(raw) : null;
  } catch {
    return failure('The form could not be read. Reload the page and try again.');
  }
  const r = validateBlowerDoorSettings(input);
  if (!r.ok) return failure(r.errors.join(' · '));

  const db = await createClient();
  const write = await db
    .from('app_settings')
    .upsert({ key: SETTINGS_KEY, value: r.value, description: DESCRIPTION, updated_at: new Date().toISOString(), updated_by: profile.userId }, { onConflict: 'key' })
    .select('key');
  if (write.error) return failure(write.error.code === '42501' ? NOT_OWNER : `Saving failed: ${write.error.message}`);
  if ((write.data ?? []).length !== 1) return failure(NOT_OWNER);

  revalidatePath('/admin/rebates');
  const n = r.value.programs.length;
  return success(n === 0 ? 'Saved. No programs: the tool shows the reduction and the ventilation check only.' : `Saved ${n} program${n === 1 ? '' : 's'}. Phones get them the next time they sync.`);
}

const LINES_DESCRIPTION = 'Rebate lines from ServiceMinder: who pays the rebates, and which parts that program pays (Rebate programs page)';
const LINES_NOT_OWNER = 'Only the owner can change which rebate lines the program pays.';

/**
 * Owner-only save of "Rebate lines from ServiceMinder" (app_settings.rebate_revenue): who pays the
 * rebates, and for each rebate or discount part (the part named "Sales" is two: its lines that say
 * "rebate", and its others) whether the program pays the business for it or it is
 * the business's own discount (lib/proposals/rebates.ts). The database reads these choices when it adds
 * up a job's revenue (serviceminder_job_revenue), so Jobs and each job's page follow them at once. A
 * choice saved before for a part that is not on the form is kept. A choice is taken only for a part
 * Koala has seen on a ServiceMinder line (serviceminder_rebate_parts, read again here) or one saved
 * before, and the name must be plain text: nothing posted to this action can fill the setting with
 * made-up parts or markup. The name is saved as the owner typed it; a form with no name (the page
 * could not read the saved one, so it showed no name field) is refused, so the saved name is never
 * replaced by a stand-in. Written with the signed-in user's client, so RLS applies (only the owner
 * writes a setting) and the audit trigger records the owner.
 */
export async function saveRebateLines(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const profile = await getSessionProfile();
  if (!profile || profile.role !== 'owner') return failure(await actionRefusal(LINES_NOT_OWNER));

  const db = await createClient();
  const current = await db.from('app_settings').select('value').eq('key', REBATE_SETTINGS_KEY).maybeSingle();
  if (current.error) return failure(`Saving failed: ${current.error.message}`);
  const listed = await db.rpc('serviceminder_rebate_parts');
  if (listed.error) return failure(`Saving failed: ${listed.error.message}`);
  const known = ((listed.data ?? []) as Array<{ part_key?: unknown }>).map((p) => p.part_key).filter((k): k is string => typeof k === 'string');
  const r = validateRebateChoices(formToObject(fd), parseRebateSettings((current.data as { value?: unknown } | null)?.value ?? null), known);
  if (!r.ok) return failure(r.error);

  const write = await db
    .from('app_settings')
    .upsert({ key: REBATE_SETTINGS_KEY, value: r.value, description: LINES_DESCRIPTION, updated_at: new Date().toISOString(), updated_by: profile.userId }, { onConflict: 'key' })
    .select('key');
  if (write.error) return failure(write.error.code === '42501' ? LINES_NOT_OWNER : `Saving failed: ${write.error.message}`);
  if ((write.data ?? []).length !== 1) return failure(LINES_NOT_OWNER);

  revalidatePath('/admin/rebates');
  revalidatePath('/jobs');
  return success('Saved. Every job’s revenue follows these choices now, past and finished jobs too.');
}

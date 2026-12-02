import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/server/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { lookupPatchSchema, onServerClock, readCheck, readChoices } from '@/lib/roof/choices';
import { profileNames } from '@/lib/roof/log';
import { isRoofResult } from '@/lib/roof/lookup';
import { recentSummary } from '@/lib/roof/recent';

// PATCH: save the house check and the estimator's choices with a finished satellite lookup (P1-A),
// so a reload, a saved lookup or a New lookup of the same house doesn't ask again. Body (zod,
// lib/roof/choices lookupPatchSchema): { confirmed?: boolean, choices?: LookupChoices }. confirmed
// true is "Right house" (now, by the person signed in: a name is never taken from the body; the
// database sets who, too), false is "not the house" (Tap the right roof). Written through the
// person's own client, so row-level security decides: an estimator saves on their own lookups, the
// owner and the office on every lookup, a crew on none; only these columns can change
// (20261202000001_roof_lookup_choices.sql). Answers { lookupId, check, choices } as saved; 404 for a
// lookup that isn't there, isn't finished, or isn't theirs to change. Saved choices also write the
// recent list's summary again (lib/roof/recent), so its row says what the lookup opens on.
// A save says when its choices were made on the phone (sentAt, ms), kept with the choices with who
// sent them: choices made before the ones the lookup has, whoever made those (two saves crossing on a
// bad signal, one the phone gave up on that was only slow, another tab's, a change parked on the
// phone at sign-out and sent after someone else saved theirs), don't go back over them; the check in
// the same save still does. A save from an older copy of the app (no time) is taken as it comes.
// The time is the phone's, put on the server's clock (onServerClock): moved by how far the phone's
// clock was off when it sent the save (sentNow), and never later than now, so a phone whose clock
// runs fast or slow can't keep or undo other people's later changes.

export const runtime = 'nodejs';

const ROLES = ['owner', 'office', 'estimator'] as const;
const NOT_FOUND = 'That lookup could not be found.';
/** What the save answers with, and the result (its numbers' summary is worked out again when choices are saved). */
const SAVED_COLUMNS = 'id, confirmed_at, confirmed_by, choices, result';

function fail(error: string, status: number, code = 'invalid') {
  return NextResponse.json({ error, code }, { status });
}

export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { profile, error } = await authorize(...ROLES);
  if (error) return error;
  const id = z.uuid().safeParse((await ctx.params).id);
  if (!id.success) return fail(NOT_FOUND, 404, 'not_found');
  const body = lookupPatchSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail("Those choices couldn't be saved.", 400);

  const check: Record<string, unknown> = {};
  if (body.data.confirmed !== undefined) {
    check.confirmed_at = body.data.confirmed ? new Date().toISOString() : null;
    check.confirmed_by = body.data.confirmed ? profile.userId : null;
  }
  const sentAt = body.data.sentAt === undefined ? undefined : onServerClock(body.data.sentAt, body.data.sentNow);
  const choices = body.data.choices ? (sentAt ? { ...body.data.choices, sentAt, sentBy: profile.userId } : body.data.choices) : null;

  const supabase = await createClient();
  const save = (change: Record<string, unknown>) => {
    const q = supabase.from('roof_lookups').update(change).eq('id', id.data).eq('status', 'done');
    // Only over choices made earlier, whoever made them (or none, or ones with no time).
    return (sentAt && change.choices ? q.or(`choices->>sentAt.is.null,choices->>sentAt.lte.${sentAt}`) : q).select(SAVED_COLUMNS).maybeSingle();
  };
  let saved = await save({ ...check, ...(choices ? { choices } : {}) });
  let choicesSaved = Boolean(choices);
  if (!saved.error && !saved.data && choices && sentAt) {
    // Not there, not theirs, or the choices are older than the ones it has: the check (if any) goes
    // on its own, and the lookup answers as it is (the phone then shows its choices).
    choicesSaved = false;
    saved = Object.keys(check).length ? await save(check) : await supabase.from('roof_lookups').select(SAVED_COLUMNS).eq('id', id.data).eq('status', 'done').maybeSingle();
  }
  const { data, error: saveError } = saved;
  if (saveError) return fail(`Could not save the choices: ${saveError.message}`, 500, 'failed');
  if (!data) return fail(NOT_FOUND, 404, 'not_found');
  // The recent list says the numbers the lookup opens on, which follow its choices (a traced
  // outline, other buildings, the overhang): its summary is worked out again (the server writes it,
  // as it does when the lookup finishes; the row's update above was the person's own, under RLS).
  const row = data as { result?: unknown; choices?: unknown };
  if (choicesSaved && isRoofResult(row.result)) {
    const { error: summaryError } = await createAdminClient()
      .from('roof_lookups')
      .update({ summary: recentSummary(row.result, readChoices(row.choices)) })
      .eq('id', id.data);
    if (summaryError) console.error('[roof] could not save the recent-list summary', summaryError.message);
  }
  const by = typeof data.confirmed_by === 'string' ? data.confirmed_by : null;
  const name = !by ? null : by === profile.userId ? profile.fullName : await profileNames(createAdminClient())(by);
  return NextResponse.json({ lookupId: data.id, check: readCheck(data, name), choices: readChoices(data.choices) }, { headers: { 'Cache-Control': 'no-store' } });
}

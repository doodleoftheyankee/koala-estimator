import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/server/auth';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { lookupPatchSchema, readCheck, readChoices } from '@/lib/roof/choices';
import { profileNames } from '@/lib/roof/log';

// PATCH: save the house check and the estimator's choices with a finished satellite lookup (P1-A),
// so a reload, a saved lookup or a New lookup of the same house doesn't ask again. Body (zod,
// lib/roof/choices lookupPatchSchema): { confirmed?: boolean, choices?: LookupChoices }. confirmed
// true is "Right house" (now, by the person signed in: a name is never taken from the body; the
// database sets who, too), false is "not the house" (Tap the right roof). Written through the
// person's own client, so row-level security decides: an estimator saves on their own lookups, the
// owner and the office on every lookup, a crew on none; only these columns can change
// (20261202000001_roof_lookup_choices.sql). Answers { lookupId, check, choices } as saved; 404 for a
// lookup that isn't there, isn't finished, or isn't theirs to change.

export const runtime = 'nodejs';

const ROLES = ['owner', 'office', 'estimator'] as const;
const NOT_FOUND = 'That lookup could not be found.';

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

  const change: Record<string, unknown> = {};
  if (body.data.confirmed !== undefined) {
    change.confirmed_at = body.data.confirmed ? new Date().toISOString() : null;
    change.confirmed_by = body.data.confirmed ? profile.userId : null;
  }
  if (body.data.choices) change.choices = body.data.choices;

  const supabase = await createClient();
  const { data, error: saveError } = await supabase
    .from('roof_lookups')
    .update(change)
    .eq('id', id.data)
    .eq('status', 'done')
    .select('id, confirmed_at, confirmed_by, choices')
    .maybeSingle();
  if (saveError) return fail(`Could not save the choices: ${saveError.message}`, 500, 'failed');
  if (!data) return fail(NOT_FOUND, 404, 'not_found');
  const by = typeof data.confirmed_by === 'string' ? data.confirmed_by : null;
  const name = !by ? null : by === profile.userId ? profile.fullName : await profileNames(createAdminClient())(by);
  return NextResponse.json({ lookupId: data.id, check: readCheck(data, name), choices: readChoices(data.choices) }, { headers: { 'Cache-Control': 'no-store' } });
}

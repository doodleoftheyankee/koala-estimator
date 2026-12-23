'use server';
// The owner's saves on Quote check (docs/quote-check.md): its own settings, a size typed for a line, a
// note on a quote and "Leave out". Owner only, checked here and again by the database (row security on
// the three quote_check tables, which also record who saved and when, and audit it). Nothing here
// writes to Pricing, to a proposal, or to ServiceMinder.
import { revalidatePath } from 'next/cache';
import { failure, formToObject, success, type ActionResult } from '@/lib/admin/forms';
import { readQuotes } from '@/lib/quoteCheck/data';
import { validateReview, validateSettings, validateSize } from '@/lib/quoteCheck/forms';
import { corrected, lineKey, readLine, wordsHash } from '@/lib/quoteCheck/read';
import { actionRefusal } from '@/lib/server/actionAuth';
import { getSessionProfile } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

const NOT_OWNER = 'Only the owner can use Quote check.';
const RELOAD = 'The form could not be read. Reload the page and try again.';

const refused = async (): Promise<ActionResult | null> => {
  const profile = await getSessionProfile();
  return profile?.role === 'owner' ? null : failure(await actionRefusal(NOT_OWNER));
};
/** A write that touched nothing was refused by the database. */
const outcome = (r: { data: unknown; error: { message: string; code?: string } | null }, message: string): ActionResult => {
  if (r.error) return failure(r.error.code === '42501' ? NOT_OWNER : `Saving failed: ${r.error.message}`);
  if (!Array.isArray(r.data) || r.data.length !== 1) return failure(NOT_OWNER);
  revalidatePath('/admin/quote-check', 'layout');
  return success(message);
};
const idOf = (s: string | undefined): number | null => (s && /^[1-9]\d{0,14}$/.test(s) ? Number(s) : null);

export async function saveQuoteCheckSettings(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const r = validateSettings(formToObject(fd));
  if (!r.ok) return failure(r.error);
  const db = await createClient();
  return outcome(await db.from('quote_check_settings').update(r.value).eq('id', 'quote_check').select('id'), 'Saved. Every quote here is checked with these numbers. Pricing did not change.');
}

/** The owner's own size for one line, kept with the line's words: once ServiceMinder changes them it is not used. */
export async function saveSize(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const raw = formToObject(fd);
  const [quote, proposal] = [idOf(raw.quote), idOf(raw.proposal)];
  if (!quote || !proposal) return failure(RELOAD);
  const r = validateSize(raw);
  if (!r.ok) return failure(r.error);
  const db = await createClient();
  let line;
  try {
    const [q] = await readQuotes(db, { ids: [quote] });
    line = q?.lines.find((l) => l.proposalId === proposal && lineKey(l) === raw.line);
  } catch (e) {
    return failure(e instanceof Error ? e.message : String(e));
  }
  if (!line || wordsHash(line) !== raw.words) return failure('ServiceMinder changed this line since you opened the page. Reload the page and look at it again.');
  const read = readLine(line);
  if (read.type !== 'work') return failure('This line is not work, so it has no size.');
  const now = corrected(line, read, { proposalId: proposal, lineKey: raw.line!, wordsHash: raw.words!, size: r.value.size, unit: r.value.unit, addedR: r.value.added_r, inches: r.value.inches });
  if (now.problem) return failure(now.problem.text);
  const row = { proposal_id: proposal, line_key: raw.line, words_hash: raw.words, ...r.value };
  return outcome(await db.from('quote_check_lines').upsert(row, { onConflict: 'proposal_id,line_key' }).select('id'), 'Saved. This line is checked with your size.');
}

export async function clearSize(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const raw = formToObject(fd);
  const proposal = idOf(raw.proposal);
  if (!proposal || !raw.line) return failure(RELOAD);
  const db = await createClient();
  return outcome(await db.from('quote_check_lines').delete().eq('proposal_id', proposal).eq('line_key', raw.line).select('id'), 'Your size is gone. Koala reads the line again.');
}

export async function saveReview(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const raw = formToObject(fd);
  const quote = idOf(raw.quote);
  if (!quote) return failure(RELOAD);
  const r = validateReview(raw);
  if (!r.ok) return failure(r.error);
  const db = await createClient();
  return outcome(await db.from('quote_check_quotes').upsert({ id: quote, ...r.value }, { onConflict: 'id' }).select('id'), r.value.left_out ? 'Saved. This quote is left out of the totals.' : 'Saved.');
}

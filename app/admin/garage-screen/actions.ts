'use server';
// The saves of Admin, "Garage screen" (docs/garage-screen.md). The link and the switches are the
// owner's; the messages are the owner's and the office's. Each is checked here and again by the database
// (the two garage_screen_... functions and row security on garage_messages, which also audit it).
//
// The link is made here and handed back once, to the owner who asked. Koala keeps only its hash, like the
// quote links (lib/quotes/token.ts), so nobody can read it back later, from the page or the database.
import { revalidatePath } from 'next/cache';
import { failure, success, type ActionResult } from '@/lib/admin/forms';
import { MESSAGE_MAX_COUNT, readMessage } from '@/lib/garage/messages';
import { nyDate } from '@/lib/jobs/dates';
import { newQuoteToken } from '@/lib/quotes/token';
import { actionRefusal } from '@/lib/server/actionAuth';
import { getSessionProfile } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

const PAGE = '/admin/garage-screen';
const NOT_OWNER = 'Only the owner can change the garage screen’s link and what it shows.';
const NOT_STAFF = 'Only the owner and the office can change the messages.';
const TOO_MANY = `There is room for ${MESSAGE_MAX_COUNT} messages. Remove one first.`;

export type LinkResult = { ok: true; path: string } | { ok: false; error: string };
type DbError = { message: string; code?: string; hint?: string | null };

const refusal = async (message: string, ...roles: string[]): Promise<string | null> => {
  const profile = await getSessionProfile();
  return profile && roles.includes(profile.role) ? null : actionRefusal(message);
};
const words = (e: DbError, notAllowed: string): string =>
  e.code === '42501' ? notAllowed : e.hint === 'garage_messages_full' ? TOO_MANY : e.code === '22023' ? e.message : `Saving failed: ${e.message}`;

/** Makes a link and turns the screen on. A link made before stops working at once. */
export async function makeGarageLink(): Promise<LinkResult> {
  const no = await refusal(NOT_OWNER, 'owner');
  if (no) return { ok: false, error: no };
  const { token, hash } = newQuoteToken();
  const db = await createClient();
  const { error } = await db.rpc('garage_screen_set_link', { p_hash: hash });
  if (error) return { ok: false, error: words(error, NOT_OWNER) };
  revalidatePath(PAGE);
  return { ok: true, path: `/garage/${token}` };
}

/** On or off (the link stays the same), and whether last names and streets show. */
export async function saveGarageScreen(input: { on: boolean; lastName: boolean; street: boolean }): Promise<ActionResult> {
  const no = await refusal(NOT_OWNER, 'owner');
  if (no) return failure(no);
  // Called from a button, but anything can be posted to an action.
  if (!input || [input.on, input.lastName, input.street].some((v) => typeof v !== 'boolean')) return failure('Reload the page and try again.');
  const db = await createClient();
  const { error } = await db.rpc('garage_screen_save', { p_on: input.on, p_last_name: input.lastName, p_street: input.street });
  if (error) return failure(words(error, NOT_OWNER));
  revalidatePath(PAGE);
  return success('Saved. The TV follows within a minute, or within 5 minutes at night.');
}

export async function addGarageMessage(input: { body: string; lastDay: string }): Promise<ActionResult> {
  const no = await refusal(NOT_STAFF, 'owner', 'office');
  if (no) return failure(no);
  const r = readMessage({ body: input?.body, last_day: input?.lastDay }, nyDate(new Date()));
  if (!r.ok) return failure(r.error);
  const db = await createClient();
  const { error } = await db.from('garage_messages').insert({ body: r.body, last_day: r.lastDay });
  if (error) return failure(words(error, NOT_STAFF));
  revalidatePath(PAGE);
  return success('Added. It runs along the bottom of the TV within a minute.');
}

export async function removeGarageMessage(id: string): Promise<ActionResult> {
  const no = await refusal(NOT_STAFF, 'owner', 'office');
  if (no) return failure(no);
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return failure('Reload the page and try again.');
  const db = await createClient();
  // Already gone (removed on another computer) is what was asked for.
  const { error } = await db.from('garage_messages').delete().eq('id', id);
  if (error) return failure(words(error, NOT_STAFF));
  revalidatePath(PAGE);
  return success('Removed.');
}

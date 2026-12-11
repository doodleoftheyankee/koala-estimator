'use server';
// Automatic updates from ServiceMinder (lib/appointments/sync), from the import page and the
// Schedule page:
//  - the owner's: save or replace the API key and the ServiceMinder user (the key is sealed here
//    with SERVICEMINDER_KEY_SECRET and stored through serviceminder_save_connection with the owner's
//    own session: the database checks the role and audits the change; the key never comes back to a
//    browser, only its last 4 characters; the user is typed as their email, whose active user's id is
//    saved, or as their id, checked against ServiceMinder's users), disconnect, test the connection (the import's preview of
//    the days an update covers, nothing written), turn automatic updates on (after a test) or off;
//  - the owner's and the office's: Sync now, and the choices for names new in ServiceMinder (saved
//    with their own session, so the audit names them, as on the manual import).
// Every refusal goes through actionRefusal (Koala unreachable is said in those words). Only the live
// app (serverEnv.serviceMinderSyncHere) touches the connection or runs an update: a preview shares
// the live database, so there the owner's actions and Sync now are refused in words, and saved
// choices wait for the live app's next update.
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { failure, issuesMessage, type ActionResult } from '@/lib/admin/forms';
import { APPOINTMENT_KINDS } from '@/lib/appointments/plan';
import { SOURCE_LABEL } from '@/lib/appointments/serviceminder';
import { CHOICES_SAVED, TURN_ON } from '@/lib/appointments/sync/claim';
import { fetchServiceMinderUsers } from '@/lib/appointments/sync/api';
import { runServiceMinderSync, testServiceMinderConnection, type RunOutcome, type TestOutcome } from '@/lib/appointments/sync/run';
import { lastFour, sealApiKey } from '@/lib/appointments/sync/sealKey';
import { loadSyncStatus, productionSyncDeps } from '@/lib/appointments/sync/server';
import { NOT_HERE } from '@/lib/appointments/sync/status';
import { serverEnv } from '@/lib/env';
import { importCountsLine } from '@/lib/office/appointments';
import { actionRefusal } from '@/lib/server/actionAuth';
import { getSessionProfile, type SessionProfile } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';

type Db = Awaited<ReturnType<typeof createClient>>;
type Refused = Extract<ActionResult, { ok: false }>;
const refused = (error: string) => failure(error) as Refused;
const done = (message: string): ActionResult => ({ ok: true, message, at: Date.now() });

const NOT_OWNER = `Only the owner can connect ${SOURCE_LABEL}.`;
const NOT_STAFF = `Only the office or the owner can update the appointments from ${SOURCE_LABEL}.`;
const NO_SECRET = `${SOURCE_LABEL} cannot be connected yet: SERVICEMINDER_KEY_SECRET is not set on the server (or is shorter than 32 characters). Add it in Vercel (Project, Settings, Environment Variables), redeploy, then paste the key again.`;

/** The refusal on a deployment that is not the live app, else null. */
const notHere = (): Refused | null => (serverEnv.serviceMinderSyncHere() ? null : refused(NOT_HERE));

async function as(...roles: Array<SessionProfile['role']>): Promise<{ db: Db; profile: SessionProfile } | null> {
  const profile = await getSessionProfile();
  if (!profile || !roles.includes(profile.role)) return null;
  return { db: await createClient(), profile };
}

function revalidate() {
  revalidatePath('/appointments');
  revalidatePath('/appointments/import');
}

const TYPE_USER = `Type the email of the ${SOURCE_LABEL} user the downloads run as (a user who can see Reports, e.g. the owner), or their user id: a whole number.`;

const connectionSchema = z.object({
  apiKey: z
    .string({ error: `Paste the API key from ${SOURCE_LABEL}.` })
    .trim()
    .min(8, `Paste the whole API key from ${SOURCE_LABEL} (Control Panel, API Keys).`)
    .max(300, 'That is longer than an API key.')
    .regex(/^\S+$/, 'An API key has no spaces in it. Copy it again from ServiceMinder.'),
  // The user's email, or their user id (typedUser).
  userId: z.string({ error: TYPE_USER }).trim().min(1, TYPE_USER).max(254, 'That is longer than an email.'),
});

/** The largest id ServiceMinder has (its user Id is an int32). */
const MAX_USER_ID = 2_147_483_647;

/** What was typed for the user: their id (a whole number from 1) or their email; null when it is neither. */
function typedUser(v: string): { id: number } | { email: string } | null {
  if (/^\d{1,10}$/.test(v)) {
    const id = Number(v);
    return id >= 1 && id <= MAX_USER_ID ? { id } : null;
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { email: v.toLowerCase() };
  return null;
}

/**
 * The ServiceMinder user id to save, from what the owner typed, checked against ServiceMinder's users
 * (asked with the key being saved, before it is sealed: fetchServiceMinderUsers):
 *  - an email: the id of the one active user with that email (trimmed, any letter case); none, or
 *    several, is refused in words, and so is a look-up that did not work (there is no id to save);
 *  - an id: refused when the look-up works and it is no active user's id; when the look-up does not
 *    work (ServiceMinder busy, down, refusing it, or an answer that cannot be read), saved as before,
 *    with nothing more said: saving never waits on ServiceMinder's list of users.
 * The email is only compared here: never stored, logged or put in an answer (the id is).
 */
async function userToSave(typed: { id: number } | { email: string }, apiKey: string): Promise<{ ok: true; userId: string; byEmail: boolean } | Refused> {
  const users = await fetchServiceMinderUsers(apiKey, { baseUrl: serverEnv.serviceMinderApiUrl() });
  if ('id' in typed) {
    if (users.ok && !users.users.some((u) => u.active && u.id === typed.id)) {
      return refused(`${SOURCE_LABEL} has no active user with id ${typed.id}: type the user's email instead. Nothing was saved.`);
    }
    return { ok: true, userId: String(typed.id), byEmail: false };
  }
  if (!users.ok) {
    const again = users.error.kind === 'bad_key' ? '' : ' Try again in a minute, or type the user id (a whole number) instead.';
    return refused(`Koala could not look up that email in ${SOURCE_LABEL}, so nothing was saved: ${users.error.message}${again}`);
  }
  const ids = [...new Set(users.users.filter((u) => u.active && u.email?.trim().toLowerCase() === typed.email).map((u) => u.id))];
  if (ids.length === 0) {
    return refused(`${SOURCE_LABEL} has no active user with that email. Check it in ${SOURCE_LABEL} (Control Panel, Users), or type the user id instead. Nothing was saved.`);
  }
  if (ids.length > 1) {
    return refused(`More than one active ${SOURCE_LABEL} user has that email, so Koala cannot tell which: type the user id (a whole number) instead. Nothing was saved.`);
  }
  return { ok: true, userId: String(ids[0]), byEmail: true };
}

/**
 * Saves (or replaces) the key and the ServiceMinder user (typed as their email or their id: userToSave).
 * Automatic updates go off until a test with the new key. The key is always pasted again: the form
 * asks for both.
 */
export async function saveServiceMinderConnection(fd: FormData): Promise<ActionResult> {
  const s = await as('owner');
  if (!s) return refused(await actionRefusal(NOT_OWNER));
  const here = notHere();
  if (here) return here;
  const secret = serverEnv.serviceMinderKeySecret();
  if (!secret) return refused(NO_SECRET);
  const input = connectionSchema.safeParse({ apiKey: fd.get('apiKey') ?? undefined, userId: fd.get('userId') ?? undefined });
  if (!input.success) return refused(issuesMessage(input.error));
  const { apiKey } = input.data;
  const typed = typedUser(input.data.userId);
  if (!typed) return refused(TYPE_USER);
  const user = await userToSave(typed, apiKey);
  if (!user.ok) return user;
  const r = await s.db.rpc('serviceminder_save_connection', { p_sealed: sealApiKey(apiKey, secret), p_last4: lastFour(apiKey), p_user_id: user.userId });
  if (r.error) {
    if (r.error.code === '42501') return refused(NOT_OWNER);
    return refused(`Saving the key failed: ${r.error.message}. Nothing was saved.`);
  }
  revalidate();
  const asUser = user.byEmail ? `, as ${SOURCE_LABEL} user ${user.userId} (the active user with that email)` : '';
  return done(`Saved the key ending in ${lastFour(apiKey)}${asUser}. Now test the connection.`);
}

/**
 * The Connect form's own action (useActionState), for a Save tapped before the page's JavaScript has
 * loaded: the form then posts here (a POST carrying this action, never a GET), so the key is never in
 * the page's address, its history or a request log, and the page comes back with the answer. Once the
 * page has loaded, the form calls saveServiceMinderConnection itself.
 */
export async function saveServiceMinderConnectionForm(_previous: ActionResult | null, fd: FormData): Promise<ActionResult> {
  return saveServiceMinderConnection(fd);
}

export async function disconnectServiceMinder(): Promise<ActionResult> {
  const s = await as('owner');
  if (!s) return refused(await actionRefusal(NOT_OWNER));
  const here = notHere();
  if (here) return here;
  const r = await s.db.rpc('serviceminder_disconnect');
  if (r.error) return refused(r.error.code === '42501' ? NOT_OWNER : `Disconnecting failed: ${r.error.message}`);
  revalidate();
  return done(`Disconnected. The key is deleted and nothing is read from ${SOURCE_LABEL} until it is connected again.`);
}

export type TestResult = { ok: true; test: Extract<TestOutcome, { ok: true }>; at: number } | Refused;

/** The days an update covers (14 back to 180 ahead) through the import's preview. Writes no appointment. */
export async function testServiceMinderConnectionNow(): Promise<TestResult> {
  const s = await as('owner');
  if (!s) return refused(await actionRefusal(NOT_OWNER));
  const here = notHere();
  if (here) return here;
  const test = await testServiceMinderConnection(productionSyncDeps());
  revalidatePath('/appointments/import');
  if (!test.ok) return refused(test.error);
  return { ok: true, test, at: Date.now() };
}

/** What the proposals part of a run did, in one sentence (after the appointments'); empty when it was not due. */
function proposalWords(out: RunOutcome): string {
  if (!out.ran || !out.proposals) return '';
  if (!out.proposals.ran) {
    if (out.proposals.why === 'busy') return ' The proposals were not read this time: another update is still reading them.';
    if (out.proposals.why === 'no_time') return ' The proposals were not read this time: the appointments took most of the time. They come with the next update.';
    return '';
  }
  const r = out.proposals.result;
  if (r.status === 'failed') return ` The proposals could not be read this time: ${r.error ?? 'no detail'} The appointments are not affected.`;
  const c = r.counts;
  const what = c ? `Proposals: ${c.added} new, ${c.changed} changed${c.possible ? `, ${c.possible} to choose on their jobs` : ''}.` : '';
  return ` ${what}${r.status === 'partial' && r.error ? ` ${r.error}` : ''}`.trimEnd();
}

/** What a run did, in one sentence. */
function runWords(out: RunOutcome): ActionResult {
  if (!out.ran) return refused(`An update is already running, one ran less than a minute ago, or automatic updates are off. Try again in a minute.`);
  const r = out.result;
  const counts = r.counts ? `${importCountsLine(r.counts)}.` : '';
  if (r.status === 'failed') return refused(r.error ?? 'The update did not work.');
  const choice = r.needs_choice && r.needs_choice.services.length + r.needs_choice.people.length > 0 ? ' Some names need a choice: see below.' : '';
  const proposals = proposalWords(out);
  if (r.status === 'partial') return done(`Updated from ${SOURCE_LABEL}: ${counts} ${r.error ?? ''}${choice}${proposals}`.replace(/\s+/g, ' ').trim());
  return done(`Updated from ${SOURCE_LABEL}: ${counts}${choice}${proposals}`);
}

/** Turns automatic updates on (the first update runs right away) or off. */
export async function setAutomaticUpdates(on: boolean): Promise<ActionResult> {
  const s = await as('owner');
  if (!s) return refused(await actionRefusal(NOT_OWNER));
  const here = notHere();
  if (here) return here;
  if (typeof on !== 'boolean') return refused('On or off?');
  const r = await s.db.rpc('appointment_sync_set_auto', { p_on: on });
  if (r.error) {
    if (r.error.code === '42501') return refused(NOT_OWNER);
    if (r.error.code === '22023') return refused('Test the connection first: automatic updates turn on after a test with the key saved now.');
    return refused(`That did not work: ${r.error.message}`);
  }
  revalidate();
  if (!on) return done(`Automatic updates are off. The appointments stay as they are; import a download by hand to change them.`);
  // Right away, whatever ran a moment ago: the owner just tested (Turn on again with this test too).
  const first = runWords(await runServiceMinderSync('now', productionSyncDeps(), TURN_ON));
  revalidate();
  return first.ok ? done(`Automatic updates are on. ${first.message ?? ''}`.trim()) : refused(`Automatic updates are on, but the first update did not work: ${first.error}`);
}

/** An update now, whatever the time since the last (still one at a time). */
export async function syncNow(): Promise<ActionResult> {
  const s = await as('owner', 'office');
  if (!s) return refused(await actionRefusal(NOT_STAFF));
  const here = notHere();
  if (here) return here;
  const out = runWords(await runServiceMinderSync('now', productionSyncDeps()));
  revalidate();
  return out;
}

const nameSchema = z.string().trim().min(1).max(300);
const choicesSchema = z.object({
  services: z.record(nameSchema, z.enum(APPOINTMENT_KINDS, { error: 'Choose Estimate visit, Install or Other for every service' })).default({}),
  people: z.record(nameSchema, z.guid({ error: 'A team member chosen is not valid. Reload the page.' }).nullable()).default({}),
});

/**
 * When choices just saved apply, if no update could run to apply them: one already running (it may
 * have read the choices before they were saved), automatic updates off (the next import by hand), or
 * not known.
 */
async function whenTheyApply(db: Db, one: boolean): Promise<string> {
  const them = one ? 'it' : 'them';
  const { status } = await loadSyncStatus(db);
  if (status && (!status.connected || !status.autoSync)) return `Automatic updates are off, so the next import of a download by hand applies ${them}.`;
  if (status?.runningSince) {
    return `An update was already running and may have read the choices before you saved: if ${one ? 'the name still waits' : 'the names still wait'} for a choice in a minute, tap Sync now.`;
  }
  return `The next update applies ${them}; tap Sync now in a minute to apply ${them} sooner.`;
}

/**
 * The office's choice for names new in ServiceMinder (a service's kind, a person's team member, or
 * "not on the team", which is saved too so the name is not asked about again), then an update that
 * applies them right away (CHOICES_SAVED: not held to Sync now's minute, as the update that listed
 * the names most likely ran a moment ago); if none could run, when they apply.
 */
export async function saveSyncChoices(fd: FormData): Promise<ActionResult> {
  const s = await as('owner', 'office');
  if (!s) return refused(await actionRefusal(NOT_STAFF));
  let raw: unknown;
  try {
    raw = JSON.parse(String(fd.get('choices') ?? '{}'));
  } catch {
    return refused('The choices could not be read. Reload the page and try again.');
  }
  const c = choicesSchema.safeParse(raw);
  if (!c.success) return refused(issuesMessage(c.error));
  const services = Object.entries(c.data.services).map(([name, kind]) => ({ name, kind }));
  const people = Object.entries(c.data.people).map(([name, profile_id]) => ({ name, profile_id }));
  if (services.length + people.length === 0) return refused('Choose for at least one name, then save.');
  for (const [table, rows] of [
    ['appointment_service_kinds', services],
    ['appointment_people', people],
  ] as const) {
    if (!rows.length) continue;
    const r = await s.db.from(table).upsert(rows as never, { onConflict: 'name' }).select('name');
    if (r.error) return refused(r.error.code === '42501' ? NOT_STAFF : `Saving the choices failed: ${r.error.message}`);
    if ((r.data ?? []).length !== rows.length) return refused(NOT_STAFF);
  }
  const saved = `Saved your choice for ${services.length + people.length === 1 ? 'that name' : `${services.length + people.length} names`}.`;
  const them = services.length + people.length === 1 ? 'it' : 'them';
  if (notHere()) {
    revalidate();
    return done(`${saved} The next update on the live app applies ${them}.`);
  }
  const out = await runServiceMinderSync('now', productionSyncDeps(), CHOICES_SAVED);
  revalidate();
  if (!out.ran) return done(`${saved} ${await whenTheyApply(s.db, services.length + people.length === 1)}`);
  const after = runWords(out);
  return after.ok ? done(`${saved} ${after.message ?? ''}`.trim()) : done(`${saved} The next update applies ${them}.`);
}

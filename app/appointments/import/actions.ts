'use server';
// The office's import of the scheduling system's appointment download (owner and office only).
//  - previewAppointmentImport: reads the file, applies the saved choices (and any made in the
//    preview), compares it with what is stored and answers the counts and every row, writing
//    nothing.
//  - saveAppointmentImport: reads the file again (rows from the browser are never used), saves the
//    office's choices with the signed-in user's client (RLS applies and the audit trigger records
//    who), then imports through import_appointments with the user's session (the database checks
//    the role again, records who imported and writes the appointments). Quotes, jobs and estimates
//    are never written here.
// Every refusal goes through actionRefusal: while Koala cannot be reached, nothing was saved is said
// in those words, not "only the office".
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { failure, issuesMessage, type ActionResult } from '@/lib/admin/forms';
import { applyMappings, diffAgainstExisting, importHeader, suggestWindow, type ImportWindow } from '@/lib/appointments/plan';
import { parseServiceMinderExport } from '@/lib/appointments/serviceminder';
import { BUSINESS_TIME_ZONE, businessDate } from '@/lib/format';
import {
  buildPreview,
  byteLength,
  mappingWrites,
  parseChoices,
  saveImportSchema,
  savedMessage,
  settingsFromSaved,
  settingsWithChoices,
  tooBigMessage,
  tooManyRowsMessage,
  type ImportChoices,
  type ImportPreview,
  type SaveImportInput,
} from '@/lib/office/appointmentImport';
import type { ImportCounts } from '@/lib/office/appointments';
import { actionRefusal } from '@/lib/server/actionAuth';
import { getSessionProfile, type SessionProfile } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { loadExisting, loadImportContext } from '@/lib/appointments/importData';

type Db = Awaited<ReturnType<typeof createClient>>;

const NOT_STAFF = 'Only the office or the owner can import appointments.';

type Refused = Extract<ActionResult, { ok: false }>;
export type PreviewResult = { ok: true; preview: ImportPreview; at: number } | Refused;
export type SaveResult = { ok: true; message: string; counts: ImportCounts; rowCount: number; at: number } | Refused;

/** failure() as the refusal half of these actions' answers (they answer more than a message). */
const refused = (error: string) => failure(error) as Refused;

async function staff(): Promise<{ db: Db; profile: SessionProfile } | null> {
  const profile = await getSessionProfile();
  if (!profile || (profile.role !== 'owner' && profile.role !== 'office')) return null;
  return { db: await createClient(), profile };
}

/** The file from the form: its text (`text`, or the file itself as `file`) and its name. */
async function readUpload(fd: FormData): Promise<{ ok: true; text: string; filename: string | null } | { ok: false; error: string }> {
  const raw = fd.get('text') ?? fd.get('file');
  const named = fd.get('filename');
  let filename = typeof named === 'string' && named.trim() ? named.trim().slice(0, 255) : null;
  let text: string;
  if (typeof raw === 'string') text = raw;
  else if (raw instanceof Blob) {
    const big = tooBigMessage(raw.size);
    if (big) return { ok: false, error: big };
    text = await raw.text();
    if (!filename && 'name' in raw && typeof raw.name === 'string') filename = raw.name.slice(0, 255) || null;
  } else return { ok: false, error: 'Choose the CSV file to import.' };
  if (text.trim() === '') return { ok: false, error: 'This file is empty. Download the appointments again and choose that file.' };
  const big = tooBigMessage(byteLength(text));
  return big ? { ok: false, error: big } : { ok: true, text, filename };
}

const dayOf = (iso: string) => businessDate(iso, BUSINESS_TIME_ZONE) ?? iso.slice(0, 10);

/**
 * The preview: counts (added, updated, unchanged, removed), every row with its kind, team member,
 * crew and status, the appointments the import would mark removed, every service, person and part
 * with the current choice, and the file's problems. Writes nothing.
 */
export async function previewAppointmentImport(fd: FormData): Promise<PreviewResult> {
  const s = await staff();
  if (!s) return refused(await actionRefusal(NOT_STAFF));
  const upload = await readUpload(fd);
  if (!upload.ok) return refused(upload.error);
  const c = parseChoices(fd.get('choices'));
  if (!c.ok) return refused(c.error);
  const choices: ImportChoices = c.choices;

  const parse = parseServiceMinderExport(upload.text, { timeZone: BUSINESS_TIME_ZONE });
  const many = tooManyRowsMessage(parse.rows.length);
  if (many) return refused(many);

  const ctx = await loadImportContext(s.db);
  if (!ctx.ok) return refused(ctx.error);
  const { saved, profiles, crews, crewMembers } = ctx.context;
  const plan = applyMappings(parse, settingsWithChoices(settingsFromSaved(saved), choices), profiles, crewMembers, crews);

  const suggested = suggestWindow(upload.filename, parse.firstDay, parse.lastDay);
  const window: ImportWindow | null = choices.window ?? (suggested ? { start: suggested.start, end: suggested.end } : null);
  const windowFrom = choices.window ? 'chosen' : (suggested?.from ?? null);

  let diff = null;
  if (window && plan.rows.length > 0) {
    const existing = await loadExisting(
      s.db,
      plan.rows.map((r) => r.row.external_id),
      window,
    );
    if (!existing.ok) return refused(existing.error);
    diff = diffAgainstExisting(
      plan.rows.map((r) => r.row),
      existing.rows,
      window,
      { timeZone: BUSINESS_TIME_ZONE },
    );
  }

  const preview = buildPreview({ filename: upload.filename, parse, plan, diff, window, windowFrom, profiles, choices, dayOf });
  return { ok: true, preview, at: Date.now() };
}

const importResultSchema = z.object({
  import_id: z.guid(),
  added: z.coerce.number().int(),
  updated: z.coerce.number().int(),
  unchanged: z.coerce.number().int(),
  removed: z.coerce.number().int(),
});

/**
 * A save sent as a form (the screen sends one: the file's text travels as it is, where an object
 * argument would be escaped and could pass the 1 MB body limit): `text`, `filename` and `choices`
 * (JSON: window, services, people, hiddenParts).
 */
function saveInputFromForm(fd: FormData): unknown {
  const text = fd.get('text');
  const filename = fd.get('filename');
  const raw = fd.get('choices');
  let choices: unknown = {};
  try {
    choices = typeof raw === 'string' && raw ? JSON.parse(raw) : {};
  } catch {
    choices = null;
  }
  return { ...(choices && typeof choices === 'object' ? choices : {}), text: typeof text === 'string' ? text : undefined, filename: typeof filename === 'string' ? filename : null };
}

/**
 * Saves the import: the file is read again here, the office's choices are saved (only those that
 * changed), and import_appointments adds, updates and marks removed. Answers the counts. Takes the
 * form the screen sends, or the same fields as an object.
 */
export async function saveAppointmentImport(input: FormData | SaveImportInput): Promise<SaveResult> {
  const s = await staff();
  if (!s) return refused(await actionRefusal(NOT_STAFF));
  const parsedInput = saveImportSchema.safeParse(input instanceof FormData ? saveInputFromForm(input) : input);
  if (!parsedInput.success) return refused(issuesMessage(parsedInput.error));
  const { text, window, services, people, hiddenParts } = parsedInput.data;
  const filename = parsedInput.data.filename?.trim() || null;

  const big = tooBigMessage(byteLength(text));
  if (big) return refused(big);
  const parse = parseServiceMinderExport(text, { timeZone: BUSINESS_TIME_ZONE });
  const many = tooManyRowsMessage(parse.rows.length);
  if (many) return refused(many);
  // An import with no rows would mark every appointment in the window removed.
  if (parse.rows.length === 0) return refused('No appointment in this file could be read, so nothing was imported.');

  const ctx = await loadImportContext(s.db);
  if (!ctx.ok) return refused(`${ctx.error} Nothing was imported.`);
  const { saved, profiles, crews, crewMembers } = ctx.context;
  const known = new Set(profiles.map((p) => p.id.toLowerCase()));
  const gone = Object.entries(people).find(([, id]) => id !== null && !known.has(id.toLowerCase()));
  if (gone) return refused(`The team member chosen for ${gone[0]} is no longer on the team. Choose again, then save.`);

  // The office's choices first, with the user's client (the audit names them).
  const writes = mappingWrites({ parse, choices: { services, people, hiddenParts }, saved, profiles });
  const wrote = await saveChoices(s.db, writes);
  if (!wrote.ok) return refused(wrote.error);

  const plan = applyMappings(parse, settingsWithChoices(settingsFromSaved(saved), { services, people, hiddenParts }), profiles, crewMembers, crews);
  const header = importHeader({ filename, window, timeZone: BUSINESS_TIME_ZONE, problems: [...parse.problems, ...plan.problems] });
  const res = await s.db.rpc('import_appointments', { p_import: header, p_rows: plan.rows.map((r) => r.row) });
  if (res.error) {
    if (res.error.code === '42501') return refused(NOT_STAFF);
    if (res.error.code === '22023') return refused(`The import was refused: ${res.error.message}. Nothing was imported.`);
    return refused(`Importing failed: ${res.error.message}. Nothing was imported.`);
  }
  const r = importResultSchema.safeParse(res.data);
  if (!r.success) return refused('The import ran but its answer could not be read. Reload the appointments to see what was saved.');

  revalidatePath('/appointments');
  revalidatePath('/appointments/import');
  const counts = { added: r.data.added, updated: r.data.updated, unchanged: r.data.unchanged, removed: r.data.removed };
  return { ok: true, message: savedMessage(parse.rows.length, counts), counts, rowCount: parse.rows.length, at: Date.now() };
}

/** Writes the changed choices. A write the database's rules silence is a refusal (only the office or the owner). */
async function saveChoices(db: Db, w: ReturnType<typeof mappingWrites>): Promise<{ ok: true } | { ok: false; error: string }> {
  const failed = (what: string, e: { code?: string; message: string }) => ({
    ok: false as const,
    error: e.code === '42501' ? NOT_STAFF : `Saving ${what} failed: ${e.message}. Nothing was imported.`,
  });
  if (w.services.length) {
    const r = await db.from('appointment_service_kinds').upsert(w.services, { onConflict: 'name' }).select('name');
    if (r.error) return failed('the service kinds', r.error);
    if ((r.data ?? []).length !== w.services.length) return { ok: false, error: NOT_STAFF };
  }
  if (w.people.length) {
    const r = await db.from('appointment_people').upsert(w.people, { onConflict: 'name' }).select('name');
    if (r.error) return failed('the team members', r.error);
    if ((r.data ?? []).length !== w.people.length) return { ok: false, error: NOT_STAFF };
  }
  if (w.parts.length) {
    // Shown parts are saved too (hidden: false), so "crews see it" is kept for the next file.
    const r = await db.from('appointment_hidden_parts').upsert(w.parts, { onConflict: 'name' }).select('name');
    if (r.error) return failed('the parts crews see', r.error);
    if ((r.data ?? []).length !== w.parts.length) return { ok: false, error: NOT_STAFF };
  }
  return { ok: true };
}

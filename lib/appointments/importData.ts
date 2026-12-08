import 'server-only';
// Reads for the appointment import (owner and office, through the signed-in user's client) and the
// automatic update (the server's client): the saved choices (appointment_service_kinds,
// appointment_people, appointment_hidden_parts), the team and its crews (never a crew's cost
// columns), and the stored appointments a preview compares the file with. Parsed at the boundary.
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  APPOINTMENT_KINDS,
  EXISTING_APPOINTMENT_COLUMNS,
  existingAppointmentSchema,
  type CrewLite,
  type CrewMemberLite,
  type ExistingAppointment,
  type ImportWindow,
  type ProfileLite,
} from './plan';
import { SOURCE } from './serviceminder';
import { addDays, nyStartOfDay } from '@/lib/jobs/dates';
import { fetchRows } from '@/lib/jobs/officeList';
import type { SavedMappings } from '@/lib/office/appointmentImport';

/** The signed-in user's client (RLS) or the server's (service role, for the automatic update). */
type Db = SupabaseClient;

const ROLES = ['owner', 'office', 'estimator', 'crew'] as const;

const servicesSchema = z.array(z.object({ name: z.string(), kind: z.enum(APPOINTMENT_KINDS) }));
const peopleSchema = z.array(z.object({ name: z.string(), profile_id: z.guid().nullable() }));
const partsSchema = z.array(z.object({ name: z.string(), hidden: z.boolean() }));
const profilesSchema = z.array(z.object({ id: z.guid(), full_name: z.string(), role: z.enum(ROLES), active: z.boolean() }));
const crewsSchema = z.array(z.object({ id: z.guid(), name: z.string(), active: z.boolean() }));
const membersSchema = z.array(z.object({ crew_id: z.guid(), profile_id: z.guid() }));

export interface ImportContext {
  saved: SavedMappings;
  profiles: ProfileLite[];
  crews: CrewLite[];
  crewMembers: CrewMemberLite[];
}

/** The saved choices, the team and the crews; an error names what did not load. */
export async function loadImportContext(db: Db): Promise<{ ok: true; context: ImportContext } | { ok: false; error: string }> {
  try {
    const [services, people, parts, profiles, crews, members] = await Promise.all([
      db.from('appointment_service_kinds').select('name, kind').order('name'),
      db.from('appointment_people').select('name, profile_id').order('name'),
      db.from('appointment_hidden_parts').select('name, hidden').order('name'),
      db.from('profiles').select('id, full_name, role, active').order('full_name'),
      db.from('crews').select('id, name, active').order('name'),
      db.from('crew_members').select('crew_id, profile_id'),
    ]);
    const failed = [
      ['the saved services', services.error],
      ['the saved people', people.error],
      ['the saved parts', parts.error],
      ['the team', profiles.error],
      ['the crews', crews.error],
      ['the crew members', members.error],
    ].find(([, e]) => e);
    if (failed) return { ok: false, error: `Loading ${failed[0]} failed: ${(failed[1] as { message: string }).message}` };

    const s = servicesSchema.safeParse(services.data ?? []);
    const pe = peopleSchema.safeParse(people.data ?? []);
    const pa = partsSchema.safeParse(parts.data ?? []);
    const pr = profilesSchema.safeParse(profiles.data ?? []);
    const c = crewsSchema.safeParse(crews.data ?? []);
    const m = membersSchema.safeParse(members.data ?? []);
    if (!s.success || !pe.success || !pa.success || !pr.success || !c.success || !m.success) {
      return { ok: false, error: 'Unexpected data from the server for the team or the saved choices.' };
    }
    return {
      ok: true,
      context: {
        saved: {
          services: s.data,
          people: pe.data.map((p) => ({ name: p.name, profileId: p.profile_id })),
          parts: pa.data,
        },
        profiles: pr.data.map((p) => ({ id: p.id, fullName: p.full_name, role: p.role, active: p.active })),
        crews: c.data,
        crewMembers: m.data.map((x) => ({ crewId: x.crew_id, profileId: x.profile_id })),
      },
    };
  } catch (e) {
    return { ok: false, error: `Loading the team and the saved choices failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * The stored appointments of this download's source on the window's days that an import named
 * `filename` (the automatic update's) marked removed: the last import that wrote them is that one.
 */
export async function loadRemovedByImport(db: Db, window: ImportWindow, filename: string): Promise<{ ok: true; rows: ExistingAppointment[] } | { ok: false; error: string }> {
  try {
    const { rows } = await fetchRows(
      (a, b) =>
        db
          .from('appointments')
          .select(`${EXISTING_APPOINTMENT_COLUMNS}, appointment_imports!inner(filename)`, { count: 'exact' })
          .eq('source', SOURCE)
          .eq('status', 'removed')
          .eq('appointment_imports.filename', filename)
          .gte('starts_at', nyStartOfDay(window.start).toISOString())
          .lt('starts_at', nyStartOfDay(addDays(window.end, 1)).toISOString())
          .order('starts_at')
          .order('id')
          .range(a, b),
      null,
    );
    const parsed = z.array(existingAppointmentSchema).safeParse(rows);
    if (!parsed.success) return { ok: false, error: 'Unexpected data from the server for the removed appointments.' };
    return { ok: true, rows: parsed.data };
  } catch (e) {
    return { ok: false, error: `Loading the removed appointments failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Ids per request (the list goes in the URL). */
const ID_CHUNK = 100;
const PARALLEL = 4;

/**
 * The stored appointments of this download's source the preview compares the file with: every one
 * the file lists (wherever it now is), and every scheduled one on a day in the window (those the
 * file does not list will be marked removed).
 */
export async function loadExisting(db: Db, externalIds: readonly string[], window: ImportWindow): Promise<{ ok: true; rows: ExistingAppointment[] } | { ok: false; error: string }> {
  try {
    const chunks: string[][] = [];
    for (let i = 0; i < externalIds.length; i += ID_CHUNK) chunks.push(externalIds.slice(i, i + ID_CHUNK) as string[]);
    // A few requests at a time: a 5,000-row file is 50 of them.
    const byId = (async () => {
      const out: unknown[] = [];
      for (let i = 0; i < chunks.length; i += PARALLEL) {
        const pages = await Promise.all(
          chunks.slice(i, i + PARALLEL).map(async (ids) => {
            const r = await db.from('appointments').select(EXISTING_APPOINTMENT_COLUMNS).eq('source', SOURCE).in('external_id', ids);
            if (r.error) throw new Error(r.error.message);
            return (r.data ?? []) as unknown[];
          }),
        );
        out.push(...pages.flat());
      }
      return out;
    })();
    const from = nyStartOfDay(window.start).toISOString();
    const to = nyStartOfDay(addDays(window.end, 1)).toISOString();
    const inWindow = fetchRows(
      (a, b) =>
        db
          .from('appointments')
          .select(EXISTING_APPOINTMENT_COLUMNS, { count: 'exact' })
          .eq('source', SOURCE)
          .eq('status', 'scheduled')
          .gte('starts_at', from)
          .lt('starts_at', to)
          .order('starts_at')
          .order('id')
          .range(a, b),
      null,
    ).then((r) => r.rows);
    const lists = await Promise.all([byId, inWindow]);
    const parsed = z.array(existingAppointmentSchema).safeParse(lists.flat());
    if (!parsed.success) return { ok: false, error: 'Unexpected data from the server for the stored appointments.' };
    const seen = new Map<string, ExistingAppointment>();
    for (const r of parsed.data) seen.set(r.id, r);
    return { ok: true, rows: [...seen.values()] };
  } catch (e) {
    return { ok: false, error: `Loading the stored appointments failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

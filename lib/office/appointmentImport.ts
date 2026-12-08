// The office's import of the scheduling system's appointment download (app/appointments/import):
// what the preview shows (counts, one line per appointment, the appointments the import will mark
// removed, every service, person and part in the file with the current choice), the choices the
// office sends back, and which saved choices a save changes. The parsing and the mapping are
// lib/appointments (serviceminder.ts, plan.ts); the database does the import
// (import_appointments). Pure.

import { z } from 'zod';
import { issuesMessage } from '@/lib/admin/forms';
import { plural } from '@/lib/format';
import { ROLE_LABELS } from '@/lib/nav';
import type { Role } from '@/lib/pricing/policy';
import {
  APPOINTMENT_KINDS,
  importWindowSchema,
  matchPerson,
  NO_SETTINGS,
  resolveService,
  type AppointmentKind,
  type ImportDiff,
  type ImportSettings,
  type ImportWindow,
  type MappingPlan,
  type MatchHow,
  type ProfileLite,
  type RowStatus,
} from '@/lib/appointments/plan';
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, nameKey, SOURCE_LABEL, type ImportProblem, type ServiceMinderParse } from '@/lib/appointments/serviceminder';
import type { ImportCounts } from './appointments';

/** The preview lists at most this many appointments (the counts always cover the whole file). */
export const MAX_PREVIEW_ROWS = 500;

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** The file's size in bytes, as the server receives it (UTF-8). */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

const kb = (bytes: number) => `${Math.ceil(bytes / 1024).toLocaleString('en-US')} KB`;

/** Why a file is too big to import, or null. */
export function tooBigMessage(bytes: number): string | null {
  return bytes > MAX_IMPORT_BYTES
    ? `This file is ${kb(bytes)}; one import takes at most ${kb(MAX_IMPORT_BYTES)}. Download fewer days from ${SOURCE_LABEL} (a month at a time) and import each file. Nothing was imported.`
    : null;
}

/** Why a file has too many appointments to import, or null. */
export function tooManyRowsMessage(rows: number): string | null {
  return rows > MAX_IMPORT_ROWS
    ? `This file has ${rows.toLocaleString('en-US')} appointments; one import takes at most ${MAX_IMPORT_ROWS.toLocaleString('en-US')}. Download fewer days from ${SOURCE_LABEL} and import each file. Nothing was imported.`
    : null;
}

// ---------------------------------------------------------------------------
// The office's choices
// ---------------------------------------------------------------------------

const nameSchema = z.string().trim().min(1).max(300);

/**
 * What the office chose in the preview: the window of days, each service's kind, each person's team
 * member (null: not on the team) and the parts crews do not see. A preview may send some or none
 * (the saved choices and the guesses fill the rest); a save sends them all.
 */
export const importChoicesSchema = z.object({
  window: importWindowSchema.nullable().optional(),
  services: z.record(nameSchema, z.enum(APPOINTMENT_KINDS, { error: 'Choose Estimate visit, Install or Other for every service' })).optional(),
  people: z.record(nameSchema, z.guid({ error: 'A team member chosen in the preview is not valid. Reload the preview.' }).nullable()).optional(),
  hiddenParts: z.array(nameSchema).max(2000).optional(),
});
export type ImportChoices = z.infer<typeof importChoicesSchema>;

/** A save: the file again (the server reads it again; rows from the browser are never used) and every choice. */
export const saveImportSchema = z.object({
  text: z.string({ error: 'Choose the file to import.' }).min(1, 'Choose the file to import.'),
  filename: z.string().max(255).nullable().optional(),
  window: importWindowSchema,
  services: importChoicesSchema.shape.services.unwrap(),
  people: importChoicesSchema.shape.people.unwrap(),
  hiddenParts: importChoicesSchema.shape.hiddenParts.unwrap(),
});
export type SaveImportInput = z.input<typeof saveImportSchema>;

/** The choices sent with a preview (a JSON form field), read; nothing sent is no choices. */
export function parseChoices(raw: unknown): { ok: true; choices: ImportChoices } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, choices: {} };
  let value: unknown;
  try {
    value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { ok: false, error: 'The choices could not be read. Reload the page and try again.' };
  }
  const r = importChoicesSchema.safeParse(value);
  return r.success ? { ok: true, choices: r.data } : { ok: false, error: issuesMessage(r.error) };
}

/** The value chosen for a name: its own spelling first, else any spelling that matches ignoring case and spaces. */
function chosen<T>(map: Readonly<Record<string, T>> | undefined, name: string): { found: true; value: T } | { found: false } {
  if (!map) return { found: false };
  if (Object.hasOwn(map, name)) return { found: true, value: map[name] as T };
  const key = nameKey(name);
  for (const [k, v] of Object.entries(map)) if (nameKey(k) === key) return { found: true, value: v };
  return { found: false };
}

/** The saved choices with the office's choices in the preview on top (theirs win). */
export function settingsWithChoices(saved: ImportSettings, choices: ImportChoices): ImportSettings {
  return {
    services: { ...saved.services, ...(choices.services ?? {}) },
    people: { ...saved.people, ...(choices.people ?? {}) },
    parts: saved.parts,
    hiddenParts: choices.hiddenParts ?? saved.hiddenParts,
  };
}

// ---------------------------------------------------------------------------
// Saved choices (appointment_service_kinds, appointment_people, appointment_hidden_parts)
// ---------------------------------------------------------------------------

export interface SavedMappings {
  services: ReadonlyArray<{ name: string; kind: AppointmentKind }>;
  people: ReadonlyArray<{ name: string; profileId: string | null }>;
  /** appointment_hidden_parts: each part the office chose about, hidden from crews or shown to them. */
  parts: ReadonlyArray<{ name: string; hidden: boolean }>;
}

export const NO_SAVED_MAPPINGS: SavedMappings = { services: [], people: [], parts: [] };

/** The saved rows as the plan reads them. A part with no saved choice: the default money words decide. */
export function settingsFromSaved(saved: SavedMappings): ImportSettings {
  return {
    services: Object.fromEntries(saved.services.map((s) => [s.name, s.kind])),
    people: Object.fromEntries(saved.people.map((p) => [p.name, p.profileId])),
    parts: Object.fromEntries(saved.parts.map((p) => [p.name, p.hidden])),
    hiddenParts: null,
  };
}

export interface MappingWrites {
  /** Rows to upsert by name (a saved name keeps its saved spelling, so it is updated, not doubled). */
  services: Array<{ name: string; kind: AppointmentKind }>;
  people: Array<{ name: string; profile_id: string | null }>;
  /** Each part's choice (hidden from crews, or shown) where none is saved or it changed. */
  parts: Array<{ name: string; hidden: boolean }>;
}

/**
 * Which saved choices a save changes, so only those rows are written (each write is audited):
 *  - every service in the file, with the kind the office chose (a confirmed guess is saved too, so
 *    the next file shows the service as known);
 *  - every person in the file whose choice is a team member, or who was saved before, or whom the
 *    office took off a match ("not on the team"); a name nobody matched and nobody chose stays
 *    unsaved, so it is asked about again;
 *  - every part in the file, hidden from crews or shown to them (showing is a choice too: kept for
 *    the next file, never mistaken for "nothing chosen yet").
 * Rows equal to what is saved are left alone.
 */
export function mappingWrites(args: {
  parse: Pick<ServiceMinderParse, 'serviceNames' | 'peopleNames' | 'partNames'>;
  choices: Required<Pick<ImportChoices, 'services' | 'people' | 'hiddenParts'>>;
  saved: SavedMappings;
  profiles: readonly ProfileLite[];
}): MappingWrites {
  const { parse, choices, saved, profiles } = args;
  const savedSettings = settingsFromSaved(saved);
  const byKey = <T extends { name: string }>(rows: readonly T[], name: string) => rows.find((r) => r.name === name) ?? rows.find((r) => nameKey(r.name) === nameKey(name));

  const services: MappingWrites['services'] = [];
  for (const name of parse.serviceNames) {
    const c = chosen(choices.services, name);
    const kind = c.found ? c.value : resolveService(name, savedSettings).kind;
    const row = byKey(saved.services, name);
    if (row && row.kind === kind) continue;
    services.push({ name: row?.name ?? name, kind });
  }

  const people: MappingWrites['people'] = [];
  for (const name of parse.peopleNames) {
    const c = chosen(choices.people, name);
    if (!c.found) continue;
    const row = byKey(saved.people, name);
    if (row) {
      if ((row.profileId ?? null)?.toLowerCase() !== c.value?.toLowerCase()) people.push({ name: row.name, profile_id: c.value });
      continue;
    }
    const auto = matchPerson(name, profiles, NO_SETTINGS, parse.peopleNames).profileId;
    if (c.value === null && auto === null) continue;
    people.push({ name, profile_id: c.value });
  }

  const hidden = new Set(choices.hiddenParts.map(nameKey));
  const parts: MappingWrites['parts'] = [];
  for (const name of parse.partNames) {
    const want = hidden.has(nameKey(name));
    // Every saved spelling of the name keeps the same choice.
    const rows = saved.parts.filter((r) => nameKey(r.name) === nameKey(name));
    if (rows.length === 0) parts.push({ name, hidden: want });
    for (const r of rows) if (r.hidden !== want && !parts.some((x) => x.name === r.name)) parts.push({ name: r.name, hidden: want });
  }
  return { services, people, parts };
}

/** True when a save writes nothing to the saved choices. */
export function noWrites(w: MappingWrites): boolean {
  return w.services.length + w.people.length + w.parts.length === 0;
}

// ---------------------------------------------------------------------------
// The preview
// ---------------------------------------------------------------------------

export interface PreviewRow {
  externalId: string;
  /** The spreadsheet row. */
  line: number;
  /** The business day (YYYY-MM-DD) and the instant. */
  day: string;
  startsAt: string;
  customer: string;
  city: string | null;
  service: string;
  kind: AppointmentKind;
  /** The team member it is assigned to (estimate visits and other), by name. */
  assigned: string | null;
  /** The name the file gives, when it matches nobody on the team. */
  agentName: string | null;
  /** Installs: the crew, or null (then crews do not see it). */
  crew: string | null;
  status: RowStatus;
}

export interface RemovedRow {
  id: string;
  externalId: string;
  day: string;
  startsAt: string;
  customer: string;
  service: string;
}

export interface ServiceOption {
  name: string;
  kind: AppointmentKind;
  /** Chosen before (saved) or in this preview, else the guess. */
  saved: boolean;
  guess: AppointmentKind;
  /** Appointments in the file with this service. */
  count: number;
}

export interface PersonOption {
  name: string;
  profileId: string | null;
  fullName: string | null;
  how: MatchHow;
  count: number;
}

export interface PartOption {
  name: string;
  hidden: boolean;
  defaultHidden: boolean;
}

export interface TeamOption {
  id: string;
  /** "Riley Example · Crew"; "(no longer active)" for someone chosen before who left. */
  label: string;
  role: Role;
}

export interface ImportPreview {
  filename: string | null;
  /** Appointments read from the file (problems not counted). */
  rowCount: number;
  /** Rows the file lists as cancelled (its status column): left out, as if not listed. */
  cancelled: number;
  counts: ImportCounts;
  /** The days the import speaks for (null when neither the file name nor the rows give one). */
  window: ImportWindow | null;
  /** Where the window came from: the file name's month, the file's first and last day, or the office. */
  windowFrom: 'filename' | 'rows' | 'chosen' | null;
  /** Appointments in the file outside the window (saved all the same; they cannot mark others removed). */
  outsideWindow: number;
  rows: PreviewRow[];
  services: ServiceOption[];
  people: PersonOption[];
  parts: PartOption[];
  team: TeamOption[];
  removed: RemovedRow[];
  problems: ImportProblem[];
  /** Why the import cannot be saved as it is, or null. */
  cannotSave: string | null;
}

const ROLE_ORDER: Record<Role, number> = { estimator: 0, crew: 1, office: 2, owner: 3 };

/** Everyone the office can pick for a name: the active team, and anyone chosen now who is no longer active. */
export function teamOptions(profiles: readonly ProfileLite[], chosenIds: ReadonlySet<string>): TeamOption[] {
  return profiles
    .filter((p) => p.active || chosenIds.has(p.id))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.fullName.localeCompare(b.fullName, 'en'))
    .map((p) => ({ id: p.id, role: p.role, label: `${p.fullName} · ${ROLE_LABELS[p.role]}${p.active ? '' : ' (no longer active)'}` }));
}

const countBy = <T>(values: readonly T[], key: (v: T) => string) => {
  const m = new Map<string, number>();
  for (const v of values) m.set(key(v), (m.get(key(v)) ?? 0) + 1);
  return m;
};

/**
 * Everything the preview shows, from the parsed file, its plan with the current choices and the
 * diff against what is stored (null when nothing could be compared: no rows, or no window).
 */
export function buildPreview<E extends { id: string; external_id: string; starts_at: string; customer_name?: unknown; service?: unknown }>(args: {
  filename: string | null;
  parse: ServiceMinderParse;
  plan: MappingPlan;
  diff: ImportDiff<E> | null;
  window: ImportWindow | null;
  windowFrom: ImportPreview['windowFrom'];
  profiles: readonly ProfileLite[];
  choices: ImportChoices;
  /** The business day of an instant (the business time zone). */
  dayOf: (iso: string) => string;
}): ImportPreview {
  const { parse, plan, diff, window } = args;
  const serviceCount = countBy(parse.rows, (r) => nameKey(r.service));
  const personCount = countBy(
    parse.rows.flatMap((r) => [...(r.agentName ? [r.agentName] : []), ...r.additionalAgents]),
    nameKey,
  );
  const ordered = [...plan.rows].sort((a, b) => Date.parse(a.row.starts_at) - Date.parse(b.row.starts_at) || a.line - b.line);

  const rows: PreviewRow[] = ordered.slice(0, MAX_PREVIEW_ROWS).map((p) => ({
    externalId: p.row.external_id,
    line: p.line,
    day: p.localDay,
    startsAt: p.row.starts_at,
    customer: p.row.customer_name ?? `Appointment ${p.row.external_id}`,
    city: p.row.city,
    service: p.row.service,
    kind: p.row.kind,
    assigned: p.assignedName,
    agentName: p.assignedName ? null : p.row.agent_name,
    crew: p.crewName,
    status: diff?.status[p.row.external_id] ?? 'new',
  }));

  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const removed: RemovedRow[] = (diff?.removedRows ?? []).map((e) => ({
    id: e.id,
    externalId: e.external_id,
    day: args.dayOf(e.starts_at),
    startsAt: e.starts_at,
    customer: text(e.customer_name) ?? `Appointment ${e.external_id}`,
    service: text(e.service) ?? '',
  }));

  const chosenServices = new Set(Object.keys(args.choices.services ?? {}).map(nameKey));
  const services: ServiceOption[] = plan.services.map((s) => ({
    name: s.name,
    kind: s.kind,
    saved: s.saved || chosenServices.has(nameKey(s.name)),
    guess: s.guess,
    count: serviceCount.get(nameKey(s.name)) ?? 0,
  }));
  const people: PersonOption[] = plan.people.map((p) => ({ ...p, count: personCount.get(nameKey(p.name)) ?? 0 }));
  const chosenIds = new Set(people.map((p) => p.profileId).filter((id): id is string => id !== null));

  const outsideWindow = window ? parse.rows.filter((r) => r.localDay < window.start || r.localDay > window.end).length : 0;
  const cannotSave =
    parse.rows.length === 0
      ? 'No appointment in this file could be read, so there is nothing to import. Check the problems below, or download the file again.'
      : !window
        ? 'Choose the first and last day this file covers.'
        : null;

  return {
    filename: args.filename,
    rowCount: parse.rows.length,
    cancelled: parse.cancelled.length,
    counts: diff ? { added: diff.added, updated: diff.updated, unchanged: diff.unchanged, removed: diff.removed } : { added: parse.rows.length, updated: 0, unchanged: 0, removed: 0 },
    window,
    windowFrom: window ? args.windowFrom : null,
    outsideWindow,
    rows,
    services,
    people,
    parts: plan.parts,
    team: teamOptions(args.profiles, chosenIds),
    removed,
    problems: [...parse.problems, ...plan.problems].sort((a, b) => a.line - b.line),
    cannotSave,
  };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** The status tag on a preview row. */
export const ROW_STATUS_LABELS: Readonly<Record<RowStatus, string>> = { new: 'New', changed: 'Changed', same: 'Same' };

/** How a person was matched, for the preview. */
export const MATCH_LABELS: Readonly<Record<MatchHow, string>> = {
  saved: 'Chosen before',
  exact: 'Matched by full name',
  'first-name': 'Matched by first name',
  ambiguous: 'Several could be meant: choose',
  none: 'Not matched: choose',
};

/** "Imported 10 appointments: 3 added · 1 updated · 6 unchanged · 0 removed." */
export function savedMessage(rowCount: number, c: ImportCounts): string {
  return `Imported ${plural(rowCount, 'appointment')}: ${c.added} added · ${c.updated} updated · ${c.unchanged} unchanged · ${c.removed} removed.`;
}

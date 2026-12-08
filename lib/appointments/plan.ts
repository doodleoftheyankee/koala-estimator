// From a parsed download (serviceminder.ts) to the rows the database import takes
// (appointments_apply_import in supabase/migrations/20261201000001_appointments.sql), with the
// office's choices applied: which kind each service is, who each person in the file is on the team,
// which crew an install is for and which parts crews see. Also the preview's counts against what is
// already stored, and the window of days the file speaks for. Every name (service, person, part) is
// the franchise's data: the only words in code are generic ones. Pure.

import { z } from 'zod';
import { businessDate } from '@/lib/format';
import { addDays, daysBetween, formatYmd, isYmd } from '@/lib/jobs/dates';
import type { Role } from '@/lib/pricing/policy';
import { SOURCE, nameKey, type ImportProblem, type ParsedAppointment } from './serviceminder';

export const APPOINTMENT_KINDS = ['estimate', 'install', 'other'] as const;
export type AppointmentKind = (typeof APPOINTMENT_KINDS)[number];

/** The kind tag on lists and in the preview. */
export const KIND_LABELS: Readonly<Record<AppointmentKind, string>> = { estimate: 'Estimate visit', install: 'Install', other: 'Other' };

/**
 * What the office chose on earlier imports (appointment_service_kinds, appointment_people,
 * appointment_hidden_parts), keyed by the name as the file writes it (matched ignoring case and
 * repeated spaces). A saved choice always wins over a guess.
 */
export interface ImportSettings {
  /** Service name -> kind. */
  services: Readonly<Record<string, AppointmentKind>>;
  /** Person's name in the file -> team member (profile id), or null for "nobody on the team". */
  people: Readonly<Record<string, string | null>>;
  /**
   * Part name -> the office's choice: true, crews do not see it; false, they do (even a line about
   * money, shown on purpose). A part with no choice yet: defaultHiddenParts decides, whatever else
   * is saved.
   */
  parts: Readonly<Record<string, boolean>>;
  /**
   * The parts hidden in this preview (it sends its choice for every part in the file: listed is
   * hidden, the rest shown), or null: the saved choices and the defaults decide.
   */
  hiddenParts: readonly string[] | null;
}

export const NO_SETTINGS: ImportSettings = { services: {}, people: {}, parts: {}, hiddenParts: null };

/** The team, as profiles(id, full_name, role, active). */
export interface ProfileLite {
  id: string;
  fullName: string;
  role: Role;
  active: boolean;
}

/** crew_members(crew_id, profile_id). */
export interface CrewMemberLite {
  crewId: string;
  profileId: string;
}

/** crews(id, name, active): never its cost columns. */
export interface CrewLite {
  id: string;
  name: string;
  active: boolean;
}

/**
 * One appointments row as appointments_apply_import receives it (p_rows): the table's own column
 * names. The import's source is in p_import; status, estimate_id, content_hash and the import id
 * are the database's (an import never touches estimate_id).
 */
export interface AppointmentImportRow {
  external_id: string;
  external_contact_id: string | null;
  service: string;
  kind: AppointmentKind;
  /** ISO 8601 instant. */
  starts_at: string;
  duration_minutes: number | null;
  duration_text: string | null;
  timeframe: string | null;
  customer_name: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  street2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  parts: string[];
  /** Parts crews see, collapsed with counts ("Closed Cell 2\" LP ×3"); empty unless an install. */
  crew_parts: string[];
  agent_name: string | null;
  additional_agents: string[];
  assigned_profile_id: string | null;
  /** Only for installs. */
  crew_id: string | null;
  notes: string | null;
  flash_message: string | null;
  constraints_text: string | null;
  custom_fields: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Services -> kinds
// ---------------------------------------------------------------------------

/**
 * A first guess at a service's kind from generic words only (no franchise's service names in
 * code); the preview shows it and the office can change it. Visits that end in a quote are
 * estimate visits; work at the house is an install; anything else is other.
 */
export function guessKind(service: string): AppointmentKind {
  if (/estimat|evaluat|inspect|assess|consult|quote/i.test(service)) return 'estimate';
  if (/install|retrofit|job|project/i.test(service)) return 'install';
  return 'other';
}

/** The saved value for a name: its own spelling first, else any spelling that matches ignoring case and spaces. */
function saved<T>(map: Readonly<Record<string, T>>, name: string): { found: true; value: T } | { found: false } {
  if (Object.hasOwn(map, name)) return { found: true, value: map[name] as T };
  const key = nameKey(name);
  for (const [k, v] of Object.entries(map)) if (nameKey(k) === key) return { found: true, value: v };
  return { found: false };
}

export interface ServiceChoice {
  name: string;
  kind: AppointmentKind;
  /** The office chose the kind (else it is the guess). */
  saved: boolean;
  guess: AppointmentKind;
}

export function resolveService(name: string, settings: ImportSettings = NO_SETTINGS): ServiceChoice {
  const guess = guessKind(name);
  const s = saved(settings.services, name);
  return s.found && (APPOINTMENT_KINDS as readonly string[]).includes(s.value)
    ? { name, kind: s.value, saved: true, guess }
    : { name, kind: guess, saved: false, guess };
}

// ---------------------------------------------------------------------------
// People -> team members
// ---------------------------------------------------------------------------

/**
 * How a name in the file was matched to a team member: the office's saved choice, the exact full
 * name, or the first name when exactly one active team member has it and no other name in the file
 * does. 'ambiguous': several could be meant, so nobody is assigned and the office picks.
 */
export type MatchHow = 'saved' | 'exact' | 'first-name' | 'ambiguous' | 'none';

export interface PersonMatch {
  name: string;
  profileId: string | null;
  /** The team member's name, for the preview. */
  fullName: string | null;
  how: MatchHow;
}

const tokens = (s: string) => nameKey(s).split(' ').filter(Boolean);

/**
 * A team member's name fits a full name in the file by first name: the same first name, and either
 * no last name on the team member ("Riley") or one the file's last name starts with ("Riley T.").
 */
function firstNameFits(teamName: string, fileName: string): boolean {
  const team = tokens(teamName);
  const file = tokens(fileName);
  if (!team[0] || team[0] !== file[0]) return false;
  if (team.length === 1 || file.length === 1) return true;
  const teamLast = team.at(-1)!.replace(/\.$/, '');
  return teamLast !== '' && file.at(-1)!.startsWith(teamLast);
}

/**
 * The team member a name in the file is, from the saved choice, else the only active team member
 * with that exact full name, else the only one with that first name (when no other name in the file
 * shares it: pass every name in the file as `fileNames`, and when that team member is not already
 * saved as a different name: last month's "Kendall Crewman" is not this month's "Kendall Rogers").
 */
export function matchPerson(
  name: string,
  profiles: readonly ProfileLite[],
  settings: ImportSettings = NO_SETTINGS,
  fileNames: readonly string[] = [name],
): PersonMatch {
  const s = saved(settings.people, name);
  if (s.found) {
    if (s.value === null) return { name, profileId: null, fullName: null, how: 'saved' };
    const p = profiles.find((x) => x.id.toLowerCase() === String(s.value).toLowerCase());
    // A saved team member who is no longer on the team is matched again.
    if (p) return { name, profileId: p.id, fullName: p.fullName, how: 'saved' };
  }
  const active = profiles.filter((p) => p.active);
  const one = (p: ProfileLite, how: MatchHow): PersonMatch => ({ name, profileId: p.id, fullName: p.fullName, how });
  const nobody = (how: MatchHow): PersonMatch => ({ name, profileId: null, fullName: null, how });

  const exact = active.filter((p) => nameKey(p.fullName) === nameKey(name));
  if (exact.length === 1) return one(exact[0]!, 'exact');
  if (exact.length > 1) return nobody('ambiguous');

  const first = tokens(name)[0];
  if (!first) return nobody('none');
  const sameFirstInFile = new Set(fileNames.map(nameKey).filter((k) => k !== nameKey(name) && tokens(k)[0] === first));
  const byFirst = active.filter((p) => firstNameFits(p.fullName, name));
  if (byFirst.length === 0) return nobody('none');
  if (byFirst.length > 1 || sameFirstInFile.size > 0) return nobody('ambiguous');
  const candidate = byFirst[0]!;
  const savedAsOther = Object.entries(settings.people).some(
    ([k, v]) => v !== null && nameKey(k) !== nameKey(name) && v.toLowerCase() === candidate.id.toLowerCase(),
  );
  if (savedAsOther) return nobody('ambiguous');
  return one(candidate, 'first-name');
}

// ---------------------------------------------------------------------------
// Crews
// ---------------------------------------------------------------------------

/**
 * 'kept': an automatic update kept the crew Koala had (KeptMapping), a name on it waiting for a
 * choice; 'waits': it gave no crew, because a name on it waits for a choice and the team members on
 * it no longer make it the crew Koala had.
 */
export type CrewHow = 'majority' | 'tie' | 'none' | 'kept' | 'waits';

export interface CrewResolution {
  crewId: string | null;
  how: CrewHow;
}

/**
 * The crew an install is for: of the team members on it whose role is crew, the crew most of them
 * belong to. A tie, or nobody on a crew, gives no crew (the office decides). With `crews` given,
 * only active crews in that list count.
 */
export function resolveCrew(
  profileIds: readonly (string | null)[],
  crewMembers: readonly CrewMemberLite[],
  profiles: readonly ProfileLite[],
  crews?: readonly CrewLite[],
): CrewResolution {
  const crewRole = new Set(profiles.filter((p) => p.role === 'crew').map((p) => p.id));
  const people = new Set(profileIds.filter((id): id is string => id !== null && crewRole.has(id)));
  const allowed = crews ? new Set(crews.filter((c) => c.active).map((c) => c.id)) : null;
  const counts = new Map<string, Set<string>>();
  for (const m of crewMembers) {
    if (!people.has(m.profileId) || (allowed && !allowed.has(m.crewId))) continue;
    counts.set(m.crewId, (counts.get(m.crewId) ?? new Set()).add(m.profileId));
  }
  const ranked = [...counts.entries()].map(([crewId, members]) => ({ crewId, n: members.size })).sort((a, b) => b.n - a.n);
  if (ranked.length === 0) return { crewId: null, how: 'none' };
  if (ranked.length > 1 && ranked[1]!.n === ranked[0]!.n) return { crewId: null, how: 'tie' };
  return { crewId: ranked[0]!.crewId, how: 'majority' };
}

// ---------------------------------------------------------------------------
// Parts crews see
// ---------------------------------------------------------------------------

/**
 * Parts crews do not need by default: lines about money rather than material (a sales visit, a
 * rebate, a discount, a fee, a deposit, tax, a credit, financing, a payment). The office can change
 * each one in the preview.
 */
export function defaultHiddenParts(partNames: readonly string[]): string[] {
  const out = new Map<string, string>();
  for (const n of partNames) if (/rebate|sales|discount|fee|deposit|tax|credit|financ|payment/i.test(n) && !out.has(nameKey(n))) out.set(nameKey(n), n);
  return [...out.values()];
}

/**
 * The part names hidden from crews: the preview's choice when it sent one; else each part's saved
 * choice, and for a part never chosen about, the defaults (lines about money hidden).
 */
export function hiddenPartNames(partNames: readonly string[], settings: ImportSettings = NO_SETTINGS): string[] {
  if (settings.hiddenParts !== null) {
    const hidden = new Set(settings.hiddenParts.map(nameKey));
    return partNames.filter((n) => hidden.has(nameKey(n)));
  }
  const byDefault = new Set(defaultHiddenParts(partNames).map(nameKey));
  return partNames.filter((n) => {
    const s = saved(settings.parts, n);
    return s.found ? s.value === true : byDefault.has(nameKey(n));
  });
}

export interface CrewPart {
  name: string;
  count: number;
}

/** The parts crews see, each once with how many times it is listed, in first-seen order. */
export function crewPartsWithCounts(parts: readonly string[], hidden: readonly string[] = []): CrewPart[] {
  const skip = new Set(hidden.map(nameKey));
  const out = new Map<string, CrewPart>();
  for (const p of parts) {
    const key = nameKey(p);
    if (!key || skip.has(key)) continue;
    const seen = out.get(key);
    if (seen) seen.count += 1;
    else out.set(key, { name: p.replace(/\s+/g, ' ').trim(), count: 1 });
  }
  return [...out.values()];
}

/** "Closed Cell 2\" LP ×3", or the name alone for one. */
export function formatCrewPart(p: CrewPart): string {
  return p.count > 1 ? `${p.name} ×${p.count}` : p.name;
}

/** formatCrewPart read back (crew_parts comes from the database as text). */
export function parseCrewPart(text: string): CrewPart {
  const s = text.replace(/\s+/g, ' ').trim();
  const m = /^(.*\S)\s*×\s*(\d+)$/.exec(s);
  const count = m ? Number(m[2]) : 1;
  return m && count >= 1 ? { name: m[1]!, count } : { name: s, count: 1 };
}

export interface PartChoice {
  name: string;
  hidden: boolean;
  /** Hidden by the generic money words when nothing is chosen about it. */
  defaultHidden: boolean;
}

// ---------------------------------------------------------------------------
// Applying the choices
// ---------------------------------------------------------------------------

export interface PlannedAppointment {
  /** The spreadsheet row (the header is row 1). */
  line: number;
  localDay: string;
  /** Exactly what appointments_apply_import receives. */
  row: AppointmentImportRow;
  /** The office chose this service's kind (else it is the guess). */
  kindSaved: boolean;
  /** The assigned team member's name, for the preview. */
  assignedName: string | null;
  /** Installs: the crew's name (from `crews`), else null. */
  crewName: string | null;
  /** Installs: how the crew was found; null for other kinds. */
  crewHow: CrewHow | null;
}

export interface MappingPlan {
  rows: PlannedAppointment[];
  /** Installs with no crew (crews will not see them). */
  problems: ImportProblem[];
  /** Every service, person and part in the file with the current choice, for the preview's selects. */
  services: ServiceChoice[];
  people: PersonMatch[];
  parts: PartChoice[];
}

function distinct(values: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const v of values) if (!seen.has(nameKey(v))) seen.set(nameKey(v), v);
  return [...seen.values()];
}

/**
 * What an automatic update keeps of an appointment Koala already has while a name on it waits for
 * the office's choice (lib/appointments/sync/plan.ts), instead of what the update would otherwise
 * give it (Other, nobody, no crew): its kind (its service has no kind chosen; an install only
 * estimators are on is still their estimate visit), and who does it (someone on it is not
 * matched): the team member and the crew it gets, which the update decides from Koala's own
 * stored values and the team members on it, never a guess. The names on it are always the file's.
 * The manual import keeps nothing (it shows the office every name first).
 *
 * peopleUnknown: the data does not say everyone on it (an update from data without the lead's or
 * the helpers' column, which keeps who is on each appointment Koala has). Its kind is then never
 * decided from the people on it: it is `kind` (the kind Koala has), else its service's.
 */
export interface KeptMapping {
  kind?: AppointmentKind;
  people?: { profileId: string | null; crewId: string | null };
  peopleUnknown?: boolean;
}

/**
 * The rows for the database, with the office's choices applied:
 *  - kind: the saved kind for the service, else guessKind (an automatic update's kept kind, if
 *    any: KeptMapping); an install service that only estimators are on is an estimate visit (the
 *    estimator goes to give the estimate), unless the data does not say everyone on it
 *    (KeptMapping.peopleUnknown);
 *  - assigned_profile_id: the team member the agent is (matchPerson), for every kind (estimators
 *    see only their own estimate visits; crews never read the table);
 *  - installs: crew_id from the agent and additional agents (resolveCrew; none gives a problem),
 *    crew_parts = parts minus the hidden ones, with counts.
 */
export function applyMappings(
  parsed: { rows: readonly ParsedAppointment[] },
  settings: ImportSettings,
  profiles: readonly ProfileLite[],
  crewMembers: readonly CrewMemberLite[],
  crews?: readonly CrewLite[],
  kept?: (row: ParsedAppointment) => KeptMapping | null,
): MappingPlan {
  const rows = parsed.rows;
  const serviceNames = distinct(rows.map((r) => r.service));
  const peopleNames = distinct(rows.flatMap((r) => [...(r.agentName ? [r.agentName] : []), ...r.additionalAgents]));
  const partNames = distinct(rows.flatMap((r) => r.parts));

  const services = serviceNames.map((n) => resolveService(n, settings));
  const people = peopleNames.map((n) => matchPerson(n, profiles, settings, peopleNames));
  const hidden = hiddenPartNames(partNames, settings);
  const hiddenKeys = new Set(hidden.map(nameKey));
  const defaults = new Set(defaultHiddenParts(partNames).map(nameKey));
  const parts = partNames.map((name) => ({ name, hidden: hiddenKeys.has(nameKey(name)), defaultHidden: defaults.has(nameKey(name)) }));

  const serviceOf = new Map(services.map((s) => [nameKey(s.name), s]));
  const personOf = new Map(people.map((p) => [nameKey(p.name), p]));
  const crewName = new Map((crews ?? []).map((c) => [c.id, c.name]));
  const roleOf = new Map(profiles.map((p) => [p.id.toLowerCase(), p.role]));
  const problems: ImportProblem[] = [];

  const planned = rows.map((r): PlannedAppointment => {
    const keep = kept?.(r) ?? null;
    const service = serviceOf.get(nameKey(r.service)) ?? resolveService(r.service, settings);
    const lead = r.agentName ? (personOf.get(nameKey(r.agentName)) ?? null) : null;
    // A booking of an install service that only estimators are on (no crew member) is the
    // estimator's visit to give an estimate, not an install. The names on it decide, as the file
    // has them, also when an automatic update keeps the kind Koala has (its service waits for a
    // choice) or who does it (a name on it waits: that name is nobody yet, so it stays an install).
    // Never from data that does not say everyone on it: the people it lacks would decide.
    const onIt = [lead, ...r.additionalAgents.map((n) => personOf.get(nameKey(n)) ?? null)];
    const serviceKind = keep?.kind ?? service.kind;
    const estimatorsOnly =
      !keep?.peopleUnknown &&
      serviceKind === 'install' &&
      onIt.length > 0 &&
      onIt.every((p) => p?.profileId != null && roleOf.get(p.profileId.toLowerCase()) === 'estimator');
    const kind: AppointmentKind = estimatorsOnly ? 'estimate' : serviceKind;
    // Who does it, while a name on it waits: the team member and the crew the update decided.
    const held = keep?.people ?? null;
    const agentName = r.agentName;
    const additionalAgents = [...r.additionalAgents];
    const agent = held ? null : lead;
    const install = kind === 'install';
    let crew: CrewResolution | null = null;
    if (install) {
      if (held) crew = held.crewId ? { crewId: held.crewId, how: 'kept' } : { crewId: null, how: 'waits' };
      else {
        const ids = [agent, ...r.additionalAgents.map((n) => personOf.get(nameKey(n)) ?? null)].map((p) => p?.profileId ?? null);
        crew = resolveCrew(ids, crewMembers, profiles, crews);
      }
      if (crew.crewId === null) {
        const team = [agentName, ...additionalAgents].filter(Boolean).join(', ');
        const waiting = [agentName, ...additionalAgents].filter((n): n is string => !!n && personOf.get(nameKey(n))?.profileId == null);
        const why =
          crew.how === 'tie'
            ? `the people on it (${team}) are on different crews in equal numbers`
            : crew.how === 'waits'
              ? `someone on it (${waiting.join(', ')}) waits for a choice`
              : team
              ? `nobody on it (${team}) is matched to a crew member`
              : 'nobody is on it';
        problems.push({
          line: r.line,
          message: `No crew for ${r.customerName ?? `appointment ${r.externalId}`} on ${formatYmd(r.localDay)}: ${why}. Crews will not see it until it has one.`,
        });
      }
    }
    const assignedId = held ? held.profileId : (agent?.profileId ?? null);
    return {
      line: r.line,
      localDay: r.localDay,
      kindSaved: service.saved,
      assignedName: held ? (profiles.find((p) => p.id === held.profileId)?.fullName ?? null) : (agent?.fullName ?? null),
      crewName: crew?.crewId ? (crewName.get(crew.crewId) ?? null) : null,
      crewHow: crew?.how ?? null,
      row: {
        external_id: r.externalId,
        external_contact_id: r.externalContactId,
        service: r.service,
        kind,
        starts_at: r.startsAt,
        duration_minutes: r.durationMinutes,
        duration_text: r.durationText,
        timeframe: r.timeframe,
        customer_name: r.customerName,
        email: r.email,
        phone: r.phone,
        street: r.street,
        street2: r.street2,
        city: r.city,
        state: r.state,
        zip: r.zip,
        parts: [...r.parts],
        crew_parts: install ? crewPartsWithCounts(r.parts, hidden).map(formatCrewPart) : [],
        agent_name: agentName,
        additional_agents: additionalAgents,
        assigned_profile_id: assignedId,
        crew_id: crew?.crewId ?? null,
        notes: r.notes,
        flash_message: r.flashMessage,
        constraints_text: r.constraints,
        custom_fields: { ...r.customFields },
      },
    };
  });
  return { rows: planned, problems, services, people, parts };
}

// ---------------------------------------------------------------------------
// Preview counts against what is stored
// ---------------------------------------------------------------------------

/**
 * The fields whose change makes a stored appointment "updated". The database's content_hash
 * (appointments_apply_import in supabase/migrations/20261201000001_appointments.sql) hashes exactly
 * these, as md5(jsonb_build_object(<field>, <value>, ...)::text) with starts_at written in UTC and
 * the lists without nulls, so the preview's counts (diffAgainstExisting) are the import's counts.
 * Keep the two lists the same. A stored row counts as unchanged only when it is 'scheduled' and
 * these are all equal; a 'removed' row that is back in the file counts as updated (it is scheduled
 * again). Not in the hash: external_id (the key), source, status, estimate_id, last_import_id and
 * the timestamps.
 */
export const CANONICAL_FIELDS = [
  'external_contact_id',
  'service',
  'kind',
  'starts_at',
  'duration_minutes',
  'duration_text',
  'timeframe',
  'customer_name',
  'email',
  'phone',
  'street',
  'street2',
  'city',
  'state',
  'zip',
  'parts',
  'crew_parts',
  'agent_name',
  'additional_agents',
  'assigned_profile_id',
  'crew_id',
  'notes',
  'flash_message',
  'constraints_text',
  'custom_fields',
] as const satisfies readonly (keyof AppointmentImportRow)[];
export type CanonicalField = (typeof CANONICAL_FIELDS)[number];

const ARRAY_FIELDS = new Set<CanonicalField>(['parts', 'crew_parts', 'additional_agents']);
const ID_FIELDS = new Set<CanonicalField>(['assigned_profile_id', 'crew_id']);

/** A text column's value: null for none, a string as it is ('' is not none: the hash tells them apart). */
const asText = (v: unknown): string | null => (v === null || v === undefined ? null : typeof v === 'string' ? v : String(v));

/**
 * One field in the form the hash sees it: the start as an instant (to the millisecond, in UTC), ids
 * in lower case, lists without nulls, custom fields with their keys sorted (jsonb sorts them too).
 */
function canonicalValue(field: CanonicalField, v: unknown): unknown {
  if (field === 'starts_at') {
    const t = typeof v === 'string' || typeof v === 'number' || v instanceof Date ? new Date(v).getTime() : NaN;
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  if (field === 'duration_minutes') return v === null || v === undefined ? null : Number(v);
  if (ARRAY_FIELDS.has(field)) return Array.isArray(v) ? v.filter((x) => x !== null && x !== undefined).map((x) => asText(x)) : [];
  if (field === 'custom_fields') {
    const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    return Object.keys(o)
      .sort()
      .map((k) => [k, o[k] ?? null]);
  }
  const t = asText(v);
  return t !== null && ID_FIELDS.has(field) ? t.toLowerCase() : t;
}

/** The canonical fields of a row as one string: equal for two rows exactly when the import leaves the row unchanged. */
export function canonicalContent(row: { readonly [K in CanonicalField]?: unknown }): string {
  return JSON.stringify(CANONICAL_FIELDS.map((f) => canonicalValue(f, row[f])));
}

const textOrNull = z
  .string()
  .nullable()
  .optional()
  .transform((v) => v ?? null);
const textList = z
  .array(z.string().nullable())
  .nullable()
  .optional()
  .transform((v) => (v ?? []).filter((x): x is string => x !== null));

/** A stored appointment as the preview reads it (EXISTING_APPOINTMENT_COLUMNS), for diffAgainstExisting. */
export const existingAppointmentSchema = z.object({
  id: z.guid(),
  source: z.string(),
  external_id: z.string(),
  status: z.enum(['scheduled', 'removed']),
  external_contact_id: textOrNull,
  service: z.string(),
  kind: z.enum(APPOINTMENT_KINDS),
  starts_at: z.string(),
  duration_minutes: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) => (v === null || v === undefined || v === '' ? null : Number(v)))
    .pipe(z.number().finite().nullable()),
  duration_text: textOrNull,
  timeframe: textOrNull,
  customer_name: textOrNull,
  email: textOrNull,
  phone: textOrNull,
  street: textOrNull,
  street2: textOrNull,
  city: textOrNull,
  state: textOrNull,
  zip: textOrNull,
  parts: textList,
  crew_parts: textList,
  agent_name: textOrNull,
  additional_agents: textList,
  assigned_profile_id: z.guid().nullable().optional().transform((v) => v ?? null),
  crew_id: z.guid().nullable().optional().transform((v) => v ?? null),
  notes: textOrNull,
  flash_message: textOrNull,
  constraints_text: textOrNull,
  custom_fields: z
    .record(z.string(), z.unknown())
    .nullable()
    .optional()
    .transform((v) => v ?? {}),
});
export type ExistingAppointment = z.output<typeof existingAppointmentSchema>;

/** Columns of appointments the preview reads for the diff. */
export const EXISTING_APPOINTMENT_COLUMNS = ['id', 'source', 'external_id', 'status', ...CANONICAL_FIELDS].join(', ');

/** The days a file speaks for (YYYY-MM-DD, both inclusive, business days). */
export interface ImportWindow {
  start: string;
  end: string;
}

/** The longest window one import may speak for. */
export const MAX_WINDOW_DAYS = 400;

const ymd = z.string().refine(isYmd, 'Not a date (YYYY-MM-DD)');
export const importWindowSchema = z
  .object({ start: ymd, end: ymd })
  .refine((w) => w.start <= w.end, { message: 'The last day is before the first day' })
  .refine((w) => !isYmd(w.start) || !isYmd(w.end) || daysBetween(w.start, w.end) < MAX_WINDOW_DAYS, {
    message: `Choose at most ${MAX_WINDOW_DAYS} days`,
  });

export type RowStatus = 'new' | 'changed' | 'same';

export interface ImportDiff<E> {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  /** Each row of the file by external_id. */
  status: Record<string, RowStatus>;
  /** Stored appointments the import will mark removed, by start time. */
  removedRows: E[];
}

type StoredLike = { readonly source: string; readonly external_id: string; readonly status: string; readonly starts_at: string } & {
  readonly [K in CanonicalField]?: unknown;
};

/**
 * What saving the import will do, as appointments_apply_import counts it: a row of the file not
 * stored for this source is added; stored and equal on CANONICAL_FIELDS (and still scheduled) is
 * unchanged; otherwise updated. A stored, scheduled appointment of this source on a business day
 * inside the window that the file does not list is removed (reversible; nothing is deleted).
 * `existing` may hold more than needed (other sources, other days): they are left alone.
 */
export function diffAgainstExisting<E extends StoredLike>(
  rows: readonly AppointmentImportRow[],
  existing: readonly E[],
  window: ImportWindow,
  opts: { timeZone: string; source?: string },
): ImportDiff<E> {
  const source = opts.source ?? SOURCE;
  const mine = existing.filter((e) => e.source === source);
  const stored = new Map(mine.map((e) => [e.external_id, e]));
  const inFile = new Set<string>();
  const status: Record<string, RowStatus> = {};
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  for (const r of rows) {
    if (inFile.has(r.external_id)) continue;
    inFile.add(r.external_id);
    const e = stored.get(r.external_id);
    if (!e) {
      status[r.external_id] = 'new';
      added += 1;
    } else if (e.status === 'scheduled' && canonicalContent(e) === canonicalContent(r)) {
      status[r.external_id] = 'same';
      unchanged += 1;
    } else {
      status[r.external_id] = 'changed';
      updated += 1;
    }
  }
  const removedRows = mine
    .filter((e) => {
      if (e.status !== 'scheduled' || inFile.has(e.external_id)) return false;
      const day = businessDate(e.starts_at, opts.timeZone);
      return day !== null && day >= window.start && day <= window.end;
    })
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  return { added, updated, unchanged, removed: removedRows.length, status, removedRows };
}

// ---------------------------------------------------------------------------
// The window a file speaks for, and the import's header row
// ---------------------------------------------------------------------------

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function monthNumber(word: string): number | null {
  const w = word.toLowerCase();
  if (w.length < 3) return null;
  const i = MONTHS.findIndex((m) => m === w || m.slice(0, 3) === w || (w === 'sept' && m === 'september'));
  return i === -1 ? null : i + 1;
}

/** The month a file name names ("Appointments 2026-December.csv", "dec_2026.csv"), or null. */
export function monthInFilename(filename: string | null | undefined): ImportWindow | null {
  const base = (filename ?? '').replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]+$/i, '');
  const words = base.match(/\d+|[a-z]+/gi) ?? [];
  for (let i = 0; i + 1 < words.length; i++) {
    const [a, b] = [words[i]!, words[i + 1]!];
    const year = /^20\d{2}$/.test(a) ? a : /^20\d{2}$/.test(b) ? b : null;
    const month = monthNumber(year === a ? b : a);
    if (!year || !month) continue;
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    return { start, end: addDays(month === 12 ? `${Number(year) + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`, -1) };
  }
  return null;
}

/**
 * The window to suggest in the preview (the office can change it): the month the file name names
 * when every appointment in the file is in it, else the file's first to last day; null for an
 * empty file whose name names no month.
 */
export function suggestWindow(
  filename: string | null | undefined,
  firstDay: string | null,
  lastDay: string | null,
): (ImportWindow & { from: 'filename' | 'rows' }) | null {
  const month = monthInFilename(filename);
  const rows = firstDay && lastDay ? { start: firstDay <= lastDay ? firstDay : lastDay, end: firstDay <= lastDay ? lastDay : firstDay } : null;
  if (month && (!rows || (rows.start >= month.start && rows.end <= month.end))) return { ...month, from: 'filename' };
  return rows ? { ...rows, from: 'rows' } : null;
}

/**
 * p_import for appointments_apply_import / import_appointments (the appointment_imports row; the
 * database counts the rows and, through import_appointments, sets who imported it).
 */
export interface AppointmentImportHeader {
  source: string;
  filename: string | null;
  window_start: string;
  window_end: string;
  /** The business time zone the window's days are in. */
  tz: string;
  /** The file's problems, kept with the import. */
  problems: ImportProblem[];
}

export function importHeader(args: {
  filename: string | null;
  window: ImportWindow;
  timeZone: string;
  problems: readonly ImportProblem[];
  source?: string;
}): AppointmentImportHeader {
  return {
    source: args.source ?? SOURCE,
    filename: args.filename,
    window_start: args.window.start,
    window_end: args.window.end,
    tz: args.timeZone,
    problems: args.problems.map((p) => ({ line: p.line, message: p.message })),
  };
}

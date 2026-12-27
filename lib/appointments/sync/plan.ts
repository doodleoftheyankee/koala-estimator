// What an automatic update writes, from ServiceMinder's download: the office's import pipeline
// (parseServiceMinderExport, applyMappings, importHeader), kept to the update's window, so the rows
// and the import header are exactly what the office's Save import sends for a download of the same
// days. One difference, on purpose: Save import shows the office every guess first (a service's
// kind from its name, a person matched by first name only); an update has nobody to show it to, so
// it never guesses. On an appointment new to Koala, a service with no saved kind waits as Other
// (on the list, on nobody's phone, no crew) and a person not matched by a saved choice or their
// exact full name gets no team member; an appointment Koala already has keeps what Koala still knows
// of it (its kind; its team member while its lead is the one Koala has, and an install's crew while
// the team members on it still make it that crew: KeptMapping) rather than leave the crew's phones
// overnight, and is never left on the old lead's or the old crew's phones under a new name. Each
// such name is listed as needing a choice (the office chooses on the import page; the next update
// applies it). A booking Koala has on the update's days that
// ServiceMinder moved to another day (a customer postponed to next summer) is applied on its new
// day, as a manual import of the download moves it, never marked removed for want of a row on those
// days; the download's other days are left alone. When the data is ServiceMinder's appointment list
// (the download could not be had), it carries none of the business's own questions and maybe not
// every column: an appointment already stored keeps its own values for those (notCarried, applied
// as appointments_apply_sync's p_hold.fields), so a list run never wipes them, and a column the
// list lacks is no reason to stop. Data without the lead's or the helpers' column keeps who is on
// each appointment Koala has, and so its kind where the people on it decide it (an install service's
// booking only the estimator is on is the estimator's visit): never an install made a visit, or a
// visit made an install, from the people the data lacks. Pure.

import { BUSINESS_TIME_ZONE, businessDate } from '@/lib/format';
import { addDays } from '@/lib/jobs/dates';
import { settingsFromSaved, type SavedMappings } from '@/lib/office/appointmentImport';
import {
  applyMappings,
  importHeader,
  matchPerson,
  resolveCrew,
  resolveService,
  type AppointmentImportHeader,
  type AppointmentImportRow,
  type CrewLite,
  type CrewMemberLite,
  type ExistingAppointment,
  type ImportSettings,
  type ImportWindow,
  type KeptMapping,
  type MappingPlan,
  type ProfileLite,
} from '../plan';
import {
  columnKey,
  headerKey,
  isStatusHeader,
  nameKey,
  narrowParse,
  parseServiceMinderExport,
  REQUIRED_COLUMNS,
  SOURCE,
  SOURCE_LABEL,
  STANDARD_COLUMNS,
  type ParsedAppointment,
  type ServiceMinderParse,
  type StandardColumn,
} from '../serviceminder';

/**
 * The download's columns Koala reads (ActualStart, ActualDuration, EnRouteDisplay and GeoZones are
 * not used): a download without one of them would clear it on every appointment it updates.
 */
export const COLUMNS_USED: readonly StandardColumn[] = STANDARD_COLUMNS.filter((c) => !['ActualStart', 'ActualDuration', 'EnRouteDisplay', 'GeoZones'].includes(c));
const NOT_USED = new Set(STANDARD_COLUMNS.filter((c) => !COLUMNS_USED.includes(c)).map(headerKey));

/**
 * The columns of a download an update relies on, as Test connection records them (test_columns,
 * kept as expected_columns when automatic updates are turned on): the standard ones, the status
 * column (without it a cancelled appointment the download still lists is read as booked) and the
 * business's own questions (without one, its answers are cleared). A download that later lacks one
 * writes nothing (planSync: columns_changed).
 */
export function columnsReliedOn(parse: ServiceMinderParse): string[] {
  return [...parse.columns, ...parse.statusColumns, ...parse.customColumns];
}

/**
 * Who is on an appointment: the lead, the helpers, the team member and the crew, decided together
 * (the crew from everyone on it). Data without one of the two people columns keeps all of them as
 * stored, never a new lead with the old helpers' crew.
 */
const PEOPLE: readonly HeldField[] = ['agent_name', 'assigned_profile_id', 'additional_agents', 'crew_id'];

/**
 * The import's fields each column fills (the parts also decide what the crew sees; a person's
 * column, who is on it: PEOPLE). Id, Service and ScheduledStart are always there.
 */
const FIELDS_OF: Partial<Record<StandardColumn, readonly HeldField[]>> = {
  ContactId: ['external_contact_id'],
  Parts: ['parts', 'crew_parts'],
  Duration: ['duration_minutes', 'duration_text'],
  Timeframe: ['timeframe'],
  Name: ['customer_name'],
  Email: ['email'],
  Phone: ['phone'],
  Address1: ['street'],
  Address2: ['street2'],
  City: ['city'],
  State: ['state'],
  Zip: ['zip'],
  ServiceAgentName: PEOPLE,
  AdditionalAgents: PEOPLE,
  Notes: ['notes'],
  Constraints: ['constraints_text'],
  FlashMessage: ['flash_message'],
};

/** A field an update can leave as Koala has it (appointments_apply_sync's p_hold.fields). */
export type HeldField = Exclude<keyof AppointmentImportRow, 'external_id' | 'service' | 'kind' | 'starts_at'>;

/** What the data does not carry: an appointment already stored keeps its own values for these. */
export interface NotCarried {
  /** The columns Koala uses that the data lacks (said to the owner and the office). */
  columns: StandardColumn[];
  /** The fields kept from what is stored ('custom_fields' for the business's own questions). */
  fields: HeldField[];
}

/**
 * What the data does not carry. The download carries what it has (a column it lost is checked
 * against the columns the update was turned on with); the appointment list never carries the
 * business's own questions, and maybe not every column.
 */
export function notCarried(columns: readonly StandardColumn[], via: 'download' | 'query'): NotCarried {
  if (via === 'download') return { columns: [], fields: [] };
  const missing = COLUMNS_USED.filter((c) => !columns.includes(c));
  return { columns: missing, fields: [...new Set<HeldField>([...fieldsOf(missing), 'custom_fields'])] };
}

/** The import's fields these columns fill (a person's column: everyone on it, PEOPLE), each once. */
export function fieldsOf(columns: readonly StandardColumn[]): HeldField[] {
  return [...new Set<HeldField>(columns.flatMap((c) => FIELDS_OF[c] ?? []))];
}

const hasValue = (v: unknown) =>
  v !== null && v !== undefined && (typeof v === 'string' ? v.trim() !== '' : Array.isArray(v) ? v.length > 0 : typeof v === 'object' ? Object.keys(v).length > 0 : true);

/**
 * The columns Koala uses that the data has not (`columns`: those it has) and that the stored
 * appointments have values for: what data without them would clear on those appointments.
 */
export function columnsNotSent(columns: readonly StandardColumn[], existing: readonly ExistingAppointment[]): StandardColumn[] {
  const stored = existing.filter((e) => e.source === SOURCE);
  return COLUMNS_USED.filter((c) => !columns.includes(c) && stored.some((e) => fieldsOf([c]).some((f) => hasValue(e[f]))));
}

/**
 * The planned rows with what the data does not carry taken from the stored appointment, as
 * appointments_apply_sync does with p_hold.fields (for the test's preview, which applies nothing).
 */
export function withStoredFields(rows: readonly AppointmentImportRow[], existing: readonly ExistingAppointment[], fields: readonly HeldField[]): AppointmentImportRow[] {
  if (fields.length === 0) return [...rows];
  const stored = new Map(existing.filter((e) => e.source === SOURCE).map((e) => [e.external_id, e]));
  return rows.map((r) => {
    const e = stored.get(r.external_id);
    if (!e) return r;
    const out: Record<string, unknown> = { ...r };
    for (const f of fields) out[f] = e[f];
    return out as unknown as AppointmentImportRow;
  });
}

/** appointment_imports.filename of an automatic update. */
export const SYNC_FILENAME = `${SOURCE_LABEL} automatic update`;

/**
 * The days an update speaks for: from 14 days back to 180 days ahead (business days). "Test
 * connection" previews the same days, so what it says an update would mark removed is what the
 * first update marks removed.
 */
export const SYNC_DAYS_BACK = 14;
export const SYNC_DAYS_AHEAD = 180;
/**
 * The appointment list reads only the update's days: for a booking Koala has on them that it no
 * longer lists, the update asks it for this many days after them (a customer who postponed to next
 * summer), and moves the booking there rather than mark it removed.
 */
export const SYNC_LOOK_PAST_DAYS = 730;

export function syncWindow(now: Date, timeZone: string = BUSINESS_TIME_ZONE): ImportWindow {
  const today = businessDate(now, timeZone) ?? now.toISOString().slice(0, 10);
  return { start: addDays(today, -SYNC_DAYS_BACK), end: addDays(today, SYNC_DAYS_AHEAD) };
}

/**
 * The days the download is asked for: the update's own, and the SYNC_LOOK_PAST_DAYS after them a
 * booking moved off them is looked for on (as the appointment list is asked). Never the account's
 * whole history (ServiceMinder's API guidelines); a booking moved further, or to before these days,
 * is not in the download, as it is on no day the list is asked for.
 */
export function downloadDays(window: ImportWindow): { from: string; through: string } {
  return { from: window.start, through: addDays(window.end, SYNC_LOOK_PAST_DAYS) };
}

export interface NeedsChoice {
  /** Services with no saved kind. */
  services: string[];
  /** People with no saved choice and no team member of exactly that full name. */
  people: string[];
}

export interface SyncPlanInput {
  csv: string;
  window: ImportWindow;
  timeZone: string;
  saved: SavedMappings;
  profiles: readonly ProfileLite[];
  crews: readonly CrewLite[];
  crewMembers: readonly CrewMemberLite[];
  /** The download's columns when automatic updates were turned on (columnsReliedOn; null: not checked, as on a test). */
  expectedColumns: readonly string[] | null;
  /** The download, or the appointment list (which never stops for a column it lacks: notCarried). */
  via: 'download' | 'query';
  /**
   * The appointments Koala has (loadExisting: the window's booked ones and those with the data's
   * Ids), or null when not read yet. A booked one on the window's days that the data lists on
   * another day is moved there.
   */
  stored?: readonly ExistingAppointment[] | null;
  /**
   * The Ids of stored appointments on the window's days that an earlier automatic update marked
   * removed (loadRemovedByUpdate; they are in `stored` too). One the data lists on another day was
   * moved there, not removed (the appointment list could not see that day): it is booked there again,
   * as a manual import of the same data books it.
   */
  removedByUpdate?: readonly string[] | null;
  /**
   * An update's download with no columns expected yet (the appointment list answered the test that
   * turned updates on). Never a test. A column Koala uses that it lacks, and that the appointments
   * it updates have values for, is kept as stored (columnsKept), never cleared.
   */
  unchecked?: boolean;
}

export type SyncPlan =
  | {
      ok: true;
      /** The parse kept to the window. */
      parse: ServiceMinderParse;
      plan: MappingPlan;
      settings: ImportSettings;
      rows: AppointmentImportRow[];
      header: AppointmentImportHeader;
      needsChoice: NeedsChoice;
      /** Appointments in the download on other days (left alone; a booking moved there from the window's days is not one). */
      outsideWindow: number;
      /** What the data does not carry: kept as stored. */
      notCarried: NotCarried;
      /** The columns an unchecked download lacks that the appointments it updates have values for: kept as stored too. */
      columnsKept: StandardColumn[];
      /**
       * The data cannot tell a cancelled appointment (the appointment list, without the status column
       * the update was turned on with): an appointment marked removed stays removed (p_hold.keep_removed).
       */
      keepRemoved: boolean;
    }
  | { ok: false; kind: 'unreadable' | 'columns_changed'; message: string };

const list = (names: readonly string[]) => (names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** The appointment list's own fields for the columns an appointment cannot be read without (ServiceMinder's AppointmentSlot). */
const LIST_FIELDS: Record<(typeof REQUIRED_COLUMNS)[number], string> = {
  Id: 'number (AppointmentId)',
  Service: 'service (ServiceName)',
  ScheduledStart: 'start time (DateTime)',
};

/**
 * Why data with no appointment that can be read could not be read: of the download, the reader's
 * words; of the appointment list, what its appointments came without, in its own fields' words (never
 * the advice to download a CSV file again, which is the download's).
 */
function unreadableWords(all: ServiceMinderParse, via: 'download' | 'query'): string {
  if (via === 'download') return `${SOURCE_LABEL}'s download could not be read: ${all.problems[0]?.message ?? 'it is empty.'}`;
  const missing = REQUIRED_COLUMNS.filter((c) => !all.columns.includes(c));
  const why = all.columns.length && missing.length ? `it gave no ${list(missing.map((c) => LIST_FIELDS[c]))} for its appointments.` : 'it sent nothing Koala could read as appointments.';
  return `${SOURCE_LABEL}'s appointment list could not be read: ${why}`;
}

export function planSync(input: SyncPlanInput): SyncPlan {
  const all = parseServiceMinderExport(input.csv, { timeZone: input.timeZone });
  if (all.columns.length === 0 || (all.rows.length === 0 && all.cancelled.length === 0 && all.problems.some((p) => /not a .* appointment download|file is empty/i.test(p.message)))) {
    return { ok: false, kind: 'unreadable', message: unreadableWords(all, input.via) };
  }
  // The columns the update was turned on with are the download's: the list's are another matter.
  if (input.expectedColumns && input.via === 'download') {
    // By columnKey: a column recorded as the business's own question before Koala read it ("Postal Code") is still there as "Zip".
    const present = new Set(columnsReliedOn(all).map(columnKey));
    const missing = input.expectedColumns.filter((c) => !NOT_USED.has(headerKey(c)) && !present.has(columnKey(c)));
    if (missing.length) {
      const status = missing.filter((c) => isStatusHeader(headerKey(c)));
      const cleared = missing.filter((c) => !isStatusHeader(headerKey(c)));
      const why = [
        cleared.length ? `it would clear ${status.length ? (cleared.length === 1 ? cleared[0] : list(cleared)) : cleared.length === 1 ? 'it' : 'them'} on every appointment` : null,
        status.length ? `without ${cleared.length ? `the ${list(status)} column${status.length === 1 ? '' : 's'}` : status.length === 1 ? 'it' : 'them'} a cancelled appointment would be booked again` : null,
      ];
      return {
        ok: false,
        kind: 'columns_changed',
        message: `${SOURCE_LABEL}'s download has no ${list(missing)} column${missing.length === 1 ? '' : 's'} any more, so nothing was updated (${why.filter(Boolean).join(', and ')}). The owner can test the connection again and, if its preview is right, tap Turn on again with this test.`,
      };
    }
  }
  const { start, end } = input.window;
  const inWindow = (day: string | null) => day !== null && day >= start && day <= end;
  // Booked on the window's days in Koala (or marked removed there by an earlier update): listed on
  // another day, it was moved there (not removed).
  const rebook = new Set(input.removedByUpdate ?? []);
  const bookedHere = new Set(
    (input.stored ?? [])
      .filter((e) => e.source === SOURCE && (e.status === 'scheduled' || rebook.has(e.external_id)) && inWindow(businessDate(e.starts_at, input.timeZone)))
      .map((e) => e.external_id),
  );
  const parse = narrowParse(all, inWindow, (externalId) => bookedHere.has(externalId));
  const saved = settingsFromSaved(input.saved);
  // What the data does not carry, and what an unchecked download lacks that the appointments it
  // updates have: each appointment Koala has keeps its own values for those (p_hold.fields).
  const carried = notCarried(all.columns, input.via);
  const updates = new Set(parse.rows.map((r) => r.externalId));
  const columnsKept =
    input.unchecked && input.via === 'download' ? columnsNotSent(parse.columns, (input.stored ?? []).filter((e) => updates.has(e.external_id))) : [];
  // Who is on each appointment Koala has is kept (PEOPLE): the data does not say everyone on it.
  const peopleKept = [...carried.fields, ...fieldsOf(columnsKept)].includes('agent_name');
  // Data without the lead's or the helpers' column never says everyone on a booking.
  const peopleUnknown = !(parse.columns.includes('ServiceAgentName') && parse.columns.includes('AdditionalAgents'));

  // Names a manual import would show the office first: never guessed here.
  const services = parse.serviceNames.filter((n) => !resolveService(n, saved).saved);
  const people = parse.peopleNames.filter((n) => {
    const how = matchPerson(n, input.profiles, saved, parse.peopleNames).how;
    return how !== 'saved' && how !== 'exact';
  });
  const settings: ImportSettings = {
    ...saved,
    services: { ...saved.services, ...Object.fromEntries(services.map((n) => [n, 'other' as const])) },
    people: { ...saved.people, ...Object.fromEntries(people.map((n) => [n, null])) },
  };
  // An appointment Koala has keeps its kind while its service waits: Koala knows what it is. While a
  // person on it waits, it keeps who does it only as far as Koala still knows it: the lead's team
  // member while the lead is the one Koala has (a waiting name that took the lead's place is nobody
  // yet, as a manual import makes it: never the old lead's), and an install's crew while the team
  // members on it still make it that crew (else none until the office chooses: the new name may be
  // on another crew). The names on it are ServiceMinder's, so a change of people is a change.
  const storedById = new Map((input.stored ?? []).filter((e) => e.source === SOURCE).map((e) => [e.external_id, e]));
  const serviceWaits = new Set(services.map(nameKey));
  const personWaits = new Set(people.map(nameKey));
  const waits = (n: string | null) => n !== null && personWaits.has(nameKey(n));
  const profileOf = (n: string) => matchPerson(n, input.profiles, settings, parse.peopleNames).profileId;
  const kept = (r: ParsedAppointment): KeptMapping | null => {
    const e = storedById.get(r.externalId);
    // New to Koala, from data that does not say everyone on it: its service's kind, never one from
    // the people the data lacks (a lead alone, for want of the helpers' column, is no estimator's visit).
    if (!e) return peopleUnknown ? { peopleUnknown: true } : null;
    const kind = serviceWaits.has(nameKey(r.service));
    const who = [r.agentName, ...r.additionalAgents].some(waits);
    if (!kind && !who && !peopleKept) return null;
    let people: KeptMapping['people'];
    if (who) {
      const lead = r.agentName === null ? null : !waits(r.agentName) ? profileOf(r.agentName) : nameKey(r.agentName) === nameKey(e.agent_name ?? '') ? e.assigned_profile_id : null;
      const known = [lead, ...r.additionalAgents.map((n) => (waits(n) ? null : profileOf(n)))];
      const crew = resolveCrew(known, input.crewMembers, input.profiles, input.crews).crewId;
      people = { profileId: lead, crewId: crew !== null && crew === e.crew_id ? crew : null };
    }
    if (peopleKept) {
      // Who is on it is kept as Koala has it, and so is its kind where the people on it decide it:
      // an install service's booking is an install, or the estimator's visit when only the
      // estimator is on it. Another service's booking is that service's kind.
      const service = kind ? e.kind : resolveService(r.service, settings).kind;
      return { kind: service === 'install' ? e.kind : service, peopleUnknown: true, ...(people ? { people } : {}) };
    }
    return { ...(kind ? { kind: e.kind } : {}), ...(people ? { people } : {}) };
  };
  const plan = applyMappings(parse, settings, input.profiles, input.crewMembers, input.crews, kept);
  const header = importHeader({ filename: SYNC_FILENAME, window: input.window, timeZone: input.timeZone, problems: [...parse.problems, ...plan.problems] });
  return {
    ok: true,
    parse,
    plan,
    settings,
    rows: plan.rows.map((r) => r.row),
    header,
    needsChoice: { services, people },
    outsideWindow: all.rows.length - parse.rows.length,
    notCarried: carried,
    columnsKept,
    keepRemoved: input.via === 'query' && all.statusColumns.length === 0 && (input.expectedColumns ?? []).some((c) => isStatusHeader(headerKey(c))),
  };
}

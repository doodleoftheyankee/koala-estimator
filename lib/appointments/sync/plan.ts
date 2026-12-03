// What an automatic update writes, from ServiceMinder's download: the office's import pipeline
// (parseServiceMinderExport, applyMappings, importHeader), kept to the update's window, so the rows
// and the import header are exactly what the office's Save import sends for a download of the same
// days. One difference, on purpose: Save import shows the office every guess first (a service's
// kind from its name, a person matched by first name only); an update has nobody to show it to, so
// it never guesses. A service with no saved kind waits as Other (on the list, on nobody's phone, no
// crew), a person not matched by a saved choice or their exact full name gets no team member, and
// each such name is listed as needing a choice (the office chooses on the import page; the next
// update applies it). Pure.

import { BUSINESS_TIME_ZONE, businessDate } from '@/lib/format';
import { addDays } from '@/lib/jobs/dates';
import { settingsFromSaved, type SavedMappings } from '@/lib/office/appointmentImport';
import {
  applyMappings,
  importHeader,
  matchPerson,
  resolveService,
  type AppointmentImportHeader,
  type AppointmentImportRow,
  type CrewLite,
  type CrewMemberLite,
  type ImportSettings,
  type ImportWindow,
  type MappingPlan,
  type ProfileLite,
} from '../plan';
import { narrowParse, parseServiceMinderExport, SOURCE_LABEL, STANDARD_COLUMNS, type ServiceMinderParse, type StandardColumn } from '../serviceminder';

/**
 * The download's columns Koala reads (ActualStart, ActualDuration, EnRouteDisplay and GeoZones are
 * not used): a download without one of them would clear it on every appointment it updates.
 */
export const COLUMNS_USED: readonly StandardColumn[] = STANDARD_COLUMNS.filter((c) => !['ActualStart', 'ActualDuration', 'EnRouteDisplay', 'GeoZones'].includes(c));

/** appointment_imports.filename of an automatic update. */
export const SYNC_FILENAME = `${SOURCE_LABEL} automatic update`;

/** The days an update speaks for: from 14 days back to 180 days ahead (business days). */
export const SYNC_DAYS_BACK = 14;
export const SYNC_DAYS_AHEAD = 180;
/** The days "Test connection" looks at: today and the next 59. */
export const TEST_DAYS = 60;

export function syncWindow(now: Date, timeZone: string = BUSINESS_TIME_ZONE): ImportWindow {
  const today = businessDate(now, timeZone) ?? now.toISOString().slice(0, 10);
  return { start: addDays(today, -SYNC_DAYS_BACK), end: addDays(today, SYNC_DAYS_AHEAD) };
}

export function testWindow(now: Date, timeZone: string = BUSINESS_TIME_ZONE): ImportWindow {
  const today = businessDate(now, timeZone) ?? now.toISOString().slice(0, 10);
  return { start: today, end: addDays(today, TEST_DAYS - 1) };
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
  /** The download's standard columns when automatic updates were turned on (null: not checked, as on a test). */
  expectedColumns: readonly string[] | null;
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
      /** Appointments in the download on other days (left alone). */
      outsideWindow: number;
    }
  | { ok: false; kind: 'unreadable' | 'columns_changed'; message: string };

const list = (names: readonly string[]) => (names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function planSync(input: SyncPlanInput): SyncPlan {
  const all = parseServiceMinderExport(input.csv, { timeZone: input.timeZone });
  if (all.columns.length === 0 || (all.rows.length === 0 && all.cancelled.length === 0 && all.problems.some((p) => /not a .* appointment download|file is empty/i.test(p.message)))) {
    const why = all.problems[0]?.message ?? 'it is empty.';
    return { ok: false, kind: 'unreadable', message: `${SOURCE_LABEL}'s download could not be read: ${why}` };
  }
  if (input.expectedColumns) {
    const missing = input.expectedColumns.filter((c) => (COLUMNS_USED as readonly string[]).includes(c) && !(all.columns as readonly string[]).includes(c));
    if (missing.length) {
      return {
        ok: false,
        kind: 'columns_changed',
        message: `${SOURCE_LABEL}'s download has no ${list(missing)} column${missing.length === 1 ? '' : 's'} any more, so nothing was updated (it would clear ${missing.length === 1 ? 'it' : 'them'} on every appointment). The owner can test the connection again and turn automatic updates back on.`,
      };
    }
  }
  const { start, end } = input.window;
  const parse = narrowParse(all, (day) => day >= start && day <= end);
  const saved = settingsFromSaved(input.saved);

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
  const plan = applyMappings(parse, settings, input.profiles, input.crewMembers, input.crews);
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
  };
}

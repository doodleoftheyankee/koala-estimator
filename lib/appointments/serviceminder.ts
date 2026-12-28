// Reads the scheduling system's appointment download (a CSV the office uploads on /appointments)
// into appointments. The system's name is in one constant (SOURCE_LABEL), used for headings; the
// services, people and parts in a file are the franchise's own data, never code. Header names match
// whatever their case and spacing, columns may come in any order or be missing (only Id, Service and
// ScheduledStart are required), and columns this file does not know are the franchise's custom
// questions: kept as custom fields. A row that cannot be read becomes a problem and is left out;
// nothing here throws. A status column, when a download has one (the office's CSV does not; the
// API's download may), is read: a row it calls cancelled is left out, as if the file did not list
// it. The same reader serves the office's import and the automatic update (lib/appointments/sync),
// so both give the same appointments from the same download. Pure.

import { validTimeZone } from '@/lib/format';
import { STATE_NAMES } from '@/lib/quotes/consent';
import { parseCsvRecords } from './csv';
import { durationTooLong, MAX_DURATION_MINUTES, parseDuration, parseServiceMinderDateTime } from './time';

/** appointments.source for rows from this download. */
export const SOURCE = 'serviceminder';
/** The system's name, for headings ("Import from …", "Removed from …"). The only place it is written. */
export const SOURCE_LABEL = 'ServiceMinder';

/** The largest file and the most rows one import takes (a server action's body is at most 1 MB). */
export const MAX_IMPORT_BYTES = 900 * 1024;
export const MAX_IMPORT_ROWS = 5000;

/** Something in the file that could not be used. `line` is the spreadsheet row (the header is row 1). */
export interface ImportProblem {
  line: number;
  message: string;
}

/** One appointment as the file has it, cleaned up: no mapping to the app's people, crews or kinds yet. */
export interface ParsedAppointment {
  /** The spreadsheet row it came from (the header is row 1). */
  line: number;
  externalId: string;
  externalContactId: string | null;
  service: string;
  /** ISO 8601 instant (UTC). */
  startsAt: string;
  /** The business day it is on (YYYY-MM-DD). */
  localDay: string;
  durationMinutes: number | null;
  durationText: string | null;
  timeframe: string | null;
  customerName: string | null;
  /** Lowercased. */
  email: string | null;
  phone: string | null;
  street: string | null;
  street2: string | null;
  city: string | null;
  /** Two capital letters (a state's full name is turned into its code), else null. */
  state: string | null;
  zip: string | null;
  /** Trimmed, in file order, repeats kept ("Sales, Sales"). */
  parts: string[];
  agentName: string | null;
  additionalAgents: string[];
  notes: string | null;
  flashMessage: string | null;
  constraints: string | null;
  /** Every column this file does not know, by its header, when the row has an answer. */
  customFields: Record<string, string>;
}

/** A row the file lists as cancelled (its status column): left out, never imported as booked. */
export interface CancelledRow {
  line: number;
  externalId: string;
  /** The business day it was booked for (YYYY-MM-DD). */
  localDay: string;
}

/**
 * A row left out as a problem that has an Id (no Service, a start that is not a date and time, a
 * comma out of place): the appointment is in the file, only not readable. An automatic update keeps
 * what Koala has for it, never marking it removed for want of a row it could not read.
 */
export interface LeftOutRow {
  line: number;
  externalId: string;
}

export interface ServiceMinderParse {
  rows: ParsedAppointment[];
  problems: ImportProblem[];
  /** Rows left out (each is also a problem) that have an Id. */
  leftOut: LeftOutRow[];
  /** Rows left out because the file's status column calls them cancelled, deleted or void. */
  cancelled: CancelledRow[];
  /** The standard columns the file has, in STANDARD_COLUMNS order (none when it could not be read). */
  columns: StandardColumn[];
  /** The file's status or cancelled columns, as its header writes them (the office's CSV has none). */
  statusColumns: string[];
  /** The business's own question columns (the custom fields' labels), in file order. */
  customColumns: string[];
  /** Distinct services, people (agents and additional agents) and parts, in first-seen order. */
  serviceNames: string[];
  peopleNames: string[];
  partNames: string[];
  /** The first and last business day with an appointment (YYYY-MM-DD), null when there are none. */
  firstDay: string | null;
  lastDay: string | null;
}

/** The download's own columns, as it names them. Any other column is a custom field. */
export const STANDARD_COLUMNS = [
  'Id',
  'ContactId',
  'Service',
  'Parts',
  'ScheduledStart',
  'Duration',
  'Timeframe',
  'ActualStart',
  'ActualDuration',
  'Name',
  'Email',
  'Phone',
  'Address1',
  'Address2',
  'City',
  'State',
  'Zip',
  'ServiceAgentName',
  'AdditionalAgents',
  'Notes',
  'Constraints',
  'FlashMessage',
  'EnRouteDisplay',
  'GeoZones',
] as const;
export type StandardColumn = (typeof STANDARD_COLUMNS)[number];

export const REQUIRED_COLUMNS = ['Id', 'Service', 'ScheduledStart'] as const satisfies readonly StandardColumn[];

/**
 * A status column, by its header (as headerKey writes it): its value says cancelled, deleted or void
 * ("Cancelled", "Canceled by customer"). The office's CSV has none; whether the API's download does
 * is not documented, so both spellings are read.
 */
const STATUS_HEADERS = new Set(['status', 'appointmentstatus']);
/** A yes/no column saying the appointment is cancelled or deleted ("Cancelled: true"). */
const CANCELLED_FLAG_HEADERS = new Set(['cancelled', 'canceled', 'iscancelled', 'iscanceled', 'deleted', 'isdeleted']);
const CANCELLED_STATUS = /cancel|delet|\bvoid/i;
const YES = /^(true|yes|y|1|x)$/i;

/** A status or cancelled column's header (as headerKey writes it): what tells a cancelled appointment. */
export function isStatusHeader(key: string): boolean {
  return STATUS_HEADERS.has(key) || CANCELLED_FLAG_HEADERS.has(key);
}

/** A header as it is matched: case, spaces and punctuation do not count ("Scheduled Start" = "ScheduledStart"). */
export function headerKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** A name as it is matched (people, services, parts): case and repeated spaces do not count. */
export function nameKey(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

const STANDARD_BY_KEY = new Map<string, StandardColumn>(STANDARD_COLUMNS.map((c) => [headerKey(c), c]));
/**
 * Other names a download gives a standard column, by headerKey: the API's download calls the ZIP
 * "Postal Code", the office's CSV "Zip". A column with the standard name itself always wins.
 */
const OTHER_NAMES = new Map<string, StandardColumn>([
  ['postalcode', 'Zip'],
  ['zipcode', 'Zip'],
]);

/** The standard column a header is another name of ("Postal Code": Zip), or null. */
export function otherNameOf(header: string): StandardColumn | null {
  return OTHER_NAMES.get(headerKey(header)) ?? null;
}

/** A column as downloads are compared: headerKey, with another name of a standard column as that column. */
export function columnKey(header: string): string {
  return headerKey(otherNameOf(header) ?? header);
}
const STATE_CODES = new Map<string, string>(Object.entries(STATE_NAMES).map(([code, name]) => [nameKey(name), code]));

const oneLine = (v: string): string | null => {
  const s = v.replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
};

const multiLine = (v: string): string | null => {
  const s = v
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .trim();
  return s === '' ? null : s;
};

const list = (v: string, separators: RegExp): string[] =>
  v
    .split(separators)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

function stateCode(v: string): string | null {
  const s = oneLine(v);
  if (!s) return null;
  if (/^[a-z]{2}$/i.test(s)) return s.toUpperCase();
  return STATE_CODES.get(nameKey(s.replace(/\./g, ''))) ?? null;
}

function zipCode(v: string): string | null {
  const s = oneLine(v);
  if (!s) return null;
  // A spreadsheet that saw a number dropped the leading zero ("7030" for 07030).
  return /^\d{4}$/.test(s) ? `0${s}` : s;
}

/** Distinct values by nameKey, first spelling kept, in order. */
function distinct(values: Iterable<string>): string[] {
  const seen = new Map<string, string>();
  for (const v of values) if (!seen.has(nameKey(v))) seen.set(nameKey(v), v);
  return [...seen.values()];
}

function result(
  rows: ParsedAppointment[],
  problems: ImportProblem[],
  cancelled: CancelledRow[] = [],
  columns: StandardColumn[] = [],
  leftOut: LeftOutRow[] = [],
  statusColumns: string[] = [],
  customColumns: string[] = [],
): ServiceMinderParse {
  const days = rows.map((r) => r.localDay).sort();
  return {
    rows,
    problems,
    leftOut,
    cancelled,
    columns,
    statusColumns,
    customColumns,
    serviceNames: distinct(rows.map((r) => r.service)),
    peopleNames: distinct(rows.flatMap((r) => [...(r.agentName ? [r.agentName] : []), ...r.additionalAgents])),
    partNames: distinct(rows.flatMap((r) => r.parts)),
    firstDay: days[0] ?? null,
    lastDay: days.at(-1) ?? null,
  };
}

/**
 * The appointments in a download, read in `timeZone` (the business time zone), with a problem for
 * each row left out. A file without the required columns gives no rows and one problem.
 */
export function parseServiceMinderExport(text: string, opts: { timeZone: string }): ServiceMinderParse {
  const fatal = (message: string, line = 1, columns: StandardColumn[] = []) => result([], [{ line, message }], [], columns);
  const timeZone = validTimeZone(opts.timeZone);
  if (!timeZone) return fatal(`The business time zone "${opts.timeZone}" is not a time zone, so no time in the file can be read.`);

  const records = parseCsvRecords(text);
  const header = records[0];
  if (!header) return fatal('The file is empty.');

  // Where each column is: the first column with a standard name wins; the rest are custom fields.
  const at = new Map<StandardColumn, number>();
  const custom: Array<{ index: number; label: string }> = [];
  const labels = new Set<string>();
  const statusAt: number[] = [];
  const flagAt: number[] = [];
  const statusColumns: string[] = [];
  const named = new Set(header.fields.map(headerKey));
  header.fields.forEach((raw, index) => {
    const name = raw.replace(/\s+/g, ' ').trim();
    const key = headerKey(name);
    const other = otherNameOf(name);
    const std = STANDARD_BY_KEY.get(key) ?? (other && !named.has(headerKey(other)) ? other : undefined);
    if (std && !at.has(std)) {
      at.set(std, index);
      return;
    }
    if (STATUS_HEADERS.has(key) || CANCELLED_FLAG_HEADERS.has(key)) statusColumns.push(name);
    if (STATUS_HEADERS.has(key)) return void statusAt.push(index);
    if (CANCELLED_FLAG_HEADERS.has(key)) return void flagAt.push(index);
    let label = name || `Column ${index + 1}`;
    for (let n = 2; labels.has(nameKey(label)); n++) label = `${name || `Column ${index + 1}`} (${n})`;
    labels.add(nameKey(label));
    custom.push({ index, label });
  });
  const columns = STANDARD_COLUMNS.filter((c) => at.has(c));
  const missing = REQUIRED_COLUMNS.filter((c) => !at.has(c));
  if (missing.length > 0) {
    const names = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`;
    return fatal(
      `This is not a ${SOURCE_LABEL} appointment download: it has no ${names} column${missing.length === 1 ? '' : 's'}. Download the appointments from ${SOURCE_LABEL} again as a CSV file.`,
      header.row,
      columns,
    );
  }

  const rows: ParsedAppointment[] = [];
  const problems: ImportProblem[] = [];
  const leftOut: LeftOutRow[] = [];
  const cancelled: CancelledRow[] = [];
  const seenIds = new Map<string, number>();
  const isCancelled = (fields: string[]) =>
    statusAt.some((i) => CANCELLED_STATUS.test(fields[i] ?? '')) || flagAt.some((i) => YES.test((fields[i] ?? '').trim()));

  for (const record of records.slice(1)) {
    const { fields, row: line } = record;
    if (fields.every((f) => f.trim() === '')) continue;
    const cell = (c: StandardColumn): string => {
      const i = at.get(c);
      return i === undefined ? '' : (fields[i] ?? '');
    };
    const who = oneLine(cell('Name'));
    const problem = (message: string) =>
      problems.push({ line, message: who ? `${who}: ${message}` : `${message[0]!.toUpperCase()}${message.slice(1)}` });
    // Left out, though the file lists it: the update keeps what Koala has for this Id.
    const leaveOut = (externalId: string | null, message: string) => {
      problem(message);
      if (externalId) leftOut.push({ line, externalId });
    };

    if (fields.slice(header.fields.length).some((f) => f.trim() !== '')) {
      leaveOut(
        oneLine(cell('Id')),
        `this row has ${fields.length} values but the header has ${header.fields.length} columns (a comma or quote out of place?). Left out.`,
      );
      continue;
    }
    const externalId = oneLine(cell('Id'));
    if (!externalId) {
      problem('no Id. Left out.');
      continue;
    }
    const service = oneLine(cell('Service'));
    if (!service) {
      leaveOut(externalId, `appointment ${externalId} has no Service. Left out.`);
      continue;
    }
    const startText = oneLine(cell('ScheduledStart'));
    const start = parseServiceMinderDateTime(startText, timeZone);
    if (!start) {
      leaveOut(
        externalId,
        startText
          ? `appointment ${externalId} starts at "${startText}", which is not a date and time. Left out.`
          : `appointment ${externalId} has no ScheduledStart. Left out.`,
      );
      continue;
    }
    const firstLine = seenIds.get(nameKey(externalId));
    if (firstLine !== undefined) {
      problem(`appointment ${externalId} is also on row ${firstLine}; only that row is used.`);
      continue;
    }
    seenIds.set(nameKey(externalId), line);
    // Cancelled in the scheduling system: as if the file did not list it (an import whose days
    // cover it marks a stored copy removed).
    if (isCancelled(fields)) {
      cancelled.push({ line, externalId, localDay: start.localDay });
      continue;
    }

    const customFields: Record<string, string> = {};
    for (const c of custom) {
      const value = multiLine(fields[c.index] ?? '');
      if (value !== null) customFields[c.label] = value;
    }
    const durationText = oneLine(cell('Duration'));
    // Kept without a length (the words stay as written): one bad cell never stops the import.
    if (durationTooLong(durationText)) {
      problem(`appointment ${externalId} lasts "${durationText}", longer than ${MAX_DURATION_MINUTES / (24 * 60)} days, so it is imported without a length.`);
    }

    rows.push({
      line,
      externalId,
      externalContactId: oneLine(cell('ContactId')),
      service,
      startsAt: start.startsAt,
      localDay: start.localDay,
      durationMinutes: parseDuration(durationText),
      durationText,
      timeframe: oneLine(cell('Timeframe')),
      customerName: who,
      email: oneLine(cell('Email'))?.toLowerCase() ?? null,
      phone: oneLine(cell('Phone')),
      street: oneLine(cell('Address1')),
      street2: oneLine(cell('Address2')),
      city: oneLine(cell('City')),
      state: stateCode(cell('State')),
      zip: zipCode(cell('Zip')),
      parts: list(cell('Parts'), /,/),
      agentName: oneLine(cell('ServiceAgentName')),
      additionalAgents: list(cell('AdditionalAgents'), /[,;]/),
      notes: multiLine(cell('Notes')),
      flashMessage: multiLine(cell('FlashMessage')),
      constraints: multiLine(cell('Constraints')),
      customFields,
    });
  }
  return result(
    rows,
    problems,
    cancelled,
    columns,
    leftOut,
    statusColumns,
    custom.map((c) => c.label),
  );
}

/**
 * The same parse kept to the business days `keepDay` accepts (and to the rows whose Id `keepId`
 * accepts, whatever their day): their rows and cancelled rows, the names and days of those rows, the
 * problems of kept rows and of rows that have no day (a row that could not be read is never known to
 * be on another day, so every row left out stays). The automatic update downloads the whole account
 * and keeps the days it speaks for, as a download of only those days would read, and the bookings it
 * has on those days that ServiceMinder moved elsewhere.
 */
export function narrowParse(parse: ServiceMinderParse, keepDay: (localDay: string) => boolean, keepId: (externalId: string) => boolean = () => false): ServiceMinderParse {
  const keep = (r: { localDay: string; externalId: string }) => keepDay(r.localDay) || keepId(r.externalId);
  const rows = parse.rows.filter(keep);
  const otherDays = new Set([...parse.rows.filter((r) => !keep(r)), ...parse.cancelled.filter((c) => !keep(c))].map((r) => r.line));
  return result(
    rows,
    parse.problems.filter((p) => !otherDays.has(p.line)),
    parse.cancelled.filter(keep),
    parse.columns,
    parse.leftOut,
    parse.statusColumns,
    parse.customColumns,
  );
}

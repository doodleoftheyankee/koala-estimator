// ServiceMinder's API, as its public documentation describes it, read defensively (what the
// documentation does not say is confirmed on the owner's first Test connection: docs/serviceminder-sync.md).
//
// The download (preferred: the same file as the office's CSV, so Notes, Parts and the business's own
// questions come through and the same reader reads it), asked only for the days an update needs
// (Appointments.ScheduledFrom/ScheduledThrough), never the account's whole history (ServiceMinder's
// API guidelines: no full dataset again on a schedule), with the business's own questions and every
// appointment but a cancelled one (DOWNLOAD_SETTINGS):
//   POST /api/download/startdownload  {ApiKey, UserId, Kind: 'appointments', RowId?,
//                                      Appointments: {ScheduledFrom, ScheduledThrough, IncludeCustomFields,
//                                                     Scheduled, Queued, Started, Completed, Canceled}}  -> DownloadId
//   POST /api/download/downloadstatus {ApiKey, UserId, DownloadId}                   -> Records, Ready
//   POST /api/download/getdownload    {ApiKey, UserId, DownloadId}                   -> the file
// At most 25,000 records a download, from RowId up in Id order: the next page starts at the highest
// Id + 1. The data is complete for every appointment only when every page came (the last one not
// full) holding the Records its status counted; the pages that came are complete for their Ids, and
// a page not ready yet is kept, so the next update reads on from there. A page holding other than
// its Records (cut short) is not used; a status without Records leaves the data not known complete.
//
// The appointment list (only when the download cannot be had: the user id is not one ServiceMinder
// knows, the user has no Reports access, the queue is full, the download is not ready in time or
// cannot be read):
//   POST /api/appointments/query {ApiKey, FromDate, ThroughDate (exclusive), Skip, Take <= 500,
//                                 IncludeContact} -> Count, Appointments (ordered by id)
// Each slot (ServiceMinder's documented AppointmentSlot: slotToRecord) is read into the download's
// columns; it has fewer than the download, and an update keeps what each appointment has for the
// rest. It counts as complete only when one answer held all of it (Count, in one page): Skip and
// Take over a list that changes between pages can skip one, and a skipped appointment must never be
// taken for a removed one. It holds only the days asked for, so an update also asks it for the days
// after its own (fetchServiceMinderList) for a booking it no longer has on them (moved, not gone).
//
// The account's staff users (only to save the connection: an email typed for the user id is looked
// up here; fetchServiceMinderUsers):
//   POST /api/user/all {ApiKey} -> Matches: User[] (Id, Email, Name, Active, ServiceAgentId, Role)
//
// Errors usually come back as HTTP 200 with a ResultCode and a Message: a ResultCode other than 0
// (or "Success") is an error. A download request answered with no download id but a Message is
// ServiceMinder refusing it in those words, whatever its ResultCode (production, Dec 11: the request
// echoed back with ResultCode 0 and "UserId not valid"). The key is sent only in request bodies and
// never put in a message. Nothing here writes anything. No 'server-only': the tests run it against
// the stand-in.
import { BUSINESS_TIME_ZONE } from '@/lib/format';
import { addDays } from '@/lib/jobs/dates';
import { parseCsvRecords } from '../csv';
import { parseDuration } from '../time';

/**
 * What the download holds besides its days (ServiceMinder's downloadappointmentsettings, the
 * switches of the web's Downloads form; what one left out does is not documented), set on every page
 * so the file is the office's CSV:
 *  - IncludeCustomFields: the business's own questions as columns ("Attic access"): without them an
 *    update would clear every answer the office's import stored;
 *  - Scheduled, Queued, Started and Completed: every appointment that is booked, under way or done
 *    (an install finished last week is on the update's days: left out, it would be marked removed);
 *  - Canceled: false. The office's CSV has no status column, so a cancelled appointment in the file
 *    would read as booked; left out, it drops out of the file, and a complete update marks it removed
 *    (a status column, when ServiceMinder sends one, is still read: serviceminder.ts).
 */
export const DOWNLOAD_SETTINGS = {
  Scheduled: true,
  Queued: true,
  Started: true,
  Completed: true,
  Canceled: false,
  IncludeCustomFields: true,
} as const;

export const DOWNLOAD_PAGE_RECORDS = 25_000;
export const QUERY_TAKE = 500;
/**
 * A download kept for the next run is used while it is this fresh: longer than the longest wait
 * before the next update that starts on its own (an app opening comes at the soonest an hour after a
 * success, CLAIM.open, and the nightly run once a day whatever happened), so that update reads it
 * instead of asking for another (each download asked for is read: none is left in ServiceMinder's
 * queue every hour, and a page still being prepared is not dropped for page 1 again). Its data is as
 * old as when it was asked for, and whatever Koala changed since is newer and held (p_hold.as_of), so
 * an older download never takes anything back. Older than this, or no longer in ServiceMinder, it is
 * asked for again.
 */
export const PENDING_MAX_AGE_MS = 26 * 60 * 60_000;
/** A request that takes longer than this has failed. */
const REQUEST_TIMEOUT_MS = 30_000;

export interface ServiceMinderCredentials {
  apiKey: string;
  userId: string;
}

export type ServiceMinderErrorKind = 'bad_key' | 'bad_user' | 'no_reports_access' | 'unavailable' | 'not_ready' | 'busy' | 'unreadable' | 'refused';

export interface ServiceMinderError {
  kind: ServiceMinderErrorKind;
  /** Plain words for the owner (no key, no user id). */
  message: string;
}

/** A download ServiceMinder was still preparing when a run stopped waiting: the next run waits on it. */
export interface PendingDownload {
  id: string;
  /** The first Id it holds (the download's RowId: 0 for the start). */
  rowId: number;
  /** Which page of the download it is (1 for the start). */
  page: number;
  /** When it was asked for, by this server's clock (a kept download is used only while fresh). */
  queuedAt: string;
  /**
   * When the run that asked for it started, by the database's clock (FetchOptions.asOf): its data is
   * no older, and whatever Koala changed after it is newer and is held when it is applied.
   */
  asOf: string;
}

export interface ApiDeps {
  baseUrl: string;
  /** Records in a full download page (ServiceMinder's is 25,000; the stand-in's tests use fewer). */
  pageRecords?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface FetchOptions {
  /** Business days, both inclusive (the list's FromDate and ThroughDate). */
  window: { start: string; end: string };
  /**
   * The business days the download is asked for, both inclusive (its ScheduledFrom and
   * ScheduledThrough, a day wider each side: ServiceMinder's clock may not be the business's): the
   * window, and the days after it a booking moved off it is looked for on. Never the whole account.
   */
  days: { from: string; through: string };
  /** Stop waiting for a download at this time (ms since 1970). */
  deadline: number;
  pending: PendingDownload | null;
  /**
   * When this run started, by the database's clock (ISO): everything asked for here is no older. A
   * download kept for the next run carries it.
   */
  asOf: string;
}

export type FetchOutcome =
  | {
      ok: true;
      via: 'download' | 'query';
      /** The appointments as a CSV file with the download's column names. */
      csv: string;
      /**
       * Every appointment it speaks for is in it (every page of those came, with no error): only then
       * may an appointment missing from it be marked removed.
       */
      complete: boolean;
      /** The Ids it speaks for when complete: null for every appointment, else a range (part of the download). */
      ids: IdRange | null;
      /** Why not complete, in plain words. */
      incomplete: string | null;
      /** Why the list was read instead of the download. */
      downloadProblem: ServiceMinderError | null;
      pending: PendingDownload | null;
      pages: number;
      /**
       * The data is no older than this (database clock, ISO): the run's asOf, or the asOf of the kept
       * download it came from. What Koala changed after it is newer than the data.
       */
      asOf: string;
    }
  | { ok: false; error: ServiceMinderError; pending: PendingDownload | null };

const SM = 'ServiceMinder';

/** ServiceMinder's own message, safe to show: no key, no user id, one line, at most 200 characters. */
export function cleanMessage(message: unknown, creds: ServiceMinderCredentials): string | null {
  if (typeof message !== 'string') return null;
  let m = message;
  if (creds.apiKey) m = m.split(creds.apiKey).join('[key]');
  if (creds.userId) m = m.split(creds.userId).join('[user]');
  m = m.replace(/\s+/g, ' ').trim();
  if (!m) return null;
  return m.length > 200 ? `${m.slice(0, 197)}...` : m;
}

/**
 * ServiceMinder's own words, quoted as they came, ended as a sentence: other words often follow them
 * ("... instead: <these words> The list does not carry ...").
 */
const said = (m: string | null) => (m ? ` ${SM} said: "${m}"${/[.!?]$/.test(m) ? '' : '.'}` : '');

/** What each call asks ServiceMinder for, as its words say it. */
type Where = 'download' | 'query' | 'users';
const ASKED: Record<Where, string> = { download: 'download', query: 'appointment list', users: 'list of users' };

/** A non-zero ResultCode, or a word other than success, is an error; none at all is not. */
function failedCode(code: unknown): boolean {
  if (code === undefined || code === null || code === '') return false;
  if (typeof code === 'number') return code !== 0;
  if (typeof code === 'string') return !/^(0|success|ok|succeeded)$/i.test(code.trim());
  return true;
}

/**
 * A download refused for its user id: one ServiceMinder does not know ("UserId not valid", "Invalid
 * user", "User not found"), as opposed to a user it knows who may not see Reports.
 */
const USER_ID_REFUSED = /user ?id|\b(invalid|unknown|no such) user\b|\buser (is )?(not valid|invalid|unknown|not found|does not exist)/i;

/** What an error that came back with a ResultCode (or a Message instead of a download id) means. */
function classify(message: string | null, where: Where): ServiceMinderErrorKind {
  // Read without what cleanMessage put in place of the key and the user id ("[user]" is no word of ServiceMinder's).
  const m = (message ?? '').replace(/\[(key|user)\]/g, '');
  if (/api ?key|apikey|unauthori[sz]ed|authenticat|invalid key|key (is )?(invalid|expired|revoked|disabled)/i.test(m)) return 'bad_key';
  if (/queue|too many|limit/i.test(m)) return 'busy';
  if (/not ready|in progress|processing|pending/i.test(m)) return 'not_ready';
  if (where === 'download' && /report|permission|access|not allowed|forbidden/i.test(m)) return 'no_reports_access';
  if (where === 'download' && USER_ID_REFUSED.test(m)) return 'bad_user';
  if (where === 'download' && /user/i.test(m)) return 'no_reports_access';
  return 'refused';
}

/**
 * What the owner does about a user id ServiceMinder does not know (said on the Connect card's test and
 * in the status line, for the owner and the office, after "the download could not be used, so ... the
 * appointment list was read"). Saving turns automatic updates off until they are turned on again after
 * a test (serviceminder_save_connection), so the steps end there: without it no update runs at all.
 */
export const BAD_USER_WORDS = `${SM} did not accept the user id Koala sends with the download. In Connect ${SM}, tap Replace key, paste the API key again, type the email of a ${SM} user who can see Reports (the owner, for example), tap Save, then Test connection, then Turn on automatic updates (saving turns them off).`;

function errorWords(kind: ServiceMinderErrorKind, message: string | null, where: Where): string {
  switch (kind) {
    case 'bad_key':
      return `${SM} did not accept the API key. Check it in ${SM} (Control Panel, API Keys) and paste it again.${said(message)}`;
    case 'bad_user':
      return `${BAD_USER_WORDS}${said(message)}`;
    case 'no_reports_access':
      return `${SM} would not run the download for this user. The user id must be a ${SM} user with access to Reports.${said(message)}`;
    case 'busy':
      return `${SM} has too many downloads waiting for this account.${said(message)}`;
    case 'not_ready':
      return `${SM} had not finished preparing the download.${said(message)}`;
    default:
      return `${SM} refused the ${ASKED[where]}.${said(message)}`;
  }
}

/** An answer that worked: its JSON (if it is JSON), its text, its content type and its first bytes (what the body is). */
type Answer = { ok: true; json: unknown; text: string; type: string; head: Uint8Array } | { ok: false; error: ServiceMinderError };

/** One POST. Any error is an answer (never a throw). */
async function post(deps: Required<ApiDeps>, path: string, body: Record<string, unknown>, creds: ServiceMinderCredentials, where: Where): Promise<Answer> {
  let res: Response;
  try {
    res = await deps.fetch(`${deps.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/csv, */*' },
      body: JSON.stringify({ ApiKey: creds.apiKey, ...body }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch {
    return { ok: false, error: { kind: 'unavailable', message: `${SM} could not be reached. Koala tries again later.` } };
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch {
    return { ok: false, error: { kind: 'unavailable', message: `${SM}'s answer was cut off. Koala tries again later.` } };
  }
  // As Response.text() reads it (UTF-8, a byte order mark dropped); the first bytes say what it is.
  const text = new TextDecoder().decode(bytes);
  const type = res.headers.get('content-type') ?? '';
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: { kind: 'bad_key', message: errorWords('bad_key', null, where) } };
  }
  if (res.status === 429) return { ok: false, error: { kind: 'busy', message: errorWords('busy', null, where) } };
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    return { ok: false, error: { kind: 'refused', message: `${SM} does not offer the ${ASKED[where]} here (HTTP ${res.status}).` } };
  }
  if (res.status >= 500) {
    return { ok: false, error: { kind: 'unavailable', message: `${SM} is having trouble right now (HTTP ${res.status}). Koala tries again later.` } };
  }
  let json: unknown = undefined;
  if (/json/i.test(type) || /^\s*[[{"]/.test(text)) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  if (res.status >= 400) {
    const m = json && typeof json === 'object' && !Array.isArray(json) ? cleanMessage(anyCase(json as Record<string, unknown>, 'Message'), creds) : null;
    const kind = classify(m, where);
    return { ok: false, error: { kind, message: errorWords(kind, m, where) } };
  }
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const o = json as Record<string, unknown>;
    if (failedCode(anyCase(o, 'ResultCode'))) {
      const m = cleanMessage(anyCase(o, 'Message'), creds);
      const kind = classify(m, where);
      return { ok: false, error: { kind, message: errorWords(kind, m, where) } };
    }
  }
  return { ok: true, json, text, type, head: bytes.subarray(0, 8) };
}

const notJson = (what: string, shape?: string): ServiceMinderError => ({
  kind: 'unavailable',
  message: `${SM}'s answer to the ${what} could not be read (not what its API sends${shape ? `: it sent ${shape}` : ''}). Koala tries again later.`,
});

/** Words that only say a call worked: a Message of these with no download id is no refusal. */
const SUCCESS_WORDS = /^(0|ok|okay|success|successful|succeeded|done|received)\.?$/i;

/**
 * A download request answered with no download id but with ServiceMinder's own words (a Message, its
 * ResultCode 0 or missing): ServiceMinder refusing it in those words, its kind as for an error
 * (classify). Production, Dec 11: the request echoed back with ResultCode 0 and "UserId not valid".
 * Null when the answer says nothing (then its shape is said instead: answerShape) or only that it
 * worked.
 */
function refusalIn(answer: { json: unknown }, creds: ServiceMinderCredentials): ServiceMinderError | null {
  const j = answer.json;
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const m = cleanMessage(anyCase(j as Record<string, unknown>, 'Message'), creds);
  if (m === null || SUCCESS_WORDS.test(m)) return null;
  const kind = classify(m, 'download');
  return { kind, message: errorWords(kind, m, 'download') };
}

/**
 * What an answer looked like, for the status line when it could not be read: its kind and, for a JSON
 * object, its field names and their types. Never a value (no id, no name, no key): a name that does
 * not look like a field's (a long run of digits or hex, a space, the key or the user id) is shown as
 * "a field", and the content type only when it is a plain media type.
 */
export function answerShape(answer: { json: unknown; text: string; type: string }, creds?: { apiKey: string; userId: string }): string {
  const t = answer.type.split(';')[0]!.trim().toLowerCase();
  const label = /^[a-z]+\/[a-z0-9.+-]{1,40}$/.test(t) ? t : t === '' ? 'no content type' : 'an unknown content type';
  const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);
  const secret = [creds?.apiKey, creds?.userId === undefined ? undefined : String(creds.userId)].filter((x): x is string => !!x && x.length >= 3).map((x) => x.toLowerCase());
  const name = (k: string) =>
    /^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(k) && !/\d{4,}|[0-9a-f]{12,}/i.test(k) && !secret.some((x) => k.toLowerCase().includes(x)) ? k : 'a field';
  const j = answer.json;
  if (j === undefined) return `${answer.text.trim() === '' ? 'nothing' : `text of ${answer.text.length} characters`} (${label})`;
  if (j && typeof j === 'object' && !Array.isArray(j)) {
    const all = Object.entries(j as Record<string, unknown>);
    // The fields with something in them first (what the answer holds), then the empty ones that say
    // most (an id, a result, a message, a status); the rest of the empty ones only counted.
    const filled = all.filter(([, v]) => v !== null && v !== undefined && v !== '');
    const telling = all.filter(([k, v]) => (v === null || v === undefined || v === '') && /id$|download|result|message|status|error|code/i.test(k));
    const shown = filled.slice(0, 10).map(([k, v]) => `${name(k)} (${kind(v)})`);
    const empty = telling.slice(0, 6).map(([k, v]) => `${name(k)} (${v === '' ? 'empty' : 'null'})`);
    const left = all.length - shown.length - empty.length;
    const parts = [...shown, ...empty];
    // ServiceMinder's own result code and words, when it sent them (the key and the user id taken out).
    const o = j as Record<string, unknown>;
    const code = anyCase(o, 'ResultCode');
    const words = creds ? cleanMessage(anyCase(o, 'Message'), creds) : null;
    const extra = [
      typeof code === 'number' || (typeof code === 'string' && /^\w{1,20}$/.test(code)) ? `ResultCode ${String(code)}` : null,
      words ? `Message "${words}"` : null,
    ].filter(Boolean);
    return `JSON with ${parts.length ? parts.join(', ') : 'no fields'}${left > 0 ? ` and ${left} other empty field${left === 1 ? '' : 's'}` : ''}${extra.length ? `; ${extra.join(', ')}` : ''} (${label})`;
  }
  return `JSON ${kind(j)} (${label})`;
}

/**
 * A field of a JSON object by its name in any letter case (ServiceMinder documents DownloadId; an
 * answer may say downloadId): the first of the names that holds a value (null or missing: the next).
 */
function anyCase(o: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) if (o[name] !== undefined && o[name] !== null) return o[name];
  const want = names.map((n) => n.toLowerCase());
  for (const w of want) for (const [k, v] of Object.entries(o)) if (k.toLowerCase() === w && v !== undefined && v !== null) return v;
  return undefined;
}

/**
 * An id a download may have: a word of letters, digits, _ and - with a digit in it (a GUID, DL-17),
 * that says nothing of an error; or a whole number from 1.
 */
const ID_WORD = /^(?=.*\d)[A-Za-z0-9_-]{1,200}$/;
const NOT_AN_ID = /^err|error|fail|invalid|denied|refused|unauthori[sz]ed|forbidden|exception/i;

/**
 * The id of the download ServiceMinder started, and how surely it is one.
 *  - From a field named DownloadId (any letter case), at the top or one level in (as some APIs wrap
 *    their answer; never in a part that says it failed): exactly as sent, any one word of 1-200
 *    characters (dots, colons, letters only, leading zeros all kept), or a whole number from 1; never
 *    a bare error word. sure: true.
 *  - Else an Id at the top, or the bare id the answer is (a JSON string or number, or one word of
 *    plain text): only a word with a digit in it that says nothing of an error (a GUID, DL-17), or a
 *    whole number from 1, exactly as sent. sure: false.
 * Null when the answer holds none: never "OK", "Success", "Error:5", an error's words, 0 or -1.
 */
export function readDownloadId(answer: { json: unknown; text: string }): { id: string; sure: boolean } | null {
  const number = (v: number) => (Number.isSafeInteger(v) && v >= 1 ? String(v) : null);
  const digits = (t: string) => (/^\d+$/.test(t) ? (/[1-9]/.test(t) ? t : null) : undefined);
  const strong = (v: unknown): string | null => {
    if (typeof v === 'number') return number(v);
    if (typeof v !== 'string') return null;
    const t = v.trim();
    const d = digits(t);
    if (d !== undefined) return d;
    if (t === '' || t.length > 200 || /[\s\u0000-\u001f\u007f]/.test(t) || /^-\d/.test(t)) return null;
    return /^(error|errors|fail|failed|failure|invalid|denied|refused|unauthori[sz]ed|forbidden|null|undefined|none|ok|success|true|false)$/i.test(t) ? null : t;
  };
  const weak = (v: unknown): string | null => {
    if (typeof v === 'number') return number(v);
    if (typeof v !== 'string') return null;
    const t = v.trim();
    const d = digits(t);
    if (d !== undefined) return d;
    return ID_WORD.test(t) && !/^-/.test(t) && !NOT_AN_ID.test(t) ? t : null;
  };
  const named = (o: Record<string, unknown>) => strong(anyCase(o, 'DownloadId', 'DownloadID', 'Download_Id'));
  const sure = (id: string | null) => (id === null ? null : { id, sure: true });
  const unsure = (id: string | null) => (id === null ? null : { id, sure: false });
  const j = answer.json;
  if (typeof j === 'number') {
    // A long number loses digits as a JSON number: the answer's own text keeps them.
    const t = answer.text.trim();
    return unsure(/^\d{16,}$/.test(t) ? weak(t) : weak(j));
  }
  if (typeof j === 'string') return unsure(weak(j));
  if (j && typeof j === 'object' && !Array.isArray(j)) {
    const o = j as Record<string, unknown>;
    const top = named(o);
    if (top) return sure(top);
    for (const v of Object.values(o)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && !failedCode(anyCase(v as Record<string, unknown>, 'ResultCode'))) {
        const inner = named(v as Record<string, unknown>);
        if (inner) return sure(inner);
      }
    }
    return unsure(weak(anyCase(o, 'Id')));
  }
  if (j === undefined) return unsure(weak(answer.text.replace(/^\s*"(.*)"\s*$/s, '$1')));
  return null;
}

/** The id of the download ServiceMinder started (readDownloadId), or null. */
export function downloadIdOf(answer: { json: unknown; text: string }): string | null {
  return readDownloadId(answer)?.id ?? null;
}

/** The dependencies with their defaults: ServiceMinder's page size, the global fetch, real waits and clock. */
function withDefaults(deps: ApiDeps): Required<ApiDeps> {
  return {
    baseUrl: deps.baseUrl.replace(/\/+$/, ''),
    pageRecords: deps.pageRecords ?? DOWNLOAD_PAGE_RECORDS,
    fetch: deps.fetch ?? fetch,
    sleep: deps.sleep ?? ((ms) => new Promise((ok) => setTimeout(ok, ms))),
    now: deps.now ?? Date.now,
  };
}

// ---------------------------------------------------------------------------------------------
// The download
// ---------------------------------------------------------------------------------------------

interface Page {
  header: string[];
  rows: string[][];
}

/** What a file's first bytes say it is when it is no text: a zip (an .xlsx workbook is one) or an old Excel workbook. */
function binaryKind(head: Uint8Array): string | null {
  // PK 03 04 (PK 05 06 empty, PK 07 08 spanned).
  if (head[0] === 0x50 && head[1] === 0x4b && [0x03, 0x05, 0x07].includes(head[2] ?? -1) && head[3] === (head[2] ?? -2) + 1) return 'a zip file';
  if ([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => head[i] === b)) return 'an Excel workbook';
  return null;
}

/**
 * The records of a downloaded file: CSV text, JSON records, or JSON holding the CSV. What the body is
 * decides, never its label: the CSV sent as a file to save (application/octet-stream, an attachment)
 * or labelled as Excel is still the CSV (csvPage wants its Id column); a zip or a workbook, by its
 * first bytes, cannot be read yet.
 */
function readFile(answer: { json: unknown; text: string; type: string; head: Uint8Array }): Page | ServiceMinderError {
  const unreadable = (what: string): ServiceMinderError => ({
    kind: 'unreadable',
    message: `${SM} sent the download as ${what}, which Koala cannot read yet. The appointment list is used instead.`,
  });
  const binary = binaryKind(answer.head);
  if (binary) return unreadable(answer.type ? `${binary}, labelled ${answer.type}` : binary);
  let records: unknown = null;
  if (answer.json !== undefined) {
    const j = answer.json;
    if (typeof j === 'string') return csvPage(j) ?? unreadable('text that is not a CSV file');
    if (Array.isArray(j)) records = j;
    else if (j && typeof j === 'object') {
      const o = j as Record<string, unknown>;
      const inner = ['Records', 'Appointments', 'Data', 'Rows', 'Items'].map((k) => o[k]).find((v) => Array.isArray(v) || typeof v === 'string');
      if (typeof inner === 'string') return csvPage(inner) ?? unreadable('text that is not a CSV file');
      if (Array.isArray(inner)) records = inner;
    }
    if (!Array.isArray(records)) return unreadable(answer.type || 'JSON');
    return recordsPage(records);
  }
  return csvPage(answer.text) ?? unreadable(answer.type || 'text that is not a CSV file');
}

function csvPage(text: string): Page | null {
  const records = parseCsvRecords(text);
  const header = records[0]?.fields;
  if (!header || !header.some((h) => /^\s*id\s*$/i.test(h))) return records.length === 0 ? { header: [], rows: [] } : null;
  return { header, rows: records.slice(1).map((r) => r.fields) };
}

function recordsPage(records: unknown[]): Page {
  const header: string[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    if (!r || typeof r !== 'object') continue;
    for (const k of Object.keys(r)) {
      if (seen.has(k)) continue;
      seen.add(k);
      header.push(k);
    }
  }
  const cell = (v: unknown) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map(String).join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
  return { header, rows: records.filter((r) => r && typeof r === 'object').map((r) => header.map((h) => cell((r as Record<string, unknown>)[h]))) };
}

const quote = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Records back into one CSV file (what the office's download looks like). */
export function toCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map((r) => r.map(quote).join(',')).join('\r\n') + '\r\n';
}

function maxId(page: Page): number | null {
  const at = page.header.findIndex((h) => /^\s*id\s*$/i.test(h));
  if (at < 0) return null;
  let max: number | null = null;
  for (const r of page.rows) {
    const s = (r[at] ?? '').trim();
    if (!/^\d+$/.test(s)) return null;
    max = Math.max(max ?? 0, Number(s));
  }
  return max;
}

/** Ready, with the records the file holds as its status counts them (null: the status did not say). */
type Waited = { ready: true; records: number | null } | { ready: false; gone: boolean } | { error: ServiceMinderError };

/** A count ServiceMinder sends: a whole number from 0, else null. */
function count(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** How many first looks at a download just started may say "not found" before it counts as gone. */
const JUST_STARTED_GRACE_LOOKS = 3;

async function waitReady(deps: Required<ApiDeps>, creds: ServiceMinderCredentials, id: string, deadline: number, graceLooks = 0): Promise<Waited> {
  for (let look = 0; ; look++) {
    const a = await post(deps, '/api/download/downloadstatus', { UserId: creds.userId, DownloadId: id }, creds, 'download');
    const gone = !a.ok && /not found|no such|unknown download|expired/i.test(a.error.message) && a.error.kind === 'refused';
    if (gone && look < graceLooks) {
      // Not known yet, so soon after it was started: wait as for a download not ready.
      const wait = Math.min(1000 * (look + 1), 5000);
      if (deps.now() + wait > deadline) return { ready: false, gone: true };
      await deps.sleep(wait);
      continue;
    }
    if (!a.ok) {
      if (gone) return { ready: false, gone: true };
      return { error: a.error };
    }
    const o = a.json && typeof a.json === 'object' && !Array.isArray(a.json) ? (a.json as Record<string, unknown>) : null;
    if (!o) return { error: notJson('download status', answerShape(a, creds)) };
    const ready = anyCase(o, 'Ready', 'IsReady');
    if (ready === true || ready === 'true' || ready === 1) return { ready: true, records: count(anyCase(o, 'Records', 'RecordCount')) };
    // A little longer each time: 1 s, 2 s, ... 5 s.
    const wait = Math.min(1000 * (look + 1), 5000);
    if (deps.now() + wait > deadline) return { ready: false, gone: false };
    await deps.sleep(wait);
    if (deps.now() > deadline) return { ready: false, gone: false };
  }
}

/** The appointments data speaks for, by ServiceMinder Id (both ends included; to null: no end). */
export interface IdRange {
  from: number;
  to: number | null;
}

type DownloadResult =
  | { ok: true; page: Page; pages: number; complete: boolean; incomplete: string | null; asOf: string; ids: IdRange | null; pending: PendingDownload | null }
  | { ok: false; error: ServiceMinderError; pending: PendingDownload | null };

/**
 * The download, page by page in Id order. A run starts where the last one stopped (the part
 * ServiceMinder was still preparing, kept while fresh), else at the start. Pages go in Id order, so
 * the pages read are complete for the Ids from where this run started up to the last one read: when
 * a later page is not ready (kept for the next run) or fails, what came is complete for those Ids
 * (ids), and the next run reads on from there. Read from the start to the last page, it covers every
 * appointment (ids null).
 */
async function download(deps: Required<ApiDeps>, creds: ServiceMinderCredentials, opts: FetchOptions): Promise<DownloadResult> {
  // Only the days asked for, with DOWNLOAD_SETTINGS, every page: the pages go in Id order within them.
  const scheduled = { ScheduledFrom: addDays(opts.days.from, -1), ScheduledThrough: addDays(opts.days.through, 1), ...DOWNLOAD_SETTINGS };
  const pages: Page[] = [];
  let pending = opts.pending && deps.now() - Date.parse(opts.pending.queuedAt) < PENDING_MAX_AGE_MS ? opts.pending : null;
  // Where this run starts: the kept part's first Id, else the start.
  const from = pending?.rowId ?? 0;
  const firstPage = pending?.page ?? 1;
  let rowId = from;
  // The data is as old as its first page: a kept download's is when its run started.
  let asOf = opts.asOf;
  // A page whose status did not say how many records it holds: nothing read is known to be complete.
  let uncounted = false;
  const NOT_COUNTED = `${SM} did not say how many appointments its download holds, so Koala cannot tell that none is missing.`;
  /** What came before page `n`, which could not be had: complete for its Ids, or not at all when they are not numbers. */
  const partial = (why: string, next: PendingDownload | null = null): DownloadResult =>
    pages.length === 0
      ? { ok: false, error: { kind: 'unavailable', message: why }, pending: null }
      : uncounted
        ? { ok: true, page: join(pages), pages: pages.length, complete: false, incomplete: `${why} ${NOT_COUNTED}`, asOf, ids: null, pending: next }
        : { ok: true, page: join(pages), pages: pages.length, complete: true, incomplete: why, asOf, ids: { from, to: rowId - 1 }, pending: next };

  for (let n = firstPage; ; n++) {
    let id: string;
    let queuedAt = new Date(deps.now()).toISOString();
    let askedAs = opts.asOf;
    // What the answer that started this run's download looked like (null: a kept download from before),
    // and whether its id came from a field named for it (sure) or was read from a looser shape.
    let startedShape: string | null = null;
    let startedSure = true;
    if (pages.length === 0 && pending) {
      id = pending.id;
      queuedAt = pending.queuedAt;
      askedAs = pending.asOf;
    } else {
      const started = await post(deps, '/api/download/startdownload', { UserId: creds.userId, Kind: 'appointments', ...(rowId > 0 ? { RowId: rowId } : {}), Appointments: scheduled }, creds, 'download');
      if (!started.ok) return pages.length ? partial(`${SM} refused page ${n} of the download: ${started.error.message}`) : { ok: false, error: started.error, pending: null };
      const read = readDownloadId(started);
      const raw = read?.id ?? null;
      if (raw === null || read === null) {
        // No id, but ServiceMinder's own words: it refused, and they say why (a user id it does not know).
        const refused = refusalIn(started, creds);
        if (refused) return pages.length ? partial(`${SM} refused page ${n} of the download: ${refused.message}`) : { ok: false, error: refused, pending: null };
        return pages.length ? partial(`${SM} gave no download for page ${n}.`) : { ok: false, error: notJson('download request', answerShape(started, creds)), pending: null };
      }
      id = raw;
      startedShape = answerShape(started, creds);
      startedSure = read.sure;
    }
    // A download just started may not be known to the status call at once: "not found" on the first
    // looks is waited out like "not ready" (JUST_STARTED_GRACE_LOOKS) before it counts as gone.
    const w = await waitReady(deps, creds, id, opts.deadline, startedShape !== null ? JUST_STARTED_GRACE_LOOKS : 0);
    if ('error' in w) return pages.length ? partial(`Page ${n} of the download failed: ${w.error.message}`) : { ok: false, error: w.error, pending: null };
    if (!w.ready) {
      if (w.gone && pages.length === 0 && pending) {
        // ServiceMinder no longer has the kept download: ask for the same part again.
        pending = null;
        n -= 1;
        continue;
      }
      if (w.gone && startedShape !== null && !startedSure) {
        // ServiceMinder still does not know the download it was just asked for, and its id was read
        // from a looser shape than a field named for it: it was not one. Never kept (it would be asked
        // for on every update); said, with the answer's shape. (An id from a DownloadId field is kept
        // as before: the next update asks for it again, and for a new one if it is gone.)
        const what = `${SM} did not know the download it had just started, so its answer to the download request was not read right (it sent ${startedShape}). Koala tries again later.`;
        return pages.length ? partial(what) : { ok: false, error: { kind: 'unavailable', message: what }, pending: null };
      }
      // Kept for the next run, which waits on it instead of asking for another.
      const next: PendingDownload = { id, rowId, page: n, queuedAt, asOf: askedAs };
      if (pages.length) return partial(`${SM} had not finished preparing page ${n} of the download (appointment ${rowId} on); the next update picks it up.`, next);
      return {
        ok: false,
        error: { kind: 'not_ready', message: `${SM} had not finished preparing the download. Koala picks it up on the next update.` },
        pending: next,
      };
    }
    const got = await post(deps, '/api/download/getdownload', { UserId: creds.userId, DownloadId: id }, creds, 'download');
    if (!got.ok) return pages.length ? partial(`Page ${n} of the download failed: ${got.error.message}`) : { ok: false, error: got.error, pending: null };
    const page = readFile(got);
    if ('kind' in page) return pages.length ? partial(page.message) : { ok: false, error: page, pending: null };
    if (pages.length && page.header.length && page.header.join('\u0000') !== pages[0]!.header.join('\u0000')) {
      return partial(`Page ${n} of the download had other columns than the page before.`);
    }
    // The file must hold the records its status counted: one cut short would mark the rest removed.
    const held = page.rows.filter((r) => r.some((f) => f.trim() !== '')).length;
    if (w.records !== null && held !== w.records) {
      const what = `${pages.length ? `Page ${n} of the download` : `${SM}'s download`} held ${held === 1 ? '1 appointment' : `${held} appointments`}, but ${SM} said ${w.records}`;
      return pages.length ? partial(`${what}, so that page was not used.`) : { ok: false, error: { kind: 'unavailable', message: `${what} (cut short), so it was not used.` }, pending: null };
    }
    if (w.records === null) uncounted = true;
    pages.push(page);
    if (pages.length === 1) asOf = askedAs;
    if (page.rows.length < deps.pageRecords) {
      // The last page. From the start: every appointment; from a kept part: the Ids from there on.
      const done = from > 0 ? `This update read the download from page ${firstPage} on (appointment ${from} on), which ${SM} had been preparing.` : null;
      if (uncounted) return { ok: true, page: join(pages), pages: pages.length, complete: false, incomplete: [done, NOT_COUNTED].filter(Boolean).join(' '), asOf, ids: null, pending: null };
      return { ok: true, page: join(pages), pages: pages.length, complete: true, incomplete: done, asOf, ids: from > 0 ? { from, to: null } : null, pending: null };
    }
    const max = maxId(page);
    if (max === null) {
      return { ok: true, page: join(pages), pages: pages.length, complete: false, incomplete: `Page ${n} of the download was full but its Ids are not numbers, so the next page cannot be asked for.`, asOf, ids: null, pending: null };
    }
    rowId = max + 1;
  }
}

function join(pages: readonly Page[]): Page {
  const header = pages.find((p) => p.header.length)?.header ?? [];
  return { header, rows: pages.flatMap((p) => p.rows) };
}

// ---------------------------------------------------------------------------------------------
// The appointment list
// ---------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** A field by any of its likely names, whatever their case; `has` when the slot names it at all. */
function field(o: Obj | null | undefined, names: readonly string[]): { has: boolean; value: unknown } {
  if (!o) return { has: false, value: undefined };
  const keys = Object.keys(o);
  for (const n of names) {
    const k = keys.find((x) => x.toLowerCase() === n.toLowerCase());
    if (k !== undefined) return { has: true, value: o[k] };
  }
  return { has: false, value: undefined };
}

const text = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => (isObj(x) ? text(field(x, ['Name', 'Title', 'Description']).value) : text(x))).filter(Boolean).join(', ');
  if (isObj(v)) return text(field(v, ['Name', 'FullName', 'DisplayName', 'Title']).value);
  return '';
};

/** A slot's start as the download writes it: business-local wall-clock time. */
function localStart(v: unknown, timeZone: string): string {
  const s = text(v).trim();
  const wall = (d: Date) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(d)
        .map((x) => [x.type, x.value]),
    );
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
  };
  const net = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(s);
  if (net) return wall(new Date(Number(net[1])));
  const iso = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (iso) {
    if (iso[3]) {
      const d = new Date(s);
      return Number.isFinite(d.getTime()) ? wall(d) : s;
    }
    return `${iso[1]} ${iso[2]!.length === 5 ? `${iso[2]}:00` : iso[2]}`;
  }
  return s;
}

/** A whole number as ServiceMinder sends one (a number, or digits), else null: minutes, a code, an id. */
const wholeNumber = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/**
 * One slot of the list as one row of the download, by the download's column names. Only fields the
 * slot names become columns (a missing field is a missing column, never an empty one). Read as
 * ServiceMinder documents its AppointmentSlot (AppointmentId; DateTime, the start org-local, and
 * DateTimeFormatted; Duration in minutes and DurationFormatted; ServiceName; ServiceAgentName;
 * AdditionalServiceAgents, each with its ServiceAgent; Contact; Status, a number; CancelReasonId),
 * and defensively by other likely names. Its Status codes are not documented, so a numeric Status is
 * not passed on (one in words, "Cancelled", is); a cancel reason marks the appointment cancelled, so
 * the reader leaves it out, as it does a cancelled field. AppointmentSlot has no Parts (its
 * AddOnParts carry no names), Timeframe, Notes, Constraints or FlashMessage: those columns are
 * missing, and an update keeps what each appointment has for them (plan.ts notCarried).
 */
export function slotToRecord(slot: Obj, timeZone: string): Record<string, string> {
  const out: Record<string, string> = {};
  const contact = field(slot, ['Contact', 'Customer', 'Client']).value;
  const c = isObj(contact) ? contact : null;
  const address = isObj(field(c, ['Address', 'PrimaryAddress', 'ServiceAddress']).value)
    ? (field(c, ['Address', 'PrimaryAddress', 'ServiceAddress']).value as Obj)
    : isObj(field(slot, ['Address', 'ServiceAddress']).value)
      ? (field(slot, ['Address', 'ServiceAddress']).value as Obj)
      : null;
  const put = (col: string, f: { has: boolean; value: unknown }, map: (v: unknown) => string = text) => {
    if (f.has) out[col] = map(f.value);
  };
  const first = (...fs: Array<{ has: boolean; value: unknown }>) => fs.find((f) => f.has) ?? { has: false, value: undefined };

  put('Id', field(slot, ['Id', 'AppointmentId', 'AppointmentSlotId', 'SlotId']));
  put('ContactId', first(field(slot, ['ContactId', 'CustomerId']), field(c, ['Id', 'ContactId'])));
  put('Service', field(slot, ['Service', 'ServiceName', 'ServiceType']));
  put('Parts', field(slot, ['Parts', 'PartNames', 'Items']));
  put('ScheduledStart', field(slot, ['ScheduledStart', 'ScheduledStartTime', 'StartTime', 'Start', 'DateTime', 'StartDate', 'ScheduledDate', 'DateTimeFormatted']), (v) => localStart(v, timeZone));
  // The length: minutes (ServiceMinder's Duration), written as its friendly words when they say the
  // same (DurationFormatted, as the office's file writes it), else as minutes; or words alone.
  const length = field(slot, ['Duration', 'Length']);
  const minutes = first(field(slot, ['DurationMinutes', 'DurationInMinutes']), wholeNumber(length.value) !== null ? length : { has: false, value: undefined });
  const words = first(field(slot, ['DurationFormatted', 'DurationText']), wholeNumber(length.value) === null ? length : { has: false, value: undefined });
  const n = minutes.has ? wholeNumber(minutes.value) : null;
  if (n !== null) {
    const w = words.has ? text(words.value).trim() : '';
    out.Duration = w && parseDuration(w) === n ? w : `${n} mins`;
  } else put('Duration', words);
  put('Timeframe', field(slot, ['Timeframe', 'TimeFrame', 'ArrivalWindow']));
  const name = first(field(c, ['Name', 'FullName', 'DisplayName']), field(slot, ['Name', 'ContactName', 'CustomerName']));
  if (name.has) put('Name', name);
  else if (c && (field(c, ['FirstName']).has || field(c, ['LastName']).has)) {
    out.Name = [text(field(c, ['FirstName']).value), text(field(c, ['LastName']).value)].filter(Boolean).join(' ');
  }
  put('Email', first(field(c, ['Email', 'EmailAddress', 'PrimaryEmail']), field(slot, ['Email'])));
  put('Phone', first(field(c, ['Phone', 'PhoneNumber', 'PrimaryPhone', 'MobilePhone', 'CellPhone']), field(slot, ['Phone'])));
  const addr = (names: string[]) => first(field(address, names), field(c, names), field(slot, names));
  put('Address1', addr(['Address1', 'Street1', 'Street', 'AddressLine1', 'Line1']));
  put('Address2', addr(['Address2', 'Street2', 'AddressLine2', 'Line2']));
  put('City', addr(['City']));
  put('State', addr(['State', 'StateCode', 'Region']));
  put('Zip', addr(['Zip', 'ZipCode', 'PostalCode']));
  put('ServiceAgentName', first(field(slot, ['ServiceAgentName', 'AgentName', 'ServiceAgent', 'Agent', 'AssignedTo'])));
  // Each helper by name: ServiceMinder's AdditionalServiceAgents hold each one's ServiceAgent.
  put('AdditionalAgents', field(slot, ['AdditionalAgents', 'AdditionalAgentNames', 'OtherAgents', 'AdditionalServiceAgents']), (v) =>
    Array.isArray(v) ? v.map((h) => (isObj(h) && isObj(field(h, ['ServiceAgent', 'Agent']).value) ? text(field(h, ['ServiceAgent', 'Agent']).value) : text(h))).filter(Boolean).join(', ') : text(v),
  );
  put('Notes', field(slot, ['Notes', 'Note', 'Comments']));
  put('Constraints', field(slot, ['Constraints']));
  put('FlashMessage', field(slot, ['FlashMessage']));
  const status = field(slot, ['Status', 'AppointmentStatus']);
  if (status.has && wholeNumber(status.value) === null) put('Status', status);
  const reason = field(slot, ['CancelReasonId']);
  if ((wholeNumber(reason.value) ?? 0) > 0) out.Cancelled = 'true';
  else put('Cancelled', field(slot, ['Cancelled', 'Canceled', 'IsCancelled', 'IsCanceled', 'Deleted', 'IsDeleted']));
  return out;
}

const COLUMN_ORDER = [
  'Id', 'ContactId', 'Service', 'Parts', 'ScheduledStart', 'Duration', 'Timeframe', 'Name', 'Email', 'Phone', 'Address1', 'Address2',
  'City', 'State', 'Zip', 'ServiceAgentName', 'AdditionalAgents', 'Notes', 'Constraints', 'FlashMessage', 'Status', 'Cancelled',
];

type QueryResult = { ok: true; page: Page; complete: boolean; incomplete: string | null; pages: number } | { ok: false; error: ServiceMinderError };

async function query(deps: Required<ApiDeps>, creds: ServiceMinderCredentials, opts: Pick<FetchOptions, 'window' | 'deadline'>, timeZone: string): Promise<QueryResult> {
  const slots: Obj[] = [];
  let count: number | null = null;
  let answers = 0;
  const through = addDays(opts.window.end, 1);
  for (;;) {
    const a = await post(deps, '/api/appointments/query', { FromDate: opts.window.start, ThroughDate: through, Skip: slots.length, Take: QUERY_TAKE, IncludeContact: true }, creds, 'query');
    if (!a.ok) return answers ? done(`${SM}'s appointment list failed part way: ${a.error.message}`) : { ok: false, error: a.error };
    answers += 1;
    const o = isObj(a.json) ? a.json : null;
    const list = o ? field(o, ['Appointments', 'AppointmentSlots', 'Slots', 'Items']).value : null;
    if (!o || !Array.isArray(list)) return answers > 1 ? done(`${SM}'s appointment list could not be read part way.`) : { ok: false, error: notJson('appointment list') };
    const c = Number(field(o, ['Count', 'TotalCount', 'Total']).value);
    if (count === null && Number.isFinite(c)) count = c;
    slots.push(...list.filter(isObj));
    if (list.length === 0 || (count !== null && slots.length >= count) || (count === null && list.length < QUERY_TAKE)) break;
    if (deps.now() > opts.deadline + 15_000) return done(`${SM}'s appointment list took too long; the rest comes next time.`);
  }
  // Complete only when one answer held it all: pages of a list that changes in between can skip one.
  const one = answers === 1 && count !== null && slots.length === count;
  return done(one ? null : count === null ? `${SM}'s appointment list did not say how many there are.` : `${SM}'s appointment list came in more than one part, so an appointment could have been skipped.`);

  function done(why: string | null): QueryResult {
    const records = slots.map((s) => slotToRecord(s, timeZone));
    const present = new Set(records.flatMap((r) => Object.keys(r)));
    const header = COLUMN_ORDER.filter((col) => present.has(col));
    return { ok: true, page: { header, rows: records.map((r) => header.map((h) => r[h] ?? '')) }, complete: why === null, incomplete: why, pages: answers };
  }
}

export type ListOutcome = { ok: true; csv: string; complete: boolean; incomplete: string | null } | { ok: false; error: ServiceMinderError };

/**
 * The appointment list for some days on its own: an update that read the list for its days asks it
 * for the days after them too, for a booking the list no longer has on its days (moved, not gone).
 * Complete only when one answer held it all, as for the update's days. Never throws.
 */
export async function fetchServiceMinderList(
  creds: ServiceMinderCredentials,
  opts: Pick<FetchOptions, 'window' | 'deadline'>,
  deps: ApiDeps,
  timeZone = BUSINESS_TIME_ZONE,
): Promise<ListOutcome> {
  const q = await query(withDefaults(deps), creds, opts, timeZone);
  return q.ok ? { ok: true, csv: toCsv(q.page.header, q.page.rows), complete: q.complete, incomplete: q.incomplete } : q;
}

/**
 * `csv` with the records of `more` (a file with an Id column) whose Id `take` keeps added at its
 * end, in `csv`'s columns: a column only `more` has is left out, one only `csv` has is empty.
 */
export function addRecords(csv: string, more: string, take: (externalId: string) => boolean): string {
  const [head] = parseCsvRecords(csv);
  const [theirs, ...records] = parseCsvRecords(more);
  const idAt = theirs?.fields.findIndex((h) => /^\s*id\s*$/i.test(h)) ?? -1;
  if (!head || !theirs || idAt < 0) return csv;
  const at = new Map(theirs.fields.map((h, i) => [h.trim().toLowerCase(), i]));
  const added = records
    .filter((r) => take((r.fields[idAt] ?? '').trim()))
    .map((r) => head.fields.map((h) => r.fields[at.get(h.trim().toLowerCase()) ?? -1] ?? ''));
  if (added.length === 0) return csv;
  return `${csv.replace(/[\r\n]+$/, '')}\r\n${added.map((r) => r.map(quote).join(',')).join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------------------------
// Both
// ---------------------------------------------------------------------------------------------

/**
 * The appointments for the window: the download if it can be had (those scheduled on `days`, which
 * the caller keeps to the window), else the appointment list for the window. Never throws.
 */
export async function fetchServiceMinderAppointments(
  creds: ServiceMinderCredentials,
  opts: FetchOptions,
  deps: ApiDeps,
  timeZone = BUSINESS_TIME_ZONE,
): Promise<FetchOutcome> {
  const d = withDefaults(deps);
  const dl = await download(d, creds, opts);
  if (dl.ok) {
    return { ok: true, via: 'download', csv: toCsv(dl.page.header, dl.page.rows), complete: dl.complete, ids: dl.ids, incomplete: dl.incomplete, downloadProblem: null, pending: dl.pending, pages: dl.pages, asOf: dl.asOf };
  }
  // A key ServiceMinder does not accept would not work for the list either.
  if (dl.error.kind === 'bad_key') return { ok: false, error: dl.error, pending: null };
  const q = await query(d, creds, opts, timeZone);
  if (!q.ok) {
    const error = q.error.kind === 'bad_key' ? q.error : dl.error.kind === 'unavailable' || dl.error.kind === 'not_ready' ? q.error : dl.error;
    return { ok: false, error, pending: dl.pending };
  }
  return { ok: true, via: 'query', csv: toCsv(q.page.header, q.page.rows), complete: q.complete, ids: null, incomplete: q.incomplete, downloadProblem: dl.error, pending: dl.pending, pages: q.pages, asOf: opts.asOf };
}

// ---------------------------------------------------------------------------------------------
// The users
// ---------------------------------------------------------------------------------------------

/** A ServiceMinder staff user as Koala reads one: never a name. */
export interface ServiceMinderUser {
  id: number;
  email: string | null;
  /** False only when ServiceMinder says so (Active false): a user it sends without Active is not taken for inactive. */
  active: boolean;
}

export type UsersOutcome = { ok: true; users: ServiceMinderUser[] } | { ok: false; error: ServiceMinderError };

/** An Id as ServiceMinder sends one (int32): a whole number from 1, or its digits; else null. */
function userId(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d{1,10}\s*$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/**
 * The account's staff users, active and not (POST /api/user/all: Matches, documented as "All staff
 * users in the API key's organization"; read as Users or Items too, every field in any letter case):
 * each one's Id, Email and Active only, never a name. For saving the connection (an email typed for
 * the user id is looked up here, with the key being saved). Through the same post() as every call (its
 * timeout, its errors, the key only in the body, never in a message); asked only when the owner saves,
 * never again on its own, so no message says Koala tries again. A list with no user in it (every
 * account has its owner) is not taken for the account's users. Never throws.
 */
export async function fetchServiceMinderUsers(apiKey: string, deps: ApiDeps): Promise<UsersOutcome> {
  const creds: ServiceMinderCredentials = { apiKey, userId: '' };
  const once = (e: ServiceMinderError): UsersOutcome => ({ ok: false, error: { kind: e.kind, message: e.message.replace(/\s*Koala tries again later\.$/, '') } });
  const a = await post(withDefaults(deps), '/api/user/all', {}, creds, 'users');
  if (!a.ok) return once(a.error);
  const o = isObj(a.json) ? a.json : null;
  const list = o ? anyCase(o, 'Matches', 'Users', 'Items') : Array.isArray(a.json) ? a.json : undefined;
  if (!Array.isArray(list)) return once(notJson('list of users', answerShape(a, creds)));
  const users: ServiceMinderUser[] = [];
  for (const u of list) {
    if (!isObj(u)) continue;
    const id = userId(anyCase(u, 'Id'));
    if (id === null) continue;
    const email = anyCase(u, 'Email');
    const active = anyCase(u, 'Active');
    users.push({
      id,
      email: typeof email === 'string' && email.trim() !== '' ? email.trim() : null,
      active: !(active === false || active === 0 || (typeof active === 'string' && /^\s*(false|0|no)\s*$/i.test(active))),
    });
  }
  if (users.length === 0) return { ok: false, error: { kind: 'refused', message: `${SM} sent no users for this key.` } };
  return { ok: true, users };
}

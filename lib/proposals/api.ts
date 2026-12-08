// ServiceMinder's proposals API, as its public documentation describes it, read defensively, with
// the same org API key as the automatic appointment updates (no ServiceMinder user needed):
//   POST /api/proposal/query   {ApiKey, Scope: all|open|accepted|won|unscheduled|projects, FromDate,
//                               ThroughDate, FromAccepted, ThroughAccepted, UpdatedFrom, UpdatedThrough,
//                               OwnerUserId, ContactId, Skip, Take (default and max 500), IncludeContact}
//                              -> {Count, Proposals: [...] ordered by Id, ResultCode, Message}
//   POST /api/proposal/details {ApiKey, Id} -> the proposal with its ProposalLines, ChangeOrders, ...
// Errors come back as HTTP 200 with ResultCode 1 and a Message. ServiceMinder's API guidelines: page
// one after another (never in parallel), Take at most 500, back off on errors, never fetch the same
// record again and again. Nothing here writes anything, and nothing throws: every failure is an
// answer, and a proposal's details say whether the failure is that proposal's own (its answer was an
// error, unreadable, or too slow) or ServiceMinder's as a whole (busy, unreachable, the key refused,
// out of time): the one is set aside, the other stops the asking. The key is sent only in request bodies and never put in a message. With a deadline (the
// proposals' share of an update), no request starts after it and none may run past it.
import { cleanMessage, type ServiceMinderError, type ServiceMinderErrorKind } from '@/lib/appointments/sync/api';

export const PROPOSAL_TAKE = 500;
/** A request that takes longer than this has failed. */
const REQUEST_TIMEOUT_MS = 30_000;
const SM = 'ServiceMinder';

export type ProposalScope = 'all' | 'open' | 'accepted' | 'won' | 'unscheduled' | 'projects';

export interface ProposalQuery {
  Scope: ProposalScope;
  FromDate?: string;
  ThroughDate?: string;
  FromAccepted?: string;
  ThroughAccepted?: string;
  UpdatedFrom?: string;
  UpdatedThrough?: string;
  ContactId?: number | string;
  IncludeContact?: boolean;
}

export interface ProposalApiDeps {
  baseUrl: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** No request starts after this time (ms since 1970), and none may run past it. */
  deadline?: number;
}

/** How long the next request may take (null: the deadline has passed, ask nothing more). */
function timeLeft(deps: ProposalApiDeps): number | null {
  if (deps.deadline === undefined) return REQUEST_TIMEOUT_MS;
  const left = deps.deadline - (deps.now ?? Date.now)();
  return left > 0 ? Math.min(REQUEST_TIMEOUT_MS, left) : null;
}

const tooLong = (what: string) => `${SM}'s ${what} took too long; the rest comes with the next update.`;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** A field by any of its names, whatever their case. */
export function pick(o: Obj | null | undefined, ...names: string[]): unknown {
  if (!o) return undefined;
  const keys = Object.keys(o);
  for (const n of names) {
    const k = keys.find((x) => x.toLowerCase() === n.toLowerCase());
    if (k !== undefined) return o[k];
  }
  return undefined;
}

const said = (m: string | null) => (m ? ` ${SM} said: "${m}"` : '');

function failedCode(code: unknown): boolean {
  if (code === undefined || code === null || code === '') return false;
  if (typeof code === 'number') return code !== 0;
  if (typeof code === 'string') return !/^(0|success|ok|succeeded)$/i.test(code.trim());
  return true;
}

/**
 * What a ResultCode 1 message means. Busy only for whole words that ask to slow down ("Too many
 * requests", "Rate limit exceeded", "throttled"): "generate", "separate" or "unlimited" is no such
 * request, and reading one as busy would stop every update at that one proposal.
 */
export function classify(message: string | null): ServiceMinderErrorKind {
  const m = message ?? '';
  if (/api ?key|apikey|unauthori[sz]ed|authenticat|invalid key|key (is )?(invalid|expired|revoked|disabled)/i.test(m)) return 'bad_key';
  if (/\btoo many\b|\brate[ -]?limit|\b(request|call|usage|api) limit\b|\blimit (was |has been )?(exceeded|reached)\b|\bthrottl|\bslow down\b/i.test(m)) return 'busy';
  return 'refused';
}

function words(kind: ServiceMinderErrorKind, message: string | null, what: string): string {
  switch (kind) {
    case 'bad_key':
      return `${SM} did not accept the API key for its ${what}.${said(message)}`;
    case 'busy':
      return `${SM} asked Koala to slow down (its ${what}). Koala tries again later.${said(message)}`;
    default:
      return `${SM} refused its ${what}.${said(message)}`;
  }
}

/**
 * A failed answer: record says it is this request's own (its answer was an error, unreadable, cut off
 * or too slow), not ServiceMinder's as a whole (busy, unreachable, the key refused, out of time).
 */
type Failed = { ok: false; error: ServiceMinderError; record: boolean };
type Answer = { ok: true; json: unknown } | Failed;

/**
 * One POST, its JSON answer, or an error in plain words. Never throws. one: the request is about one
 * record (a proposal's details): a failure of its own answer is said as that record's, without
 * "Koala tries again later" (the caller says when).
 */
async function post(deps: ProposalApiDeps, path: string, body: Obj, apiKey: string, what: string, one = false): Promise<Answer> {
  const doFetch = deps.fetch ?? fetch;
  const left = timeLeft(deps);
  const later = one ? '' : ' Koala tries again later.';
  const fail = (kind: ServiceMinderErrorKind, message: string, record: boolean): Failed => ({ ok: false, error: { kind, message }, record });
  if (left === null) return fail('unavailable', tooLong(what), false);
  let res: Response;
  try {
    res = await doFetch(`${deps.baseUrl.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ApiKey: apiKey, ...body }),
      signal: AbortSignal.timeout(left),
      cache: 'no-store',
    });
  } catch (e) {
    // Too slow: this answer's (a proposal too big to send in time is set aside, not asked for first
    // at every update). Not reached at all: ServiceMinder's.
    if (e instanceof Error && e.name === 'TimeoutError') return fail('unavailable', `${SM} took too long to answer (its ${what}).${later}`, true);
    return fail('unavailable', `${SM} could not be reached for its ${what}. Koala tries again later.`, false);
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    return fail('unavailable', `${SM}'s answer (its ${what}) was cut off.${later}`, true);
  }
  const creds = { apiKey, userId: '' };
  if (res.status === 401 || res.status === 403) return fail('bad_key', words('bad_key', null, what), false);
  if (res.status === 429) return fail('busy', words('busy', null, what), false);
  if (res.status === 404 || res.status === 405 || res.status === 501) return fail('refused', `${SM} does not offer its ${what} here (HTTP ${res.status}).`, true);
  if (res.status >= 500) {
    return one
      ? fail('unavailable', `${SM} had trouble sending its ${what} (HTTP ${res.status}).`, true)
      : fail('unavailable', `${SM} is having trouble right now (HTTP ${res.status}). Koala tries again later.`, true);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fail('unavailable', `${SM}'s answer (its ${what}) could not be read (not what its API sends).${later}`, true);
  }
  if (isObj(json) && (res.status >= 400 || failedCode(pick(json, 'ResultCode')))) {
    const m = cleanMessage(pick(json, 'Message'), creds);
    const kind = classify(m);
    return fail(kind, words(kind, m, what), kind === 'refused');
  }
  if (res.status >= 400) return fail('refused', words('refused', null, what), true);
  return { ok: true, json };
}

export type QueryOutcome =
  | {
      ok: true;
      /** Every proposal that came, once each (by Id), in the order they came. */
      proposals: Obj[];
      /** ServiceMinder's Count (every match before paging), or null when it did not say. */
      count: number | null;
      /** Every page came and held as many as Count said: none was missed. */
      complete: boolean;
      /** Why not complete, in plain words. */
      incomplete: string | null;
      pages: number;
    }
  | { ok: false; error: ServiceMinderError };

const idOf = (p: Obj): string | null => {
  const v = pick(p, 'Id', 'ProposalId');
  return typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? String(v).trim() : null;
};

/**
 * Every proposal the query matches, page after page (Skip and Take 500, one at a time). Complete
 * when the pages held all of Count; a page that fails after the first gives what came, not complete.
 * Past the deadline no page is asked for (not even the first): what came, not complete.
 */
export async function queryProposals(apiKey: string, q: ProposalQuery, deps: ProposalApiDeps): Promise<QueryOutcome> {
  const seen = new Map<string, Obj>();
  let received = 0;
  let count: number | null = null;
  let pages = 0;
  const what = 'proposal list';
  const partly = (why: string): QueryOutcome => ({ ok: true, proposals: [...seen.values()], count, complete: false, incomplete: why, pages });
  for (;;) {
    if (timeLeft(deps) === null) return partly(tooLong(what));
    const a = await post(deps, '/api/proposal/query', { ...q, Skip: received, Take: PROPOSAL_TAKE }, apiKey, what);
    if (!a.ok) return pages === 0 || a.error.kind === 'bad_key' ? { ok: false, error: a.error } : partly(`${SM}'s ${what} failed part way: ${a.error.message}`);
    pages += 1;
    const o = isObj(a.json) ? a.json : null;
    const list = o ? pick(o, 'Proposals', 'Items') : undefined;
    if (!o || !Array.isArray(list)) {
      const error: ServiceMinderError = { kind: 'unavailable', message: `${SM}'s ${what} could not be read (not what its API sends). Koala tries again later.` };
      return pages === 1 ? { ok: false, error } : partly(error.message);
    }
    const c = Number(pick(o, 'Count', 'TotalCount', 'Total'));
    if (count === null && Number.isSafeInteger(c) && c >= 0) count = c;
    received += list.length;
    for (const p of list) {
      if (!isObj(p)) continue;
      const id = idOf(p);
      if (id && !seen.has(id)) seen.set(id, p);
    }
    if (list.length === 0 || (count !== null && received >= count) || (count === null && list.length < PROPOSAL_TAKE)) break;
  }
  if (count === null) return partly(`${SM}'s ${what} did not say how many there are.`);
  if (received < count) return partly(`${SM}'s ${what} held ${received} of the ${count} it counted.`);
  return { ok: true, proposals: [...seen.values()], count, complete: true, incomplete: null, pages };
}

/**
 * A proposal with its lines, or why not: record says the failure is that proposal's own (its answer
 * was refused, an error, unreadable or too slow: set it aside and ask for the next one), not
 * ServiceMinder's as a whole (busy, unreachable, the key refused, out of time: ask for no more now).
 */
export type DetailsOutcome = { ok: true; proposal: Obj } | { ok: false; error: ServiceMinderError; record: boolean };

/** One proposal with its lines. */
export async function proposalDetails(apiKey: string, id: number, deps: ProposalApiDeps): Promise<DetailsOutcome> {
  const a = await post(deps, '/api/proposal/details', { Id: id }, apiKey, `proposal ${id}`, true);
  if (!a.ok) return a;
  const o = isObj(a.json) ? a.json : null;
  // The answer is the proposal itself (documented), or the proposal inside it.
  const inner = o ? pick(o, 'Proposal') : undefined;
  const p = isObj(inner) ? inner : o;
  if (!p || idOf(p) === null) {
    return { ok: false, record: true, error: { kind: 'unavailable', message: `${SM}'s answer for proposal ${id} could not be read (not what its API sends).` } };
  }
  return { ok: true, proposal: p };
}

// ---------------------------------------------------------------------------------------------
// Where each booking came from: ServiceMinder's appointment list names, for each appointment, the
// customer proposal it was booked from (AppointmentSlot.RootProposalId: "Customer proposal the
// appointment came from"). The same documented call the automatic update's list path makes:
//   POST /api/appointments/query {ApiKey, FromDate, ThroughDate (exclusive), Skip, Take <= 500}
//        -> {Count, Appointments: AppointmentSlot[] ordered by Id, ResultCode, Message}
// ---------------------------------------------------------------------------------------------

export type RootsOutcome =
  | {
      ok: true;
      /** Each appointment the list sent, by its ServiceMinder Id: the proposal it names, or null (0, null or missing: none named). */
      roots: Map<string, number | null>;
      /** Every page came (the list's Count): none was missed. */
      complete: boolean;
      incomplete: string | null;
      pages: number;
    }
  | { ok: false; error: ServiceMinderError };

/** A RootProposalId as ServiceMinder sends one: a positive whole number names a proposal; 0, null, missing or anything else names none. */
export function rootOf(slot: Obj): number | null {
  const v = pick(slot, 'RootProposalId');
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d{1,15}\s*$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * The root proposal of every appointment on the days from..through (both included), page after page
 * (Skip and Take 500, one at a time, while a page is full or ServiceMinder's Count says more are
 * left). Past the deadline no page is asked for:
 * what came, not complete. A page that fails after the first gives what came. Never throws.
 */
export async function queryAppointmentRoots(apiKey: string, days: { from: string; through: string }, deps: ProposalApiDeps): Promise<RootsOutcome> {
  const roots = new Map<string, number | null>();
  let received = 0;
  let count: number | null = null;
  let pages = 0;
  const what = 'appointment list (where each booking came from)';
  const partly = (why: string): RootsOutcome => ({ ok: true, roots, complete: false, incomplete: why, pages });
  // ThroughDate is exclusive (as the appointment update asks it): the day after the last one.
  const through = new Date(`${days.through}T00:00:00Z`);
  through.setUTCDate(through.getUTCDate() + 1);
  const throughDate = through.toISOString().slice(0, 10);
  for (;;) {
    if (timeLeft(deps) === null) return pages === 0 ? { ok: false, error: { kind: 'unavailable', message: tooLong(what) } } : partly(tooLong(what));
    const a = await post(deps, '/api/appointments/query', { FromDate: days.from, ThroughDate: throughDate, Skip: received, Take: PROPOSAL_TAKE }, apiKey, what);
    if (!a.ok) return pages === 0 || a.error.kind === 'bad_key' || a.error.kind === 'busy' ? { ok: false, error: a.error } : partly(`${SM}'s ${what} failed part way: ${a.error.message}`);
    pages += 1;
    const o = isObj(a.json) ? a.json : null;
    const list = o ? pick(o, 'Appointments', 'AppointmentSlots', 'Slots', 'Items') : undefined;
    if (!o || !Array.isArray(list)) {
      const error: ServiceMinderError = { kind: 'unavailable', message: `${SM}'s ${what} could not be read (not what its API sends).` };
      return pages === 1 ? { ok: false, error } : partly(error.message);
    }
    const c = Number(pick(o, 'Count', 'TotalCount', 'Total'));
    if (count === null && Number.isSafeInteger(c) && c >= 0) count = c;
    received += list.length;
    for (const s of list) {
      if (!isObj(s)) continue;
      const idV = pick(s, 'AppointmentId', 'Id', 'AppointmentSlotId');
      const id = typeof idV === 'number' || (typeof idV === 'string' && idV.trim() !== '') ? String(idV).trim() : null;
      if (id) roots.set(id, rootOf(s));
    }
    // On while a page is full (or ServiceMinder counted more than came).
    if (list.length === 0 || (count !== null && received >= count) || (count === null && list.length < PROPOSAL_TAKE)) break;
  }
  if (count !== null && received < count) return partly(`${SM}'s ${what} held ${received} of the ${count} it counted.`);
  return { ok: true, roots, complete: true, incomplete: null, pages };
}

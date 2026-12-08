// A ServiceMinder proposal (its proposal/query or proposal/details answer) as Koala keeps it
// (serviceminder_proposals_apply's p_proposals): the customer, the dates, the status as ServiceMinder
// writes it, the service line, each line in ServiceMinder's order with its raw copy minus any cost,
// and the total: the service line, the lines in it and the tax (rebates are negative lines; an
// option the customer did not choose is not in it). Money is added up in whole cents, so the
// owner's sample comes to exactly 4,510.00. Defensive: a field ServiceMinder leaves out, or writes
// another way (a number as text, a .NET date), is read as well as it can be; what cannot be read is
// null, never a guess. head_hash covers what ServiceMinder sent but the lines: when it changes, the
// lines are read again. Never throws.
import { createHash } from 'node:crypto';
import { BUSINESS_TIME_ZONE, businessDate } from '@/lib/format';
import { isObj, pick, type Obj } from './api';

export interface ProposalLine {
  line_no: number;
  line_id: number | null;
  part_name: string | null;
  description: string | null;
  notes: string | null;
  quantity: number | null;
  unit_price: number | null;
  discount: number | null;
  line_total: number | null;
  line_tax: number | null;
  taxable: boolean | null;
  internal: boolean;
  option_id: number | null;
  option_name: string | null;
  option_selected: boolean | null;
  /** In the total: false for an option the customer did not choose. */
  counted: boolean;
  /** The line as ServiceMinder sent it, every key that names a cost taken out. */
  raw: Obj;
}

export interface NormalizedProposal {
  id: number;
  contact_id: string | null;
  customer_name: string | null;
  street: string | null;
  street2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  proposal_date: string | null;
  status: string | null;
  accepted_on: string | null;
  is_open: boolean;
  title: string | null;
  service_name: string | null;
  description: string | null;
  service_price: number | null;
  tax: number | null;
  /** Null while the lines are not known (or a line in the total has no amount). */
  total: number | null;
  change_order_for: number | null;
  bundle_with: number | null;
  client_url: string | null;
  head_hash: string;
  /** Null: not read this time (the stored ones are kept). */
  lines: ProposalLine[] | null;
  /** The lines may have changed but were not read: read them next time. */
  lines_stale?: boolean;
}

/** A status that says the proposal is no longer open (ServiceMinder's values are not documented). */
const CLOSED = /declin|reject|lost|cancel|void|expir|clos|archiv|delet/i;

/** Text, trimmed, at most `max` characters; null when empty. */
function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).replace(/\r\n?/g, '\n').trim();
  return s ? s.slice(0, max) : null;
}

/** One line of text (names, streets): every run of space one space. */
const line = (v: unknown, max: number) => {
  const s = text(v, 10_000);
  return s ? s.replace(/\s+/g, ' ').slice(0, max) : null;
};

/** A number as ServiceMinder sends one (a number, or digits with commas and a $), else null. */
function number(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[$,\s]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Whole cents, or null (out of the database's range too). */
function cents(v: unknown): number | null {
  const n = number(v);
  if (n === null || Math.abs(n) >= 1e10) return null;
  return Math.round(n * 100);
}
const dollars = (c: number | null) => (c === null ? null : c / 100);

/** A positive whole Id (0 or none: null). */
function id(v: unknown): number | null {
  const n = number(v);
  return n !== null && Number.isSafeInteger(n) && n > 0 ? n : null;
}

const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : v === 'true' || v === 1 ? true : v === 'false' || v === 0 ? false : null);

/** A day as YYYY-MM-DD: "2026-11-10", "2026-11-10T00:00:00", "11/10/2026", "/Date(…)/" or an instant (its business day). */
export function dayOf(v: unknown, timeZone: string = BUSINESS_TIME_ZONE): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  const net = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(s);
  if (net) return businessDate(new Date(Number(net[1])), timeZone);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(s);
  if (iso) {
    if (iso[6]) return businessDate(s, timeZone);
    return validDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/.exec(s);
  if (us) return validDay(Number(us[3]), Number(us[1]), Number(us[2]));
  return null;
}

function validDay(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d || y < 1900 || y > 2200) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The JSON with every key that names a cost (UnitCost, Cost, …) taken out, at any depth. */
export function withoutCost(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutCost);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).filter(([k]) => !/cost/i.test(k)).map(([k, x]) => [k, withoutCost(x)]));
  return v;
}

/** The proposal's lines as ServiceMinder sends them, when it sent them at all (null: not sent). */
export function linesOf(p: Obj): unknown[] | null {
  const l = pick(p, 'ProposalLines', 'Lines');
  return Array.isArray(l) ? l : null;
}

/** A line's total: ServiceMinder's ExtendedTotal, else quantity times unit price less the discount; in cents. */
function lineCents(l: Obj): number | null {
  const ext = cents(pick(l, 'ExtendedTotal', 'Extended', 'Total', 'LineTotal'));
  if (ext !== null) return ext;
  const q = number(pick(l, 'Quantity'));
  const u = number(pick(l, 'UnitPrice'));
  if (q === null || u === null) return null;
  return cents(q * u - (number(pick(l, 'Discount')) ?? 0));
}

function toLine(l: Obj, no: number): ProposalLine {
  const part = pick(l, 'Part');
  const option = pick(l, 'ProposalOption', 'Option');
  const opt = isObj(option) ? option : null;
  const selected = opt ? bool(pick(opt, 'Selected')) : null;
  const optionName = opt ? line(pick(opt, 'Name'), 200) : line(pick(l, 'OptionName'), 200);
  return {
    line_no: no,
    line_id: id(pick(l, 'Id')),
    part_name: line(isObj(part) ? pick(part, 'Name') : (part ?? pick(l, 'PartName')), 300),
    description: text(pick(l, 'LineDescription', 'Description'), 4000),
    notes: text(pick(l, 'Notes'), 4000),
    quantity: (() => {
      const q = number(pick(l, 'Quantity'));
      return q !== null && Math.abs(q) < 1e10 ? Math.round(q * 10_000) / 10_000 : null;
    })(),
    unit_price: dollars(cents(pick(l, 'UnitPrice'))),
    discount: dollars(cents(pick(l, 'Discount'))),
    line_total: dollars(lineCents(l)),
    line_tax: dollars(cents(pick(l, 'LineTax', 'Tax'))),
    taxable: bool(pick(l, 'Taxable')),
    internal: bool(pick(l, 'IsInternal', 'Internal')) === true,
    option_id: opt ? id(pick(opt, 'Id')) : id(pick(l, 'ProposalOptionId')),
    option_name: optionName,
    option_selected: selected,
    counted: selected !== false,
    raw: withoutCost(l) as Obj,
  };
}

/** The lines in ServiceMinder's order (SortIndex, then as sent), numbered from 0; at most 1,000. */
export function normalizeLines(lines: readonly unknown[]): ProposalLine[] {
  const objs = lines.map((l, i) => ({ l, i })).filter((x): x is { l: Obj; i: number } => isObj(x.l));
  const order = (x: { l: Obj; i: number }) => number(pick(x.l, 'SortIndex', 'SortOrder')) ?? Number.MAX_SAFE_INTEGER;
  return objs
    .sort((a, b) => order(a) - order(b) || a.i - b.i)
    .slice(0, 1000)
    .map((x, no) => toLine(x.l, no));
}

/**
 * The service line's price: its base price plus its unit price times its quantity (1 when it has
 * none). ServiceMinder does not document it; in the owner's sample it is 0.00. Null when neither
 * price is sent.
 */
export function serviceCents(p: Obj): number | null {
  const base = cents(pick(p, 'BasePrice'));
  const unit = number(pick(p, 'UnitPrice'));
  if (base === null && unit === null) return null;
  const q = number(pick(p, 'Quantity')) ?? 1;
  return (base ?? 0) + (unit === null ? 0 : (cents(unit * q) ?? 0));
}

/** The total in cents: the service line, every line in it and the tax; null when a line in it has no amount. */
export function totalCents(service: number | null, tax: number | null, lines: readonly ProposalLine[]): number | null {
  let sum = (service ?? 0) + (tax ?? 0);
  for (const l of lines) {
    if (!l.counted) continue;
    if (l.line_total === null) return null;
    sum += Math.round(l.line_total * 100);
  }
  return sum;
}

const md5 = (s: string) => createHash('md5').update(s).digest('hex');

/**
 * A proposal Koala has (its head as stored: the customer, the dates, the service line, the tax and
 * the head_hash) with the lines ServiceMinder just sent for it, and their total. For a proposal whose
 * lines are read when no list carried it this time (its details: they carry no Contact).
 */
export function withLines(head: NormalizedProposal, sent: readonly unknown[]): NormalizedProposal {
  const lines = normalizeLines(sent);
  const c = (v: number | null) => (v === null ? null : Math.round(v * 100));
  return { ...head, lines, total: dollars(totalCents(c(head.service_price), c(head.tax), lines)), lines_stale: undefined };
}

export interface NormalizeOptions {
  /**
   * What ServiceMinder's list of open proposals says: true (listed), false (a complete list did not
   * list it), undefined (not asked this time: open unless accepted or closed by its status, and, for
   * one Koala has, as it was).
   */
  open?: boolean;
  /** Whether Koala has it as open (for open undefined). */
  wasOpen?: boolean;
  timeZone?: string;
}

/** A proposal as Koala keeps it, or null when it has no Id. */
export function normalizeProposal(p: Obj, opts: NormalizeOptions = {}): NormalizedProposal | null {
  const pid = id(pick(p, 'Id', 'ProposalId'));
  if (pid === null) return null;
  const tz = opts.timeZone ?? BUSINESS_TIME_ZONE;
  const contactV = pick(p, 'Contact', 'Customer');
  const contact = isObj(contactV) ? contactV : null;
  const address = contact && isObj(pick(contact, 'Address')) ? (pick(contact, 'Address') as Obj) : contact;
  const contactId = pick(p, 'ContactId', 'CustomerId') ?? (contact ? pick(contact, 'Id', 'ContactId') : undefined);
  const name =
    line(contact ? pick(contact, 'Name', 'FullName', 'DisplayName') : undefined, 200) ??
    line([contact ? pick(contact, 'FirstName') : null, contact ? pick(contact, 'LastName') : null].filter((x) => typeof x === 'string').join(' '), 200);
  const accepted = dayOf(pick(p, 'AcceptedDate', 'DateAccepted', 'Accepted'), tz);
  const status = line(pick(p, 'Status', 'StatusName'), 100);
  const service = serviceCents(p);
  const tax = cents(pick(p, 'Tax', 'TotalTax'));
  const sent = linesOf(p);
  const lines = sent === null ? null : normalizeLines(sent);
  const url = text(pick(p, 'ClientUrl', 'ClientURL'), 2000);
  const head = {
    id: pid,
    contact_id: line(contactId, 40),
    customer_name: name,
    street: line(address ? pick(address, 'Address1', 'Street1', 'Street') : undefined, 200),
    street2: line(address ? pick(address, 'Address2', 'Street2') : undefined, 200),
    city: line(address ? pick(address, 'City') : undefined, 100),
    state: line(address ? pick(address, 'State', 'StateCode') : undefined, 50),
    zip: line(address ? pick(address, 'Zip', 'ZipCode', 'PostalCode') : undefined, 20),
    proposal_date: dayOf(pick(p, 'Date', 'ProposalDate'), tz),
    status,
    accepted_on: accepted,
    title: line(pick(p, 'Title', 'Name'), 500),
    service_name: line(pick(p, 'ServiceName') ?? (isObj(pick(p, 'Service')) ? pick(pick(p, 'Service') as Obj, 'Name') : undefined), 300),
    description: text(pick(p, 'Description'), 4000),
    service_price: dollars(service),
    tax: dollars(tax),
    change_order_for: id(pick(p, 'ChangeOrderForProposalId')),
    bundle_with: id(pick(p, 'BundleWithProposalId')),
    client_url: url && /^https:\/\/\S+$/.test(url) ? url : null,
  };
  const closed = accepted !== null || (status !== null && CLOSED.test(status));
  return {
    ...head,
    is_open: opts.open === true ? accepted === null : opts.open === false ? false : !closed && (opts.wasOpen ?? true),
    total: lines === null ? null : dollars(totalCents(service, tax, lines)),
    head_hash: md5(JSON.stringify(head)),
    lines,
  };
}

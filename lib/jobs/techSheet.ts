// The field tech sheet: the crew's job screen (app/crew/JobDetail.tsx), worked out from the crew's own
// copy of the job, so it opens with no signal. What it shows, top to bottom:
//  - the header: "Install sheet" (a return visit says so), the service and the town, the day (and the
//    day planned, apart from a completed or started job's), the arrival time and window (the booking for
//    today on a job of several days);
//  - the house drawing's markers, numbered like the work order (lib/jobs/workSpots.ts says where);
//  - "ask on arrival": the lines of the notes and the flash message that ask something at the door
//    (a question, "ask", "find out", a check with the customer; never "do not ask", nor the customer's
//    own question), as written (never made up), the questions first when there are too many;
//  - the truck's load for the job: its materials from Koala's estimate, ticked as the day's Load list
//    lines (one tick on the phone for both); else the work sold in ServiceMinder as the ticket says it;
//    else the parts of the booking for the day the crew is on;
//  - the work order: every line of work sold in ServiceMinder (what a change order took off crossed out,
//    never ticked or numbered, said once: the line it took off, never that line and the change order's
//    take-off line both; its words beside the work a note under the line they change, never a line), each
//    product of each area of Koala's own quote, or a booking's parts when the job has neither, numbered,
//    each with its words, how much and, where the crew already sees it, the customer's price (what was
//    sold in ServiceMinder: Koala's own quote is priced item by item on its Price card). A line under a
//    ticket's catch-all part ("Sales") is titled by what it is (its spot's name when that says the work,
//    "Bath fans", else its words), one under a part two lines share by its place ("Rim joists"); each
//    says what the ticket calls it. A change order's note goes under the line of its part (of two, the
//    one at the place it names; naming neither, under the work order);
//  - the safety rules the work calls for (two-part spray foam, the blower door; never what a line rules
//    out, "no spray foam", "blower door test not included") and each area's hazards.
// A job of several bookings reads the words of its own bookings only (as the booking card does), never
// the shown booking's when that is another crew's.
// Each line's "done" tick is kept on the phone per person and job (crewDb meta, workTicksKey), like the
// Load list's ticks. Its key holds no words, and is the line's own (never where it sits among the
// others). Only what GET /api/crew/jobs gives a crew: never Koala's own costs, margins or crew pay. A
// job cached by an older app (fields missing, or not as they should be) still builds (sheetJob). Pure.
import { formatTime, num, ACCESS_LABELS, JOB_TYPE_LABELS, sqft } from '@/lib/format';
import { isCatchAllPart } from './crewPrices';
import { PRODUCT_LABELS, UNIT_LABELS, type CrewArea, type CrewJob, type CrewJobBooking, type CrewJobBookingItem, type SoldScopeLine } from './crew';
import { dayLabel, nyDate } from './dates';
import { blowerDoorKitLine, bookedPartsOn, dayLoadList, isBookedOnly, jobLoadList, needsBlowerDoorKit, siteDays, splitDaysText, type EquipmentLine, type LoadLine } from './loadList';
import { JOB_STATUSES } from './status';
import { QUANTITY_IN_WORDS, scopeQuantity } from '@/lib/proposals/scope';
import { PLACE_LABELS, clauses, isAirSealing, spotTitle, spotWords, workSpot, type WorkSpot } from './workSpots';

// ---------------------------------------------------------------------------
// A job as the phone has it, whatever app cached it
// ---------------------------------------------------------------------------

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strings = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');
const parts = (v: unknown) =>
  arr(v)
    .filter(isObj)
    .map((p) => ({ name: str(p.name), count: typeof p.count === 'number' && p.count >= 1 ? Math.floor(p.count) : 1 }))
    .filter((p) => p.name !== '');
const answers = (v: unknown) =>
  arr(v)
    .filter(isObj)
    .map((f) => ({ label: str(f.label), value: str(f.value) }))
    .filter((f) => f.label && f.value);

function bookingItem(b: Loose): CrewJobBookingItem {
  return {
    days: strings(b.days),
    startsAt: strOrNull(b.startsAt),
    durationMinutes: numOrNull(b.durationMinutes),
    durationText: strOrNull(b.durationText),
    timeframe: strOrNull(b.timeframe),
    service: str(b.service),
    parts: parts(b.parts),
    notes: strOrNull(b.notes),
    flashMessage: strOrNull(b.flashMessage),
    customFields: answers(b.customFields),
    ...(typeof b.address === 'string' || b.address === null ? { address: b.address as string | null } : {}),
  };
}

/**
 * The job as the sheet (and the rest of the job screen) reads it: what the phone has, with every list
 * a list and every word a string. A job cached by an older app lacks fields the server sends now (its
 * notes, its booking, what was sold, the prices): the sheet shows what it has. Nothing is made up.
 */
export function sheetJob(raw: CrewJob): CrewJob {
  const j: Loose = isObj(raw) ? (raw as unknown as Loose) : {};
  const customer = isObj(j.customer) ? j.customer : {};
  const address = isObj(j.address) ? j.address : {};
  const areas = arr(j.areas)
    .filter(isObj)
    .map((a) => ({
      ...(a as unknown as CrewArea),
      name: str(a.name, 'Area'),
      sqft: numOrNull(a.sqft) ?? 0,
      removalNeeded: a.removalNeeded === true,
      prepNotes: strOrNull(a.prepNotes),
      hazards: strings(a.hazards),
      hazardDisposition: strOrNull(a.hazardDisposition),
      scope: arr(a.scope).filter((l): l is CrewArea['scope'][number] & Loose => isObj(l) && typeof l.product === 'string' && typeof l.kind === 'string')
        .map((l) => ({ ...l, description: str(l.description), qty: numOrNull(l.qty), unit: (l.unit ?? null) as CrewArea['scope'][number]['unit'], hours: numOrNull(l.hours) })),
    }));
  const b = isObj(j.booking) ? j.booking : null;
  const booking: CrewJobBooking | null | undefined = b
    ? {
        ...bookingItem(b),
        appointmentIds: strings(b.appointmentIds),
        flag: b.flag === 'changed_after_start' || b.flag === 'booking_removed' ? b.flag : null,
        ...(Array.isArray(b.perBooking) ? { perBooking: b.perBooking.filter(isObj).map(bookingItem) } : {}),
      }
    : j.booking === null
      ? null
      : undefined;
  const soldScope = Array.isArray(j.soldScope)
    ? j.soldScope
        .filter((l): l is Loose => isObj(l) && typeof l.part === 'string')
        .map((l) => ({ ...(l as unknown as SoldScopeLine), quantity: numOrNull(l.quantity), description: strOrNull(l.description) }))
    : undefined;
  const sp = isObj(j.soldPrices) && Array.isArray(j.soldPrices.proposals) ? j.soldPrices : null;
  const sq = isObj(j.signedQuote) && Array.isArray(j.signedQuote.items) ? j.signedQuote : null;
  const notes = isObj(j.notes) ? { estimator: strOrNull(j.notes.estimator), office: strOrNull(j.notes.office) } : undefined;
  return {
    jobId: str(j.jobId),
    status: (JOB_STATUSES as readonly string[]).includes(str(j.status)) ? (j.status as CrewJob['status']) : 'scheduled',
    scheduledStart: strOrNull(j.scheduledStart),
    scheduledDays: numOrNull(j.scheduledDays),
    startedAt: strOrNull(j.startedAt),
    completedAt: strOrNull(j.completedAt),
    address: { street: str(address.street), city: str(address.city), zip: str(address.zip), lat: numOrNull(address.lat), lng: numOrNull(address.lng) },
    customer: { name: str(customer.name), phone: strOrNull(customer.phone) },
    signedTier: strOrNull(j.signedTier),
    areas,
    actuals: arr(j.actuals).filter(isObj) as unknown as CrewJob['actuals'],
    verified: j.verified === true,
    ...(notes ? { notes } : {}),
    ...(booking !== undefined ? { booking } : {}),
    ...(soldScope ? { soldScope } : {}),
    ...(sp ? { soldPrices: { proposals: arr(sp.proposals).filter(isObj) as unknown as NonNullable<CrewJob['soldPrices']>['proposals'], countedOnJob: numOrNull(sp.countedOnJob) } } : {}),
    ...(sq ? { signedQuote: { ...(sq as unknown as NonNullable<CrewJob['signedQuote']>), items: arr(sq.items).filter(isObj) as unknown as NonNullable<CrewJob['signedQuote']>['items'] } } : {}),
  };
}

// ---------------------------------------------------------------------------
// The work order
// ---------------------------------------------------------------------------

/** What a line of the work order is: work (to tick), or what a change order took off (crossed out). */
export type WorkKind = 'work' | 'taken_off' | 'removed';

/** A change order's words beside the work ("Changed by a change order: Fiberglass"): a note, never a line to tick. */
export interface WorkNote {
  key: string;
  /** The part it is about, without "Changed by a change order: ". */
  title: string;
  words: string | null;
}

export interface WorkItem {
  /** Its "done" tick on the phone (no words in it). */
  key: string;
  /**
   * Its number on the sheet and on the drawing, from 1 down the lines still to do with no gap (the count
   * "N of M done" counts them); null for a line a change order took off (crossed out, never numbered).
   */
  n: number | null;
  kind: WorkKind;
  title: string;
  /** What the ticket calls it, when the title is not that (a line under "Sales"); else null. */
  ticketAs: string | null;
  words: string | null;
  /** How much ("1,050 sq ft", "31.4 bags", "9 person-hrs", "×3"). */
  chips: string[];
  /** The customer's price for the line, where the crew sees it (what was sold in ServiceMinder); else null. */
  price: number | null;
  /** A change order took it off: crossed out, never ticked, not on the drawing. */
  struck: boolean;
  /** Where it goes on the house drawing (null: it does not say, or it is crossed out). */
  spot: WorkSpot | null;
  /** The spot's legend name when it says what this line's work is ("Attic insulation" for insulating the attic, never for taking it out); else null. */
  spotName: string | null;
  /** A change order's words about this line. */
  changes: WorkNote[];
}

/** An area of Koala's own quote, as the work order heads its lines. */
export interface SheetArea {
  areaId: string;
  name: string;
  kind: string;
  size: string;
  access: string;
  hazards: string[];
  hazardDisposition: string | null;
  removalNeeded: boolean;
  prepNotes: string | null;
}

export interface WorkGroup {
  /** The area of Koala's quote the lines are of; null for what was sold in ServiceMinder or a booking's parts. */
  area: SheetArea | null;
  items: WorkItem[];
  /** A change order's words with no line on the card to go under. */
  notes: WorkNote[];
}

/** FNV-1a: a short key for a line's words, so the phone keeps no words for a tick. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (const ch of s) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

const TAKEN_OFF_PART = /^taken off\s*:\s*/i;
const CHANGED_PART = /^changed by a change order\s*:\s*/i;

/** What a sold line is on the work order (null: never on it, a rebate or an amount only); a copy cached before kinds came says it in its part. */
function kindOf(l: SoldScopeLine): WorkKind | 'changed' | null {
  if (l.kind) return l.kind === 'work' || l.kind === 'removed' || l.kind === 'taken_off' || l.kind === 'changed' ? l.kind : null;
  if (l.takenOff || TAKEN_OFF_PART.test(l.part)) return 'taken_off';
  if (l.changed || CHANGED_PART.test(l.part)) return 'changed';
  return 'work';
}

/** The words a line's place is read from: its part without "Taken off: " or "Changed by a change order: ". */
const partWords = (part: string) => part.replace(TAKEN_OFF_PART, '').replace(CHANGED_PART, '');

/**
 * The change orders' take-off lines that say again a line of work the card lists as taken off whole
 * (removed), by their place in the lines: the take-off is that line, said once (crossed out, at its own
 * price), never a line of its own. A take-off's line is one of its part taken off whole, at its amount
 * to the cent (the server lists a line as taken off whole only when a take-off fits it so): first every
 * take-off at its amount, whatever order the lines come in, then the rest, those with no amount to tell
 * (a copy cached before prices), each the only line of its part left, else the one at the place its words
 * name. A take-off with none (part of a line taken off, the line still to do; a copy an older app keeps,
 * with no removed lines) is its own, never hidden on a line another take-off took off whole.
 */
function takeOffsOfRemoved(lines: readonly SoldScopeLine[]): Set<number> {
  const said = new Set<number>();
  const used = new Set<number>();
  const amountOf = (l: SoldScopeLine) => (typeof l.lineTotal === 'number' && Number.isFinite(l.lineTotal) ? l.lineTotal : null);
  const offs = lines.flatMap((l, i) => (kindOf(l) === 'taken_off' ? [{ l, i, part: spotWords(partWords(l.part)), amount: amountOf(l) }] : []));
  const removedOf = (part: string) => lines.flatMap((r, j) => (!used.has(j) && kindOf(r) === 'removed' && spotWords(r.part) === part ? [{ r, j }] : []));
  const take = (i: number, line: { j: number } | undefined) => {
    if (!line) return;
    used.add(line.j);
    said.add(i);
  };
  // At its amount: the line it fits whole (of two alike, the one at the place it names).
  for (const { l, i, part, amount } of offs) {
    if (amount === null) continue;
    const fit = removedOf(part).filter(({ r }) => amountOf(r) !== null && Math.abs(amountOf(r)! + amount) < 0.005);
    const spot = fit.length > 1 ? workSpot(partWords(l.part), l.description) : null;
    take(i, (spot ? fit.find(({ r }) => workSpot(r.part, r.description) === spot) : undefined) ?? fit[0]);
  }
  // No amount to tell by, on the take-off or on its part's lines: the only one left, else the one at its place.
  for (const { l, i, part, amount } of offs) {
    if (said.has(i)) continue;
    const of = removedOf(part).filter(({ r }) => amount === null || amountOf(r) === null);
    const spot = workSpot(partWords(l.part), l.description);
    take(i, of.length === 1 ? of[0] : spot ? of.find(({ r }) => workSpot(r.part, r.description) === spot) : undefined);
  }
  return said;
}

const QUANTITY = new RegExp(`\\s*${QUANTITY_IN_WORDS.source}`, 'gi');

/** A line's words as a title: its first clause, with no amount ("Weatherstrip the front door"); null with none. */
function wordsTitle(words: string | null): string | null {
  const first = (words ?? '').split(/[,;:]|\.(?:\s|$)/)[0]!.replace(QUANTITY, '').replace(/\s+/g, ' ').trim();
  return first ? first[0]!.toUpperCase() + first.slice(1) : null;
}

type Draft = Omit<WorkItem, 'n'>;

/**
 * Titles the lines under a ticket's catch-all part, or under a part two lines to tick share, by what
 * they are. Under a catch-all part (which says nothing): the spot's name only when it says what the work
 * is ("Bath fans" for venting them, "Attic insulation" for insulating the attic; never for taking the
 * old insulation out or a dehumidifier in the basement), else the line's words. Under a part two lines
 * share (which says the work): the place ("Rim joists", "Crawl space"). Either way the line's words when
 * another line has that name. The ticket's part is kept beside it (ticketAs).
 */
function titleLines(drafts: Draft[]): Draft[] {
  const same = (t: string) => spotWords(t);
  const todo = drafts.filter((d) => !d.struck);
  const catchAll = drafts.map((d) => !d.struck && isCatchAllPart(d.title));
  const shared = drafts.map((d, i) => !d.struck && !catchAll[i] && todo.filter((o) => same(o.title) === same(d.title)).length > 1);
  // The name each line would take from its spot (null: none that says it).
  const name = drafts.map((d, i) => (catchAll[i] ? spotTitle(d.title, d.words) : shared[i] && d.spot ? PLACE_LABELS[d.spot] : null));
  const renames = drafts.map((d, i) => (catchAll[i] || shared[i]) && (name[i] !== null || wordsTitle(d.words) !== null));
  // What each line would be called: a line kept as it is, by its own title.
  const called = drafts.map((d, i) => (renames[i] ? (name[i] ?? null) : d.title));
  return drafts.map((d, i) => {
    if (!renames[i]) return d;
    const label = name[i] ?? null;
    const taken = label !== null && called.some((t, j) => j !== i && t !== null && same(t) === same(label));
    const title = (label && !taken ? label : wordsTitle(d.words)) ?? label ?? d.title;
    return title === d.title ? d : { ...d, title, ticketAs: d.title };
  });
}

/** What was sold in ServiceMinder, each line of work (with the prices when the phone has them), and the change orders' notes. */
function soldItems(job: CrewJob): { items: Draft[]; notes: WorkNote[] } {
  const priced = !!job.soldPrices?.proposals.length;
  // A line's tick key is the line itself, never where it sits among the others: its proposal, whether it
  // is work (to do, or taken off whole: the same line, crossed out), a take-off or a note, its part, its
  // words and its amount. Only lines alike in all of these (the same line twice in one proposal) are told
  // apart by their order, so a line taken off, another proposal leaving the card or coming in another
  // order never moves a tick onto another line.
  const seen = new Map<string, number>();
  const keyOf = (l: SoldScopeLine, kind: WorkKind | 'changed') => {
    const as = kind === 'changed' ? 'c' : kind === 'taken_off' ? 't' : 'w';
    const base = `s:${hash(`${l.proposalId ?? ''}|${as}|${spotWords(l.part)}|${spotWords(l.description)}|${typeof l.lineTotal === 'number' ? Math.round(l.lineTotal * 100) : ''}`)}`;
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    return k ? `${base}.${k}` : base;
  };
  const items: Draft[] = [];
  const changed: Array<{ part: string; note: WorkNote }> = [];
  const lines = job.soldScope ?? [];
  const saidOnTheirLine = takeOffsOfRemoved(lines);
  for (const [i, l] of lines.entries()) {
    const kind = kindOf(l);
    if (!kind || saidOnTheirLine.has(i)) continue;
    const key = keyOf(l, kind);
    if (kind === 'changed') {
      const part = partWords(l.part);
      changed.push({ part, note: { key, title: part || 'Item', words: l.description } });
      continue;
    }
    const struck = kind === 'removed' || kind === 'taken_off';
    const qty = scopeQuantity(l);
    items.push({
      key,
      kind,
      title: l.part || 'Item',
      ticketAs: null,
      words: l.description,
      // A bare count ("2") reads as how many, as a booking's parts do ("×2"); a size keeps its unit.
      chips: qty ? [/^[\d,.]+$/.test(qty) ? `×${qty}` : qty] : [],
      price: priced && typeof l.lineTotal === 'number' ? l.lineTotal : null,
      struck,
      spot: struck ? null : workSpot(partWords(l.part), l.description),
      spotName: struck ? null : spotTitle(partWords(l.part), l.description),
      changes: [],
    });
  }
  // A proposal sold on its service line alone (no line of work on the card, a rebate or an amount only at most): that service is the work.
  for (const p of job.soldPrices?.proposals ?? []) {
    if (!p.servicePrice || (job.soldScope ?? []).some((l) => l.proposalId === p.proposalId && kindOf(l) !== null && kindOf(l) !== 'changed')) continue;
    const title = p.serviceName ?? p.title ?? 'Service';
    items.push({ key: `v:${p.proposalId}`, kind: 'work', title, ticketAs: null, words: p.title && p.title !== title ? p.title : null, chips: [], price: p.servicePrice, struck: false, spot: workSpot(title, p.title), spotName: spotTitle(title, p.title), changes: [] });
  }
  const titled = titleLines(items);
  // Each change order's note under the line of its part (of those still to do, else of all); of two or
  // more, the one at the place the note names; naming none of theirs (or no line of its part): on its own.
  const notes: WorkNote[] = [];
  for (const c of changed) {
    const of = titled.filter((d) => spotWords(partWords(d.ticketAs ?? d.title)) === spotWords(c.part));
    const lines = of.some((d) => !d.struck) ? of.filter((d) => !d.struck) : of;
    const spot = lines.length > 1 ? workSpot(c.part, c.note.words) : null;
    const at = lines.length === 1 ? lines : spot ? lines.filter((d) => d.spot === spot) : [];
    if (at.length === 1) at[0]!.changes = [...at[0]!.changes, c.note];
    else notes.push(c.note);
  }
  return { items: titled, notes };
}

function sheetArea(a: CrewArea): SheetArea {
  return {
    areaId: a.areaId,
    name: a.name,
    kind: JOB_TYPE_LABELS[a.jobType] ?? 'Area',
    size: sqft(a.sqft),
    access: `${ACCESS_LABELS[a.accessLevel] ?? 'Unknown'} access`,
    hazards: a.hazards,
    hazardDisposition: a.hazardDisposition,
    removalNeeded: a.removalNeeded,
    prepNotes: a.prepNotes,
  };
}

/** Koala's own quote: one line per product of the area (what to put in, how much, the hours), never a price. */
function areaItems(a: CrewArea): Draft[] {
  const products = [...new Set(a.scope.map((l) => l.product))];
  return products.map((product) => {
    const lines = a.scope.filter((l) => l.product === product);
    const material = lines.find((l) => l.kind === 'material');
    const words = (material ?? lines[0])?.description.trim() || null;
    const title = PRODUCT_LABELS[product] ?? 'Work';
    const hours = lines.reduce<number | null>((sum, l) => (l.kind !== 'material' && l.hours !== null ? (sum ?? 0) + l.hours : sum), null);
    const chips = [
      material && material.qty !== null ? `${num(material.qty, 1)}${material.unit ? ` ${UNIT_LABELS[material.unit]}` : ''}` : null,
      hours !== null ? `${num(hours, 1)} person-hrs` : null,
    ].filter((c): c is string => !!c);
    return {
      key: `a:${a.areaId}:${product}`,
      kind: 'work' as const,
      title,
      ticketAs: null,
      words,
      chips,
      price: null,
      struck: false,
      spot: workSpot(`${title} ${a.name} ${JOB_TYPE_LABELS[a.jobType] ?? ''}`, words),
      spotName: spotTitle(`${title} ${a.name} ${JOB_TYPE_LABELS[a.jobType] ?? ''}`, words),
      changes: [],
    };
  });
}

/**
 * The bookings whose words the sheet reads: with several, each of the crew's own and those with no crew
 * (perBooking), never the shown one (it can be another crew's); else the shown one. As the booking card.
 */
function bookingsRead(b: CrewJobBooking | null | undefined): CrewJobBookingItem[] {
  const each = b?.perBooking ?? [];
  return each.length > 1 ? each : b ? [b] : [];
}

/**
 * A booking with no quote and nothing sold: its parts (each once) are the job, with how many when its
 * bookings agree (a day 2 booked with its own count leaves it off: the truck says each day's).
 */
function bookingItems(job: CrewJob): Draft[] {
  const all = new Map<string, { name: string; counts: Set<number> }>();
  for (const b of bookingsRead(job.booking)) {
    for (const p of b.parts) {
      const id = spotWords(p.name);
      if (!id) continue;
      const at = all.get(id) ?? { name: p.name, counts: new Set<number>() };
      at.counts.add(p.count);
      all.set(id, at);
    }
  }
  return [...all].map(([id, p]) => {
    const count = p.counts.size === 1 ? [...p.counts][0]! : 1;
    return { key: `b:${hash(id)}`, kind: 'work', title: p.name, ticketAs: null, words: null, chips: count > 1 ? [`×${count}`] : [], price: null, struck: false, spot: workSpot(p.name), spotName: spotTitle(p.name), changes: [] };
  });
}

/**
 * The work order in groups: what was sold in ServiceMinder first, then each area of Koala's own quote
 * under its area, or, with neither, the booking's parts. The lines still to do numbered from 1 down the
 * sheet with no gap; a line a change order took off has no number.
 */
export function workOrder(job: CrewJob): WorkGroup[] {
  const drafts: Array<{ area: SheetArea | null; items: Draft[]; notes: WorkNote[] }> = [];
  const sold = soldItems(job);
  if (sold.items.length || sold.notes.length) drafts.push({ area: null, ...sold });
  for (const a of job.areas) drafts.push({ area: sheetArea(a), items: areaItems(a), notes: [] });
  if (!sold.items.length && !job.areas.length) drafts.push({ area: null, items: bookingItems(job), notes: [] });
  let n = 0;
  return drafts
    .filter((g) => g.items.length || g.notes.length || g.area)
    .map((g) => ({ area: g.area, items: g.items.map((d) => ({ ...d, n: d.struck ? null : ++n })), notes: g.notes }));
}

/** Every line of the work order, in order. */
export function workItems(job: CrewJob): WorkItem[] {
  return workOrder(job).flatMap((g) => g.items);
}

/** The drawing's markers: each line with a spot (never a crossed-out one), the second on a spot beside the first (slot). */
export function spotMarkers(items: readonly WorkItem[]): Array<{ n: number; spot: WorkSpot; slot: number }> {
  const used = new Map<WorkSpot, number>();
  return items.flatMap((i) => {
    if (!i.spot || i.struck || i.n === null) return [];
    const slot = used.get(i.spot) ?? 0;
    used.set(i.spot, slot + 1);
    return [{ n: i.n, spot: i.spot, slot }];
  });
}

/** A legend chip's numbers: a run of three or more one after another as one ({ from: 1, to: 12 }), else each on its own. */
export function numberRuns(numbers: readonly number[]): Array<{ from: number; to: number }> {
  const runs: Array<{ from: number; to: number }> = [];
  for (const n of numbers) {
    const last = runs[runs.length - 1];
    if (last && n === last.to + 1) last.to = n;
    else runs.push({ from: n, to: n });
  }
  // A run of two reads better as two numbers ("1 2") than as "1–2".
  return runs.flatMap((r) => (r.to - r.from === 1 ? [{ from: r.from, to: r.from }, { from: r.to, to: r.to }] : [r]));
}

/** The runs as a screen reader says them: "3", "1 and 2", "1 to 12 and 14". */
export const runsInWords = (runs: ReadonlyArray<{ from: number; to: number }>) => runs.map((r) => (r.from === r.to ? `${r.from}` : `${r.from} to ${r.to}`)).join(' and ');

// ---------------------------------------------------------------------------
// Ticks on the phone
// ---------------------------------------------------------------------------

/** Lines ticked done, by key. */
export type WorkTicks = Record<string, true>;

/** The key the crew app keeps a job's work-order ticks under (per person and job). */
export const workTicksKey = (ownerId: string, jobId: string) => `work:${ownerId}:${jobId}`;

/** What the phone's store holds, read as ticks (anything else is none). */
export function readWorkTicks(value: unknown): WorkTicks {
  if (!isObj(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v === true)) as WorkTicks;
}

export function toggleWorkTick(ticks: WorkTicks, key: string): WorkTicks {
  const next = { ...ticks };
  if (next[key]) delete next[key];
  else next[key] = true;
  return next;
}

/** A line is done when it is ticked and can be (never one a change order took off). */
export function isWorkDone(ticks: WorkTicks, item: Pick<WorkItem, 'key' | 'struck'>): boolean {
  return !item.struck && ticks[item.key] === true;
}

/** How many lines to do are done, of how many. */
export function workProgress(items: readonly WorkItem[], ticks: WorkTicks): { done: number; total: number } {
  const todo = items.filter((i) => !i.struck);
  return { done: todo.filter((i) => isWorkDone(ticks, i)).length, total: todo.length };
}

/** The person's work-order tick rows of jobs no longer on the phone (to drop). */
export function staleWorkTickKeys(keys: readonly string[], ownerId: string, jobIds: readonly string[]): string[] {
  const prefix = `work:${ownerId}:`;
  const keep = new Set(jobIds);
  return keys.filter((k) => k.startsWith(prefix) && !keep.has(k.slice(prefix.length)));
}

// ---------------------------------------------------------------------------
// Safety, ask on arrival
// ---------------------------------------------------------------------------

/** Two-part spray foam, named so: closed or open cell, SPF, OCSF or CCSF, two-part foam. */
const TWO_PART_FOAM = /\bclosed ?cell\b|\bopen ?cell\b|\bspf\b|\b(oc|cc)sf\b|\b(2|two) ?(part|component) (spray )?foam\b|\bspray(ed)? polyurethane\b/;
/** "Spray foam": two-part foam as insulation, or the single component foam of a can as air sealing. */
const SPRAY_FOAM = /\bspray(ed|ing)? ?foam(ed|ing)?\b/;
/** The single component foam of a can. */
const CANNED_FOAM = /\bcan(s|ned)?( of)?( spray)? foam\b|\bfoam (cans?|guns?)\b|\b(single|one|1) ?(part|component) foam\b|\bgreat stuff\b|\blow expansion\b/;
/** What air sealing seals: where "spray foam" is the foam of a can. */
const AIR_SEALING_WORDS = /\bair ?seal|\bseal(s|ed|ing)?\b|\bby ?pass(es)?\b|\btop plates?\b|\bpenetrations?\b|\bcaulk(s|ed|ing)?\b|\bweather ?strip/;

/**
 * Words right before a thing that rule it out: "no spray foam", "customer declined the blower door test",
 * "batts instead of closed cell", "do not run a blower door test" (only small words between).
 */
const RULES_OUT_NEXT = new RegExp(
  String.raw`\b(no|not|never|without|except|excluding|exclude[sd]?|declined?|declines|refused|instead of|rather than|in lieu of|in place of|don t|doesn t|won t|didn t)` +
    String.raw`( (the|a|an|any|more|additional|extra|optional|need|needs|needed|for|of|to|use|using|install|installing|do|doing|run|running|include|including|perform|performing|add|adding|want|wants|wanted))*$`,
);
/** Words right after a thing that rule it out: "blower door test not included", "spray foam by others", "blower door test: not included". */
const RULED_OUT_AFTER =
  /^((test|tests|testing|foam|work|insulation|is|are|was|will|be|to|has|been|being|done|quoted|priced|handled|provided|installed) )*(not included|not part|not needed|not required|not in (the )?(scope|price|contract|quote)|by others|excluded|declined|separately|n a)\b/;

/**
 * Whether a line says a thing (re) as work it does: its part or a clause of its words names it, and not
 * only to rule it out ("no spray foam", "instead of closed cell", "customer declined the blower door
 * test", "blower door test not included", "spray foam by others"). A "no" about something else beside it
 * ("closed cell foam with no gaps", "closed cell foam, fiberglass not included") leaves it said.
 */
function saysWork(part: string, words: string | null, re: RegExp): boolean {
  const said = [spotWords(part), ...clauses(words)];
  const every = new RegExp(re.source, 'g');
  return said.some((c, k) =>
    [...c.matchAll(every)].some((m) => {
      const before = c.slice(0, m.index).trim();
      // What follows it in its clause, then the next clause ("Blower door test: not included").
      const after = `${c.slice(m.index + m[0].length).trim()} ${said[k + 1] ?? ''}`.trim();
      return !RULES_OUT_NEXT.test(before) && !RULED_OUT_AFTER.test(after);
    }),
  );
}

/**
 * A line of two-part spray foam (everyone out for 24 hours): one that names it (closed or open cell,
 * SPF, two-part), or says "spray foam" as insulation: its part ("Spray Foam Walls"), or its words with no
 * air sealing in them. Never an air-sealing line's foam (the single component foam of a can) unless it
 * names closed or open cell, nor foam the line rules out ("no spray foam", "batts instead of closed cell").
 */
function twoPartFoam(i: WorkItem): boolean {
  const part = i.ticketAs ?? i.title;
  const text = spotWords(`${part} ${i.words ?? ''}`);
  if (saysWork(part, i.words, TWO_PART_FOAM)) return true;
  if (!saysWork(part, i.words, SPRAY_FOAM) || CANNED_FOAM.test(text) || isAirSealing(part, i.words) || i.spot === 'air_sealing') return false;
  return SPRAY_FOAM.test(spotWords(part)) || !AIR_SEALING_WORDS.test(text);
}
const BLOWER_DOOR = /\bblower ?door\b/;
const ASSISTED = /\bblower ?door assist(ed|s)?\b/;

export interface SafetyRules {
  /** Two-part spray foam: everyone and pets out during the foam work and for 24 hours after. */
  sprayFoam: boolean;
  /** The air sealing is blower door assisted, or a blower door test is on the job. */
  blowerDoor: 'assisted' | 'test' | null;
  hazards: Array<{ area: string; hazards: string[]; disposition: string | null }>;
}

/** The safety rules the work calls for (a line taken off, or words that rule the thing out, call for none), and each area's hazards. */
export function safetyRules(job: CrewJob, items: readonly WorkItem[], opts: { blowerDoorTest: boolean }): SafetyRules {
  const todo = items.filter((i) => !i.struck);
  const says = (re: RegExp) => todo.some((i) => saysWork(i.title, i.words, re));
  return {
    sprayFoam: todo.some(twoPartFoam),
    blowerDoor: says(ASSISTED) ? 'assisted' : opts.blowerDoorTest || says(BLOWER_DOOR) ? 'test' : null,
    hazards: job.areas.filter((a) => a.hazards.length).map((a) => ({ area: a.name, hazards: a.hazards, disposition: a.hazardDisposition })),
  };
}

/**
 * The blower door kit on the truck for this job, while its blower door work is still to do (no test-out
 * yet): its test-out after a test-in (needsBlowerDoorKit), else the work that calls for one (the air
 * sealing is blower door assisted, a blower door test is sold), with no reading needed: a job booked
 * in ServiceMinder often has none. Null: none. One line per job (blowerDoorKitLine), the Load list's
 * and the sheet's alike.
 */
export function blowerDoorKit(job: CrewJob, readings: ReadonlyArray<{ kind: 'test_in' | 'test_out' }>, street: string): EquipmentLine | null {
  if (readings.some((r) => r.kind === 'test_out')) return null;
  if (needsBlowerDoorKit(readings)) return blowerDoorKitLine({ jobId: job.jobId, street }, 'test_out');
  const calls = safetyRules(job, workItems(job), { blowerDoorTest: false }).blowerDoor;
  return calls ? blowerDoorKitLine({ jobId: job.jobId, street }, calls === 'assisted' ? 'air_sealing' : 'test') : null;
}

/**
 * What asks at the door: "ask" or "find out", a check with the customer ("check with the homeowner",
 * "confirm with them"), or a check of a question ("confirm whether", "check if", "verify which").
 */
const AT_DOOR =
  /\b(ask|find out)\b|\b(check|confirm|verify|make sure|double check)\b.*\bwith (the )?(customer|homeowner|home owner|owner|client|tenant|resident|them)s?\b|\b(check|confirm|verify|double check)\s+(whether|if|how|what|where|which|when|who)\b/i;
/** Words of the office's errands, never the door's ("ask the office", "confirm the day before"). */
const NOT_AT_DOOR = /\b(office|day before|night before|ahead of time|in advance)\b/i;
/** A line that says not to ask ("do not ask about financing", "never ask the homeowner to move furniture", "no need to ask"). */
const NOT_ASKED = /\b(do not|don'?t|never|no need to|not to|need not|doesn'?t need to|do not need to|don'?t need to)\s+(ask|find out|check|confirm|verify|make sure|double check)\b/i;
/**
 * A line where the customer is the one asking ("Customer will ask about the tax credit", "If they ask
 * about the warranty, give them the brochure"), never one that asks what they asked ("Find out if they
 * asked for the cover").
 */
const THEY_ASK =
  /^(the |note:? )?(customer|homeowner|home owner|owner|client|tenant|resident|they|he|she)\s+((will|may|might|could|can|would|often|usually|always|probably|sometimes|likely)\s+)*(ask|asks|asked|asking)\b|\b(if|when|in case)\s+(they|he|she|the (customer|homeowner|home owner|owner|client|tenant|resident))\s+((will|does|do)\s+)?asks?\b/i;
/** At most this many lines in the box: every question first, then the other lines that ask. */
const ASK_LINES = 6;

/**
 * The lines of the flash message and the notes (the booking's, the estimator's, the office's) that ask
 * something at the door: a question, or a line that says to ask, to find out, or to check with the
 * customer (never a step of the work, "verify the duct run before cutting", the office's errand,
 * "confirm the arrival time the day before", a line that says not to ask, "do not ask about financing",
 * or the customer's own question, "customer will ask about the tax credit"). As written, each once, in
 * the notes' order; none when nothing asks. Six at most: the questions kept before the other lines. A
 * job of several bookings: its own bookings' words only.
 */
export function askOnArrival(job: CrewJob): string[] {
  const read = bookingsRead(job.booking);
  const sources = [...read.map((x) => x.flashMessage), ...read.map((x) => x.notes), job.notes?.estimator, job.notes?.office];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of sources) {
    for (const sentence of (s ?? '').split(/\n+|(?<=[.!?])\s+/)) {
      const t = sentence.trim();
      if (!t || seen.has(t.toLowerCase())) continue;
      const asks = t.endsWith('?') || (AT_DOOR.test(t) && !NOT_AT_DOOR.test(t) && !NOT_ASKED.test(t) && !THEY_ASK.test(t));
      if (!asks) continue;
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  if (out.length <= ASK_LINES) return out;
  // Too many: every question first (the box is for what to ask), then the rest as written; in the notes' order.
  const questions = out.filter((t) => t.endsWith('?'));
  const keep = new Set([...questions, ...out.filter((t) => !t.endsWith('?'))].slice(0, ASK_LINES));
  return out.filter((t) => keep.has(t));
}

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

export interface SheetHeader {
  title: string;
  /** "Residential Retrofit, Sampleton". */
  subtitle: string | null;
  /** The service of the booking the crew comes for (today's, else the next one), as the booking says it. */
  service: string | null;
  /** "Today · 1 day", "Tomorrow · 1.5 days", "Fri, Dec 11 + Mon, Dec 14", "Completed Today". */
  day: string;
  /** The days the job was planned for ("Today · 1 day"), whatever it says now (started, completed); null: no date. */
  planned: string | null;
  /** "8:15 AM": the booking's start for today (or the next booked day). */
  arrive: string | null;
  /** "Today at 8:15 AM". */
  arriveDay: string | null;
  /** The arrival window the customer was given, as written. */
  window: string | null;
}

const RETURN_VISIT = /\b(warranty|call ?back|return|touch ?up|service call|repair)\b/i;

/**
 * The booking the crew comes for: today's, else the next one booked; else, of several, the first (never
 * the shown one, which can be another crew's), else the one the job shows.
 */
function bookingFor(booking: CrewJobBooking, today: string): CrewJobBookingItem {
  const each = booking.perBooking ?? [];
  return each.find((x) => x.days.includes(today)) ?? each.find((x) => x.days.some((d) => d >= today)) ?? (each.length > 1 ? each[0]! : booking);
}

export function sheetHeader(job: CrewJob, today: string): SheetHeader {
  const b = job.booking ? bookingFor(job.booking, today) : null;
  const booked = b?.service.trim() || null;
  const service = booked || job.soldPrices?.proposals.find((p) => p.serviceName)?.serviceName || job.areas.map((a) => a.name).join(' · ') || null;
  const town = job.address.city.trim() || null;
  // The planned days as written (half days too), as the job list says them.
  const d = job.scheduledDays;
  const planned = job.scheduledStart ? (splitDaysText(job, today) ?? `${dayLabel(job.scheduledStart, today)}${d ? ` · ${num(d, 1)} day${d === 1 ? '' : 's'}` : ''}`) : null;
  let day: string;
  if (job.status === 'completed' && job.completedAt) day = `Completed ${dayLabel(nyDate(job.completedAt), today)}`;
  else if (planned) day = planned;
  else if (job.status === 'in_progress' && job.startedAt) day = `Started ${dayLabel(nyDate(job.startedAt), today)}`;
  else day = 'Not scheduled yet';
  const at = b?.startsAt && Number.isFinite(Date.parse(b.startsAt)) ? b.startsAt : null;
  return {
    title: RETURN_VISIT.test(booked ?? '') ? 'Return visit sheet' : 'Install sheet',
    subtitle: [service, town].filter(Boolean).join(', ') || null,
    service: booked,
    day,
    planned,
    arrive: at ? formatTime(at) : null,
    arriveDay: at ? `${dayLabel(nyDate(at), today)} at ${formatTime(at)}` : null,
    window: b?.timeframe?.trim() || null,
  };
}

// ---------------------------------------------------------------------------
// The truck
// ---------------------------------------------------------------------------

export interface JobTruckLoad {
  /** The day the job loads (its first day on site); null for a job that loads on no day (completed, no date). */
  date: string | null;
  /** Its lines can be ticked: they are on the Load list of a day still to come (today or later). */
  tickable: boolean;
  /** Where the card's list comes from: Koala's estimate, the ticket sold in ServiceMinder, the booking's parts; null: none. */
  source: 'estimate' | 'ticket' | 'booking' | null;
  /** This job's materials, each with the day's Load list line its tick is (all of the day's jobs). */
  lines: Array<{ line: LoadLine; day: LoadLine | null }>;
  /** No Koala quote: the work sold in ServiceMinder, named by what is loaded (loadedAs), and how much the ticket says (never a price). */
  sold: Array<{ key: string; name: string; qty: string | null }>;
  /** Nothing sold and no quote: the parts of the booking for partsDate (names only, never added up). */
  parts: Array<{ name: string; count: number }>;
  /** The day the parts are for: the day the crew is on site (today, else the next day on site, else the first). */
  partsDate: string | null;
}

/**
 * What a line of the ticket loads, as the truck says it: what the ticket calls it, never a place or a
 * spot alone. A line the work order titles by its place (two lines of one part) is its part at that place
 * ("Closed Cell 2" LP · Rim joists"); a line under a catch-all part ("Sales"), its own words ("Blow R-49
 * fiberglass in the attic"), never its spot's name ("Attic insulation" says no material).
 */
function loadedAs(d: Pick<Draft, 'title' | 'ticketAs' | 'words'>): string {
  if (!d.ticketAs) return d.title;
  if (isCatchAllPart(d.ticketAs)) return wordsTitle(d.words) ?? d.title;
  return spotWords(d.title).includes(spotWords(d.ticketAs)) ? d.title : `${d.ticketAs} · ${d.title}`;
}

/** The day the crew is on site for this job: today when it is a day on site, else the next one, else the first. */
function crewDay(job: CrewJob, today: string): string | null {
  const days = siteDays(job);
  return days.find((d) => d === today) ?? days.find((d) => d >= today) ?? days[0] ?? null;
}

/**
 * The truck's load for this job: its materials (the estimate's amounts, rounded up), each ticked as the
 * Load list line of the day it loads (the same tick on the phone, for all the day's jobs); with no Koala
 * quote, the work sold in ServiceMinder as the ticket says it; else the parts of the booking for the day
 * the crew is on (as that day's Load list has them). The ticks are for a day still to come only (a day
 * gone by keeps none).
 */
export function jobTruckLoad(job: CrewJob, jobs: readonly CrewJob[], today: string): JobTruckLoad {
  const loads = job.status === 'scheduled' || job.status === 'in_progress';
  const date = loads ? (siteDays(job)[0] ?? null) : null;
  const day = date ? dayLoadList(jobs.some((j) => j.jobId === job.jobId) ? jobs : [...jobs, job], date) : null;
  const inDay = !!day?.jobs.some((j) => j.jobId === job.jobId);
  const lines = jobLoadList(job).map((line) => ({ line, day: (inDay && day?.lines.find((l) => l.key === line.key)) || null }));
  const sold = job.areas.length ? [] : soldItems(job).items.filter((d) => !d.struck).map((d) => ({ key: d.key, name: loadedAs(d), qty: d.chips[0] ?? null }));
  const partsDate = !sold.length && isBookedOnly(job) ? crewDay(job, today) : null;
  const parts = !sold.length && isBookedOnly(job) ? (partsDate ? bookedPartsOn(job, partsDate) : (job.booking?.parts ?? [])) : [];
  const source = lines.length ? 'estimate' : sold.length ? 'ticket' : parts.length ? 'booking' : null;
  return { date, tickable: inDay && date !== null && date >= today, source, lines, sold, parts, partsDate };
}

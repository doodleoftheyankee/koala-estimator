// The field tech sheet: the crew's job screen (app/crew/JobDetail.tsx), worked out from the crew's own
// copy of the job, so it opens with no signal. What it shows, top to bottom:
//  - the header: "Install sheet" (a return visit says so), the service and the town, the day, the
//    arrival time and window (the booking for today on a job of several days);
//  - the house drawing's markers, numbered like the work order (lib/jobs/workSpots.ts says where);
//  - "ask on arrival": the lines of the notes and the flash message that ask the crew to check
//    something, as written (never made up);
//  - the truck's load for the job: its materials, ticked as the day's Load list lines (one tick on the
//    phone for both), or a booking's parts;
//  - the work order: every line of work sold in ServiceMinder (a change order's take-offs crossed out,
//    never ticked), each product of each area of Koala's own quote, or a booking's parts when the job has
//    neither, numbered, each with its words, how much and, where the crew already sees it, the customer's
//    price (what was sold in ServiceMinder: Koala's own quote is priced item by item on its Price card);
//  - the safety rules the work calls for (spray foam, the blower door) and each area's hazards.
// Each line's "done" tick is kept on the phone per person and job (crewDb meta, workTicksKey), like the
// Load list's ticks. Its key holds no words. Only what GET /api/crew/jobs gives a crew: never Koala's own
// costs, margins or crew pay. A job cached by an older app (fields missing, or not as they should be)
// still builds (sheetJob). Pure.
import { formatTime, num, ACCESS_LABELS, JOB_TYPE_LABELS, sqft } from '@/lib/format';
import { PRODUCT_LABELS, UNIT_LABELS, type CrewArea, type CrewJob, type CrewJobBooking, type CrewJobBookingItem, type SoldScopeLine } from './crew';
import { dayLabel, nyDate } from './dates';
import { bookedPartsOn, dayLoadList, isBookedOnly, jobDays, jobLoadList, siteDays, splitDaysText, type LoadLine } from './loadList';
import { JOB_STATUSES } from './status';
import { scopeQuantity } from '@/lib/proposals/scope';
import { spotWords, workSpot, type WorkSpot } from './workSpots';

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

/** What a line of the work order is: work (to tick), a change order's words beside it, or what a change order took off. */
export type WorkKind = 'work' | 'changed' | 'taken_off' | 'removed';

export interface WorkItem {
  /** Its "done" tick on the phone (no words in it). */
  key: string;
  /** Its number on the sheet and on the drawing. */
  n: number;
  kind: WorkKind;
  title: string;
  words: string | null;
  /** How much ("1,050 sq ft", "31.4 bags", "9 person-hrs", "×3"). */
  chips: string[];
  /** The customer's price for the line, where the crew sees it (what was sold in ServiceMinder); else null. */
  price: number | null;
  /** A change order took it off: crossed out, never ticked, not on the drawing. */
  struck: boolean;
  /** Where it goes on the house drawing (null: it does not say, or it is crossed out). */
  spot: WorkSpot | null;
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

const WORK_KINDS: ReadonlySet<string> = new Set(['work', 'changed', 'taken_off', 'removed']);

function kindOf(l: SoldScopeLine): WorkKind | null {
  const k = l.kind ?? (l.takenOff ? 'taken_off' : l.changed ? 'changed' : 'work');
  return WORK_KINDS.has(k) ? (k as WorkKind) : null;
}

/** The words a line's place is read from: its part without "Taken off: " or "Changed by a change order: ". */
const partWords = (part: string) => part.replace(/^(taken off|changed by a change order)\s*:\s*/i, '');

type Draft = Omit<WorkItem, 'n'>;

/** What was sold in ServiceMinder, each line of work (with the prices when the phone has them). */
function soldItems(job: CrewJob): Draft[] {
  const priced = !!job.soldPrices?.proposals.length;
  const seen = new Map<string, number>();
  const out: Draft[] = [];
  for (const l of job.soldScope ?? []) {
    const kind = kindOf(l);
    if (!kind) continue;
    const title = l.part || 'Item';
    const base = `s:${hash(`${kind}|${spotWords(l.part)}|${spotWords(l.description)}`)}`;
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    const struck = kind === 'removed' || kind === 'taken_off';
    const qty = scopeQuantity(l);
    out.push({
      key: k ? `${base}.${k}` : base,
      kind,
      title,
      words: l.description,
      // A bare count ("2") reads as how many, as a booking's parts do ("×2"); a size keeps its unit.
      chips: qty ? [/^[\d,.]+$/.test(qty) ? `×${qty}` : qty] : [],
      price: priced && typeof l.lineTotal === 'number' ? l.lineTotal : null,
      struck,
      spot: struck ? null : workSpot(partWords(l.part), l.description),
    });
  }
  // A proposal sold on its service line alone (no line on the card): that service is the work.
  for (const p of job.soldPrices?.proposals ?? []) {
    if (!p.servicePrice || (job.soldScope ?? []).some((l) => l.proposalId === p.proposalId)) continue;
    const title = p.serviceName ?? p.title ?? 'Service';
    out.push({ key: `v:${p.proposalId}`, kind: 'work', title, words: p.title && p.title !== title ? p.title : null, chips: [], price: p.servicePrice, struck: false, spot: workSpot(title, p.title) });
  }
  return out;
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
      words,
      chips,
      price: null,
      struck: false,
      spot: workSpot(`${title} ${a.name} ${JOB_TYPE_LABELS[a.jobType] ?? ''}`, words),
    };
  });
}

/** A booking with no quote and nothing sold: its parts (every booking's, each once) are the job. */
function bookingItems(job: CrewJob): Draft[] {
  const b = job.booking;
  if (!b) return [];
  const all = [...b.parts, ...(b.perBooking ?? []).flatMap((x) => x.parts)];
  const seen = new Set<string>();
  const out: Draft[] = [];
  for (const p of all) {
    const id = spotWords(p.name);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ key: `b:${hash(id)}`, kind: 'work', title: p.name, words: null, chips: p.count > 1 ? [`×${p.count}`] : [], price: null, struck: false, spot: workSpot(p.name) });
  }
  return out;
}

/**
 * The work order in groups: what was sold in ServiceMinder first, then each area of Koala's own quote
 * under its area, or, with neither, the booking's parts. Numbered from 1 down the sheet.
 */
export function workOrder(job: CrewJob): WorkGroup[] {
  const drafts: Array<{ area: SheetArea | null; items: Draft[] }> = [];
  const sold = soldItems(job);
  if (sold.length) drafts.push({ area: null, items: sold });
  for (const a of job.areas) drafts.push({ area: sheetArea(a), items: areaItems(a) });
  if (!sold.length && !job.areas.length) drafts.push({ area: null, items: bookingItems(job) });
  let n = 0;
  return drafts
    .filter((g) => g.items.length || g.area)
    .map((g) => ({ area: g.area, items: g.items.map((d) => ({ ...d, n: ++n })) }));
}

/** Every line of the work order, in order. */
export function workItems(job: CrewJob): WorkItem[] {
  return workOrder(job).flatMap((g) => g.items);
}

/** The drawing's markers: each line with a spot (never a crossed-out one), the second on a spot beside the first (slot). */
export function spotMarkers(items: readonly WorkItem[]): Array<{ n: number; spot: WorkSpot; slot: number }> {
  const used = new Map<WorkSpot, number>();
  return items.flatMap((i) => {
    if (!i.spot || i.struck) return [];
    const slot = used.get(i.spot) ?? 0;
    used.set(i.spot, slot + 1);
    return [{ n: i.n, spot: i.spot, slot }];
  });
}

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

/** Two-part spray foam (closed or open cell): never the single component foam of air sealing. */
const SPRAY_FOAM = /\bspray(ed)? ?foam\b|\bclosed ?cell\b|\bopen ?cell\b|\bspf\b|\b(2|two) (part|component) foam\b/;
const BLOWER_DOOR = /\bblower ?door\b/;
const ASSISTED = /\bblower ?door assist(ed|s)?\b/;

export interface SafetyRules {
  /** Everyone and pets out during the foam work and for 24 hours after. */
  sprayFoam: boolean;
  /** The air sealing is blower door assisted, or a blower door test is on the job. */
  blowerDoor: 'assisted' | 'test' | null;
  hazards: Array<{ area: string; hazards: string[]; disposition: string | null }>;
}

/** The safety rules the work calls for (a line taken off calls for none), and each area's hazards. */
export function safetyRules(job: CrewJob, items: readonly WorkItem[], opts: { blowerDoorTest: boolean }): SafetyRules {
  const text = items.filter((i) => !i.struck).map((i) => spotWords(`${i.title} ${i.words ?? ''}`));
  return {
    sprayFoam: text.some((t) => SPRAY_FOAM.test(t)),
    blowerDoor: text.some((t) => ASSISTED.test(t)) ? 'assisted' : opts.blowerDoorTest || text.some((t) => BLOWER_DOOR.test(t)) ? 'test' : null,
    hazards: job.areas.filter((a) => a.hazards.length).map((a) => ({ area: a.name, hazards: a.hazards, disposition: a.hazardDisposition })),
  };
}

const ASKS = /\b(ask|check|confirm|verify|make sure|find out|double check)\b/i;

/**
 * The lines of the flash message and the notes (the booking's, the estimator's, the office's) that ask
 * the crew to check something at the door: a question, or "ask", "check", "confirm" ... As written,
 * each once; none when nothing asks.
 */
export function askOnArrival(job: CrewJob): string[] {
  const b = job.booking;
  const each = b?.perBooking ?? [];
  const sources = [b?.flashMessage, ...each.map((x) => x.flashMessage), b?.notes, ...each.map((x) => x.notes), job.notes?.estimator, job.notes?.office];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of sources) {
    for (const sentence of (s ?? '').split(/\n+|(?<=[.!?])\s+/)) {
      const t = sentence.trim();
      if (!t || !(t.endsWith('?') || ASKS.test(t)) || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out.slice(0, 6);
}

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

export interface SheetHeader {
  title: string;
  /** "Residential Retrofit, Sampleton". */
  subtitle: string | null;
  /** "Today", "Tomorrow · 2 days", "Fri, Dec 11 + Mon, Dec 14", "Completed Today". */
  day: string;
  /** "8:15 AM": the booking's start for today (or the next booked day). */
  arrive: string | null;
  /** "Today at 8:15 AM". */
  arriveDay: string | null;
  /** The arrival window the customer was given, as written. */
  window: string | null;
}

const RETURN_VISIT = /\b(warranty|call ?back|return|touch ?up|service call|repair)\b/i;

/** The booking the crew comes for today, else the next one booked, else the one the job shows. */
function bookingFor(booking: CrewJobBooking, today: string): Pick<CrewJobBookingItem, 'startsAt' | 'timeframe'> {
  const each = booking.perBooking ?? [];
  return each.find((x) => x.days.includes(today)) ?? each.find((x) => x.days.some((d) => d >= today)) ?? booking;
}

export function sheetHeader(job: CrewJob, today: string): SheetHeader {
  const service = job.booking?.service || job.soldPrices?.proposals.find((p) => p.serviceName)?.serviceName || job.areas.map((a) => a.name).join(' · ') || null;
  const town = job.address.city.trim() || null;
  let day: string;
  if (job.status === 'completed' && job.completedAt) day = `Completed ${dayLabel(nyDate(job.completedAt), today)}`;
  else if (job.scheduledStart) {
    const n = jobDays(job);
    day = splitDaysText(job, today) ?? `${dayLabel(job.scheduledStart, today)}${n > 1 ? ` · ${n} days` : ''}`;
  } else if (job.status === 'in_progress' && job.startedAt) day = `Started ${dayLabel(nyDate(job.startedAt), today)}`;
  else day = 'Not scheduled yet';
  const b = job.booking ? bookingFor(job.booking, today) : null;
  const at = b?.startsAt && Number.isFinite(Date.parse(b.startsAt)) ? b.startsAt : null;
  return {
    title: RETURN_VISIT.test(job.booking?.service ?? '') ? 'Return visit sheet' : 'Install sheet',
    subtitle: [service, town].filter(Boolean).join(', ') || null,
    day,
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
  /** This job's materials, each with the day's Load list line its tick is (all of the day's jobs). */
  lines: Array<{ line: LoadLine; day: LoadLine | null }>;
  /** A booking with no quote: the parts of its booking for that day (names only, never added up). */
  parts: Array<{ name: string; count: number }>;
}

/**
 * The truck's load for this job: its materials (the estimate's amounts, rounded up), each ticked as the
 * Load list line of the day it loads (the same tick on the phone, for all the day's jobs); or a
 * booking's parts. The ticks are for a day still to come only (a day gone by keeps none).
 */
export function jobTruckLoad(job: CrewJob, jobs: readonly CrewJob[], today: string): JobTruckLoad {
  const loads = job.status === 'scheduled' || job.status === 'in_progress';
  const date = loads ? (siteDays(job)[0] ?? null) : null;
  const day = date ? dayLoadList(jobs.some((j) => j.jobId === job.jobId) ? jobs : [...jobs, job], date) : null;
  const inDay = !!day?.jobs.some((j) => j.jobId === job.jobId);
  const lines = jobLoadList(job).map((line) => ({ line, day: (inDay && day?.lines.find((l) => l.key === line.key)) || null }));
  const parts = isBookedOnly(job) ? (date ? bookedPartsOn(job, date) : (job.booking?.parts ?? [])) : [];
  return { date, tickable: inDay && date !== null && date >= today, lines, parts };
}

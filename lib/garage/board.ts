// The garage screen's board: what the TV draws, in words, from what the database gives for it
// (lib/garage/wire.ts). Which jobs are on a day, which day of how many, and what to load come from the
// crew app's own rules (lib/jobs/loadList.ts, dates.ts), so the TV and the crews' phones agree. Pure.
//
// On the screen today: the jobs the crew app has on site today (starting or continuing), a job
// finished today, a booked install that is on no job yet, and a started job that the crew's phone has
// under "In progress" on none of its days: started today, or before its first day (started early, or
// moved later since), or with no day left (nobody has completed it): it stays, marked with when it
// started. Between two of its days nobody is on site, so then it is not there. Not a job whose day passed and that
// nobody started: the crew app keeps it under its old day too.
import { addDays, formatYmd, nyDate, daysBetween } from '@/lib/jobs/dates';
import { dayLoadList, dayOfJob, dayText, jobDays, otherAddress, qtyText, siteDays, type LoadSourceJob } from '@/lib/jobs/loadList';
import { withoutPrices, PRODUCT_LABELS, PRODUCT_UNITS } from '@/lib/jobs/crew';
import { isCatchAllPart } from '@/lib/jobs/crewPrices';
import { parseCrewPart } from '@/lib/appointments/plan';
import { BUSINESS_TIME_ZONE, formatTime, JOB_TYPE_LABELS, num } from '@/lib/format';
import { PRODUCTS, type ProductCode, type ProductUnit } from '@/lib/pricing';
import type { GarageData, GarageJob } from './wire';
import { tickerRound, type TickerItem } from './ticker';

export type CardStatus = 'scheduled' | 'in_progress' | 'done';
export const STATUS_WORDS: Record<CardStatus, string> = { scheduled: 'Scheduled', in_progress: 'In progress', done: 'Done' };

export interface GarageCard {
  key: string;
  status: CardStatus;
  /** "Crew A", "Crew A + Crew B", or null with none yet. */
  crew: string | null;
  /** The customer's last name; the street with names off; "Install" with neither. */
  title: string;
  /** Street and town, whatever of them there is and the title does not already say. */
  place: string | null;
  /** "8:30 AM" or the arrival window "8–10 AM"; null when it is not this day's to say, or not set. */
  time: string | null;
  /** "Day 2 of 3". */
  day: string | null;
  work: string;
  /** "Started 8:05 AM", "Finished 1:40 PM", "Started Tue, Dec 22". */
  note: string | null;
}

export interface GarageBoard {
  /** The server's clock (ISO), so a TV with a wrong clock still shows the right time and day. */
  now: string;
  build: string;
  day: string;
  /** "Thursday, December 24". */
  dateText: string;
  cards: GarageCard[];
  done: number;
  /** Tomorrow's jobs, or the next day's that has any (within two weeks); place and work only when a card draws them. */
  next: { day: string; label: string; tomorrow: boolean; cards: GarageCard[] } | null;
  load: { lines: Array<{ name: string; qty: string }>; signedOnly: boolean } | null;
  week: { installs: number; done: number };
  ticker: TickerItem[];
  /** What the owner lets show ("name street"): when it changes, the ticker begins again at once. */
  shown: string;
}

export const NEXT_WITHIN_DAYS = 14;
/** On a day with no jobs, how many of the next day's are drawn as whole cards. */
export const NEXT_CARDS = 6;
export const NEWS_MS = 90 * 60_000;
export const WORK_PARTS = 3;

const longDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
/** "Thursday, December 24" for a YYYY-MM-DD day. */
export const longDay = (ymd: string) => longDate.format(new Date(`${ymd}T00:00:00Z`));
/** "Thursday". */
export const weekday = (ymd: string) => longDay(ymd).split(',')[0]!;

/** Words from the booking system, once more through the crew app's price stripper. */
const words = (t: string | null) => (t === null ? '' : withoutPrices(t).replace(/\s+/g, ' ').trim());

/** The Monday of the week `ymd` is in. */
export function mondayOf(ymd: string): string {
  return addDays(ymd, -((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** The job as the crew app's day rules read it: its days, its place each day, and its materials. */
function toSource(j: GarageJob): LoadSourceJob {
  const perBooking = j.visits.map((v) => ({
    days: v.days,
    startsAt: v.starts_at,
    durationMinutes: null,
    durationText: null,
    timeframe: v.timeframe,
    service: '',
    parts: v.parts.map(parseCrewPart),
    notes: null,
    flashMessage: null,
    customFields: [],
    address: v.street,
  }));
  return {
    jobId: j.key,
    status: j.status,
    scheduledStart: j.scheduled_start,
    scheduledDays: j.scheduled_days,
    address: { street: j.street ?? '', city: j.town ?? '', zip: '', lat: null, lng: null },
    customer: { name: j.last_name ?? '', phone: null },
    areas: j.materials.length
      ? [
          {
            areaId: j.key,
            name: '',
            jobType: 'attic',
            sqft: 0,
            accessLevel: 'easy',
            removalNeeded: false,
            prepNotes: null,
            hazards: [],
            hazardDisposition: null,
            scope: j.materials
              .filter((m) => isProduct(m.product))
              .map((m) => ({
                product: m.product as ProductCode,
                kind: 'material' as const,
                description: words(m.name) || PRODUCT_LABELS[m.product as ProductCode],
                qty: m.qty,
                unit: PRODUCT_UNITS.includes(m.unit as ProductUnit) ? (m.unit as ProductUnit) : null,
                hours: null,
              })),
          } as LoadSourceJob['areas'][number],
        ]
      : [],
    booking: j.booked
      ? {
          appointmentIds: [],
          days: [...new Set(j.visits.flatMap((v) => v.days))].sort(),
          startsAt: null,
          durationMinutes: null,
          durationText: null,
          timeframe: null,
          service: '',
          parts: [],
          notes: null,
          flashMessage: null,
          customFields: [],
          flag: null,
          perBooking,
        }
      : null,
  };
}

const isProduct = (p: string): p is ProductCode => (PRODUCTS as readonly string[]).includes(p);

const TIME = String.raw`(\d{1,2})(?::([0-5]\d))?\s*(?:([ap])\.?m?\.?)?`;
const WINDOW = new RegExp(`^${TIME}\\s*(?:-|–|—|to|until)\\s*${TIME}$`, 'i');
const ONE_TIME = new RegExp(`^${TIME}$`, 'i');
const onClock = (h: string) => Number(h) >= 1 && Number(h) <= 12;

/**
 * An arrival window short enough to read across a garage: "8:00 AM - 10:00 AM" is "8–10 AM". The field is
 * typed by hand, so whatever is not a window, a time or a part of the day is null (the start time shows).
 */
export function windowText(timeframe: string | null): string | null {
  const t = words(timeframe);
  const half = (h: string | undefined) => (h ? ` ${h.toUpperCase()}M` : '');
  const m = WINDOW.exec(t);
  if (m && onClock(m[1]!) && onClock(m[4]!)) {
    const [a, b] = [half(m[3]), half(m[6])];
    const minutes = (min: string | undefined) => (min && (min !== '00' || !(a || b)) ? `:${min}` : '');
    return `${Number(m[1])}${minutes(m[2])}${a === b ? '' : a}–${Number(m[4])}${minutes(m[5])}${b}`;
  }
  const one = ONE_TIME.exec(t);
  if (one && onClock(one[1]!) && (one[2] || one[3])) return `${Number(one[1])}:${one[2] ?? '00'}${half(one[3])}`;
  return /^(morning|afternoon|evening|all day)$/i.test(t) ? t[0]!.toUpperCase() + t.slice(1).toLowerCase() : null;
}

/** What kind of work, in plain words, never what somebody typed about it. */
export function workText(j: GarageJob, day: string): string {
  if (j.job_types.length) {
    const types = [...new Set(j.job_types.map((t) => JOB_TYPE_LABELS[t as keyof typeof JOB_TYPE_LABELS]).filter(Boolean))];
    const products = [...new Set(j.products.filter(isProduct).map((p) => PRODUCT_LABELS[p]))];
    const said = [types.join(' + '), listed(products)].filter(Boolean).join(': ');
    if (said) return said;
  }
  const clean = (parts: readonly string[]) => [...new Set(parts.map(words).filter((p) => p && !isCatchAllPart(p)))];
  const sold = clean(j.work);
  // "Residential Retrofit" heads most tickets: said only when it is all there is.
  const real = sold.filter((p) => !/\bretrofit$/i.test(p));
  if (sold.length) return listed(real.length ? real : sold);
  const visit = j.visits.find((v) => v.days.includes(day)) ?? j.visits[0];
  return listed(clean((visit?.parts ?? []).map((p) => parseCrewPart(p).name))) || 'Insulation work';
}

const listed = (parts: readonly string[]) =>
  parts.slice(0, WORK_PARTS).join(', ') + (parts.length > WORK_PARTS ? ` +${parts.length - WORK_PARTS} more` : '');

const crewsText = (crews: ReadonlyArray<string | null>) => [...new Set(crews.map(words).filter(Boolean))].sort().join(' + ') || null;

interface OnDay {
  job: GarageJob;
  source: LoadSourceJob;
}

const instant = (v: string | null) => {
  const at = v === null ? NaN : Date.parse(v);
  return Number.isFinite(at) ? at : null;
};

function toCard({ job: j, source }: OnDay, day: string, today: string): GarageCard & { sortTime: number } {
  const status: CardStatus = j.status === 'completed' ? 'done' : j.status;
  const visits = j.visits.filter((v) => v.days.includes(day)).sort((a, b) => (a.starts_at ?? '').localeCompare(b.starts_at ?? ''));
  const elsewhere = visits.find((v) => otherAddress(j.street ?? '', { address: v.street }) !== null);
  const street = words(elsewhere?.street ?? j.street);
  const town = words(elsewhere?.town ?? j.town);
  const name = words(j.last_name);
  const starting = visits.find((v) => [...v.days].sort()[0] === day);
  const startsAt = instant(starting?.starts_at ?? null);
  const place = [name ? street : '', town].filter(Boolean).join(', ');
  const on = dayOfJob(source, day);
  const startedDay = j.started_at ? nyDate(j.started_at) : null;
  const note =
    status === 'done'
      ? j.completed_at
        ? `Finished ${formatTime(j.completed_at)}`
        : null
      : status === 'in_progress' && j.started_at && startedDay && day === today
        ? startedDay === today
          ? `Started ${formatTime(j.started_at)}`
          : on === null
            ? `Started ${formatYmd(startedDay, today)}`
            : null
        : null;
  return {
    key: j.key,
    status,
    crew: crewsText(visits.map((v) => v.crew)) ?? crewsText([j.crew]),
    title: name || street || 'Install',
    place: place || null,
    time: windowText(starting?.timeframe ?? null) ?? (startsAt !== null ? formatTime(new Date(startsAt)) : null),
    day: on === null ? null : dayText({ day: on, days: jobDays(source) }),
    work: workText(j, day),
    note,
    sortTime: startsAt ?? Number.MAX_SAFE_INTEGER,
  };
}

const RANK: Record<CardStatus, number> = { in_progress: 0, scheduled: 1, done: 2 };
type Sorted = GarageCard & { sortTime?: number };
const inOrder = (cards: Sorted[]): GarageCard[] =>
  cards
    .sort((a, b) => RANK[a.status] - RANK[b.status] || a.sortTime! - b.sortTime! || Number(!a.crew) - Number(!b.crew) || (a.crew ?? '').localeCompare(b.crew ?? '') || a.key.localeCompare(b.key))
    .map((c) => {
      const card = { ...c };
      delete card.sortTime;
      return card;
    });

/** The jobs the screen shows on `today` (see the top of this file). */
export function jobsToday<T extends OnDay>(all: readonly T[], today: string): T[] {
  const load = dayLoadList(all.map((x) => x.source), today);
  const onSite = new Set([...load.jobs, ...load.continuing].map((x) => x.jobId));
  return all.filter(({ job, source }) => {
    if (job.status === 'completed') return job.completed_at !== null && nyDate(job.completed_at) === today;
    if (onSite.has(job.key)) return true;
    if (job.status !== 'in_progress') return false;
    const days = siteDays(source);
    return !days.some((d) => d >= today) || days.every((d) => d > today) || (job.started_at !== null && nyDate(job.started_at) === today);
  });
}

/** The jobs still to do on a later day. */
function jobsOn<T extends OnDay>(all: readonly T[], day: string): T[] {
  const load = dayLoadList(all.map((x) => x.source), day);
  const onSite = new Set([...load.jobs, ...load.continuing].map((x) => x.jobId));
  return all.filter((x) => onSite.has(x.job.key));
}

/** Monday to Sunday: each job once, done or not, by its days and by when it was started or finished. */
export function weekCount(all: readonly OnDay[], today: string): { installs: number; done: number } {
  const from = mondayOf(today);
  const inWeek = (d: string) => daysBetween(from, d) >= 0 && daysBetween(from, d) < 7;
  const mine = all.filter(({ job, source }) => {
    const at = job.status === 'completed' ? job.completed_at : job.status === 'in_progress' ? job.started_at : null;
    return siteDays(source).some(inWeek) || (at !== null && inWeek(nyDate(at)));
  });
  return { installs: mine.length, done: mine.filter((x) => x.job.status === 'completed').length };
}

/** How the ticker names a job: "Sample", else "the Testville install". */
const called = (c: GarageCard, town: string) => (c.title !== 'Install' ? c.title : town ? `the ${town} install` : 'an install');

function tickerItems(today: OnDay[], cards: GarageCard[], next: GarageBoard['next'], week: GarageBoard['week'], messages: readonly string[], now: Date): TickerItem[] {
  const town = new Map(today.map((x) => [x.job.key, words(x.job.town)]));
  const news = today
    .flatMap(({ job: j }) => {
      const at = instant(j.status === 'completed' ? j.completed_at : j.status === 'in_progress' ? j.started_at : null);
      return at !== null && now.getTime() - at >= 0 && now.getTime() - at < NEWS_MS ? [{ j, at }] : [];
    })
    .sort((a, b) => b.at - a.at)
    .map(({ j, at }): TickerItem => {
      const card = cards.find((c) => c.key === j.key)!;
      const did = j.status === 'completed' ? 'finished' : 'started';
      const what = called(card, town.get(j.key) ?? '');
      const text = card.crew ? `${card.crew} ${did} ${what} at ${formatTime(new Date(at))}` : `${what[0]!.toUpperCase()}${what.slice(1)} ${did} at ${formatTime(new Date(at))}`;
      return { id: `news:${j.key}:${did}`, kind: 'news', text, status: card.status };
    });
  const jobs = cards.map((c): TickerItem => {
    const where = town.get(c.key);
    const what = c.title === 'Install' ? where || c.crew || 'Install' : [c.title, where].filter(Boolean).join(', ');
    return { id: `job:${c.key}:${c.status}:${c.time ?? ''}`, kind: 'job', status: c.status, text: `${what}: ${STATUS_WORDS[c.status]}${c.status === 'scheduled' && c.time ? `, ${c.time}` : ''}` };
  });
  const rest: TickerItem[] = [];
  if (next) {
    const first = next.cards.find((c) => c.time) ?? next.cards[0]!;
    const where = [first.crew, first.title !== 'Install' ? first.title : null].filter(Boolean).join(', ');
    rest.push({ id: `next:${next.day}:${first.key}:${first.time ?? ''}`, kind: 'next', text: `${next.tomorrow ? 'Tomorrow' : next.label}: first start ${[first.time, where].filter(Boolean).join(', ') || 'not timed yet'}` });
  }
  if (week.installs) {
    rest.push({ id: `week:${week.installs}:${week.done}`, kind: 'week', text: `This week: ${num(week.installs)} install${week.installs === 1 ? '' : 's'}, ${num(week.done)} done` });
  }
  const said = messages.map((m, i): TickerItem => ({ id: `message:${i}:${m}`, kind: 'message', text: m }));
  return tickerRound([...news, ...jobs, ...rest], said);
}

export function buildBoard(data: GarageData, now: Date, build: string): GarageBoard {
  const today = nyDate(now);
  const all: OnDay[] = data.jobs.map((job) => ({ job, source: toSource(job) }));
  const mine = jobsToday(all, today);
  const cards = inOrder(mine.map((x) => toCard(x, today, today)));

  let next: GarageBoard['next'] = null;
  for (let i = 1; i <= NEXT_WITHIN_DAYS && !next; i++) {
    const day = addDays(today, i);
    const on = jobsOn(all, day);
    // A job started today and on site again that day is still to come: "In progress" is today's word.
    if (on.length) next = { day, tomorrow: i === 1, label: i === 1 ? 'Tomorrow' : longDay(day), cards: inOrder(on.map((x) => ({ ...toCard(x, day, today), status: 'scheduled' as const }))) };
  }
  // The page gets only what it draws: the next day's streets and work on whole cards only.
  if (next) next.cards = next.cards.map((c, i) => (cards.length === 0 && i < NEXT_CARDS ? c : { ...c, place: null, work: '' }));

  const loading = dayLoadList(all.map((x) => x.source), today);
  const load = loading.lines.length
    ? {
        lines: loading.lines.map((l) => ({ name: l.name, qty: l.qty === null ? 'Ask the office' : qtyText({ qty: l.qty, unit: l.unit }) + (l.plusUnknown ? ' +' : '') })),
        signedOnly: loading.jobs.some((j) => all.find((x) => x.job.key === j.jobId)?.job.kind !== 'signed'),
      }
    : null;
  const week = weekCount(all, today);
  return {
    now: now.toISOString(),
    build,
    day: today,
    dateText: longDay(today),
    cards,
    done: cards.filter((c) => c.status === 'done').length,
    next,
    load,
    week,
    ticker: tickerItems(mine, cards, next, week, data.messages.map(words).filter(Boolean), now),
    shown: [data.show.last_name ? 'name' : '', data.show.street ? 'street' : ''].filter(Boolean).join(' '),
  };
}

/** The clock on the wall, whatever the TV's own time zone: "2:15" and "PM". */
export function clockText(at: Date): { time: string; half: string } {
  const [time = '', half = ''] = new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_TIME_ZONE, hour: 'numeric', minute: '2-digit' }).format(at).split(/\s/);
  return { time, half };
}

/** What two boards must share for the picture to stay as it is: everything but the time of the answer. */
export const boardFingerprint = (b: GarageBoard) => JSON.stringify({ ...b, now: '' });

/** How many cards a page holds. */
export const CARDS_PER_PAGE = 6;
export const PAGE_MS = 12_000;
export function pageCount(cards: number, perPage = CARDS_PER_PAGE): number {
  return Math.max(1, Math.ceil(cards / perPage));
}

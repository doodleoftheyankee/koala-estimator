'use client';
// The field tech sheet: the crew's job screen, as the owner approved it (Dec 2026). Top to bottom on a
// phone: the band (the Koala Insulation logo, "Install sheet", the service and the town, the day and
// the arrival time, the house drawing with a numbered marker on each spot of the work and its legend),
// then Start or Complete (JobDetail's), the Job card (when, where, the customer, the notes for the crew,
// "Ask on arrival"), what the booking says, Price and rebates (the customer's prices, as the crew saw
// them before: SoldPrices.tsx), Load the truck (this job's materials, each ticked as the day's Load list
// line), the Work order (each line numbered like the drawing, with its words, how much and, where the
// crew sees it, its price, and a "done" box kept on the phone), Safety (spray foam, the blower door, the
// hazards), then the blower door test and the actuals. From 1024 px the work order sits beside the job.
// Everything comes from the phone's copy of the job (lib/jobs/techSheet.ts), so it opens with no signal.
// Never Koala's own costs, margins or crew pay: the phone never has them.
import { useState, type ReactNode } from 'react';
import type { CrewJob } from '@/lib/jobs/crew';
import { mapsUrl, telUrl } from '@/lib/jobs/crew';
import { hasSoldScope } from '@/lib/jobs/crewPrices';
import { dayLabel, formatNyDateTime } from '@/lib/jobs/dates';
import { changedText, isTicked, notesOf, PLUS_UNKNOWN, qtyText, tickedBefore, type EquipmentLine, type LoadLine, type Ticks } from '@/lib/jobs/loadList';
import {
  askOnArrival,
  isWorkDone,
  jobTruckLoad,
  safetyRules,
  sheetHeader,
  spotMarkers,
  workOrder,
  workProgress,
  type JobTruckLoad,
  type SafetyRules,
  type SheetArea,
  type SheetHeader,
  type WorkGroup,
  type WorkItem,
  type WorkTicks,
} from '@/lib/jobs/techSheet';
import { SPOT_LABELS } from '@/lib/jobs/workSpots';
import { formatMoney } from '@/lib/format';
import { buttonClass, Check, cx, HardHat, Icon, MapPin, Phone, SignLabel, Tag, TriangleAlert, Truck, Wind } from '@/components/daymark';
import { PartCount } from './CrewAppointments';
import { CrewNotesBlock, hasNotes } from './CrewNotes';
import { HouseDrawing } from './HouseDrawing';
import { CheckRow } from './LoadList';
import { SignedPriceCard, SoldScopeCard } from './SoldPrices';

/** The Koala Insulation logo (public/brand/koala-logo.png): replace that one file to change it everywhere. */
export const LOGO_SRC = '/brand/koala-logo.png';

export function TechSheetView({
  job,
  jobs,
  today,
  ticks,
  dayTicks,
  equipment,
  blowerDoorTest,
  onToggleWork,
  onToggleLoad,
  actions,
  bookingCard,
  after,
}: {
  /** The job as the sheet reads it (lib/jobs/techSheet.ts sheetJob). */
  job: CrewJob;
  /** Every job of the person on the phone (the day's Load list lines are summed over them). */
  jobs: readonly CrewJob[];
  today: string;
  ticks: WorkTicks;
  /** The Load list's ticks of the day the job loads. */
  dayTicks: Ticks;
  /** What else goes on the truck that day (the owner's always-bring list, the blower door kit). */
  equipment: readonly EquipmentLine[];
  /** A blower door test is on the job (a reading saved, on the server or on this phone). */
  blowerDoorTest: boolean;
  onToggleWork: (key: string) => void;
  onToggleLoad: (line: LoadLine | EquipmentLine) => void;
  /** Start, Complete and what they said (JobDetail). */
  actions?: ReactNode;
  /** What the booking says (JobDetail). */
  bookingCard?: ReactNode;
  /** The blower door test and the actuals (JobDetail). */
  after?: ReactNode;
}) {
  const [hot, setHot] = useState<number | null>(null);
  const groups = workOrder(job);
  const items = groups.flatMap((g) => g.items);
  const header = sheetHeader(job, today);
  const markers = spotMarkers(items);
  const load = jobTruckLoad(job, jobs, today);
  const safety = safetyRules(job, items, { blowerDoorTest });
  const priced = !!job.soldPrices?.proposals.length;
  return (
    <div data-testid="tech-sheet">
      <SheetBand header={header} items={items} markers={markers} hot={hot} />
      <div className="space-y-3 p-3 lg:grid lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:items-start lg:gap-4 lg:space-y-0 lg:p-4">
        <div className="space-y-3 lg:col-start-2 lg:row-start-1">
          {actions}
          <JobCard job={job} header={header} ask={askOnArrival(job)} />
          {bookingCard}
          {priced ? <SoldScopeCard lines={job.soldScope ?? []} prices={job.soldPrices} today={today} /> : null}
          {!priced && hasSoldScope(job) ? <PricesLater /> : null}
          {job.signedQuote ? <SignedPriceCard quote={job.signedQuote} title={priced ? 'Koala quote' : undefined} /> : null}
          <TruckCard load={load} dayTicks={dayTicks} equipment={equipment} today={today} onToggle={onToggleLoad} />
        </div>
        <div className="space-y-3 lg:col-start-1 lg:row-start-1">
          <WorkOrderCard groups={groups} ticks={ticks} onToggle={onToggleWork} onHot={setHot} />
          <SafetyCard rules={safety} />
          {after}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The band
// ---------------------------------------------------------------------------

const BAND_STYLE = { background: 'radial-gradient(120% 80% at 85% 0%, var(--band-glow) 0%, var(--band) 55%, var(--band-2) 100%)' };

/** A number in a hi-vis circle (crossed out: grey), as on the drawing. */
function NumberBadge({ n, struck = false, outline = false, size = 30 }: { n: number; struck?: boolean; outline?: boolean; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'gauge-m inline-flex shrink-0 items-center justify-center rounded-full border-solid text-[16px]',
        struck ? 'border-2 border-line-strong bg-draft-fill text-ink-3' : outline ? 'border-2 border-on-band-2 text-on-band' : 'border-2 border-hivis-edge bg-hivis text-on-hivis',
      )}
      style={{ width: size, height: size }}
    >
      {n}
    </span>
  );
}

export function SheetBand({
  header,
  items,
  markers,
  hot = null,
}: {
  header: SheetHeader;
  items: readonly WorkItem[];
  markers: ReturnType<typeof spotMarkers>;
  hot?: number | null;
}) {
  const onDrawing = new Set(markers.map((m) => m.n));
  // A spot once, with the numbers of every line on it ("1 2 Attic insulation"); a line off the drawing on its own.
  const legend: Array<{ key: string; numbers: number[]; label: string; drawn: boolean }> = [];
  for (const i of items) {
    if (i.struck) continue;
    const drawn = onDrawing.has(i.n) && i.spot !== null;
    const same = drawn ? legend.find((l) => l.drawn && l.key === `spot:${i.spot}`) : undefined;
    if (same) same.numbers.push(i.n);
    else legend.push({ key: drawn ? `spot:${i.spot}` : i.key, numbers: [i.n], label: drawn && i.spot ? SPOT_LABELS[i.spot] : i.title, drawn });
  }
  return (
    <header className="px-4 pt-5 pb-6 text-on-band lg:px-6" style={BAND_STYLE} data-testid="sheet-band">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,540px)] lg:items-start lg:gap-8">
        <div>
          <span className="inline-flex rounded-2xl bg-logo-plate px-3.5 py-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a plain file the service worker keeps for no signal (next/image would ask the server) */}
            <img src={LOGO_SRC} alt="Koala Insulation" width={78} height={56} className="block h-14 w-auto" />
          </span>
          <h1 className="mt-5 text-[34px] leading-[1.05] font-extrabold tracking-[-0.02em] text-on-band lg:text-[44px]">{header.title}</h1>
          {header.subtitle ? <p className="mt-2 text-[17px] font-medium text-on-band-2 [overflow-wrap:anywhere]">{header.subtitle}</p> : null}
          <p className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[15.5px] font-medium text-on-band-2" data-testid="sheet-when">
            <span className="font-bold text-on-band">{header.day}</span>
            {header.arrive ? (
              <span>
                Arrive <b className="font-bold text-on-band">{header.arrive}</b>
              </span>
            ) : null}
            {header.window ? (
              <span>
                Window <b className="font-bold text-on-band">{header.window}</b>
              </span>
            ) : null}
          </p>
        </div>
        {markers.length ? (
          <div className="mt-5 lg:mt-0">
            <HouseDrawing markers={markers} hot={hot} />
            <ul className="mt-3.5 flex flex-wrap gap-2" aria-label="Where the work is">
              {legend.map((l) => (
                <li key={l.key} className="flex max-w-full items-center gap-2 rounded-full bg-band-chip py-1.5 pr-3 pl-1.5 text-[15px] font-semibold text-on-band" data-legend={l.numbers.join(',')}>
                  <span className="flex shrink-0 gap-1">
                    {l.numbers.map((n) => (
                      <NumberBadge key={n} n={n} outline={!l.drawn} size={26} />
                    ))}
                  </span>
                  {l.numbers.length > 1 ? <span className="sr-only">{l.numbers.join(' and ')}: </span> : null}
                  <span className="min-w-0 [overflow-wrap:anywhere]">{l.label}</span>
                  {l.drawn ? null : <span className="sr-only">(not on the drawing)</span>}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Job
// ---------------------------------------------------------------------------

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 py-2">
      <dt className="text-[15.5px] font-semibold text-ink-2">{label}</dt>
      <dd className="text-[16px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function JobCard({ job, header, ask }: { job: CrewJob; header: SheetHeader; ask: readonly string[] }) {
  const tel = telUrl(job.customer.phone);
  const notes = notesOf(job);
  const town = [job.address.city, job.address.zip].filter((s) => s.trim()).join(' ');
  return (
    <section aria-labelledby="sheet-job-title" className="plate p-4" data-testid="sheet-job">
      <h2 id="sheet-job-title" className="text-[22px] leading-tight font-extrabold text-ink">
        Job
      </h2>
      <dl className="mt-2 divide-y divide-line border-t border-solid border-line">
        <Fact label="Arrive">
          {header.arriveDay ?? header.day}
          {header.window ? <span className="block text-[15.5px] font-semibold text-ink-2">Arrival window {header.window}</span> : null}
        </Fact>
        {job.status === 'in_progress' && job.startedAt ? <Fact label="Started">{formatNyDateTime(job.startedAt)}</Fact> : null}
        {job.status === 'completed' && job.completedAt ? <Fact label="Completed">{formatNyDateTime(job.completedAt)}</Fact> : null}
        <Fact label="Address">
          {job.address.street || 'No address on the booking'}
          {town ? <span className="block">{town}</span> : null}
        </Fact>
        {job.booking?.service ? <Fact label="Service">{job.booking.service}</Fact> : null}
        <Fact label="Customer">{job.customer.name || 'No name on the booking'}</Fact>
      </dl>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <a href={mapsUrl(job.address)} target="_blank" rel="noopener" className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
          <Icon icon={MapPin} size="s" />
          Directions
        </a>
        {tel ? (
          <a href={tel} className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')}>
            <Icon icon={Phone} size="s" />
            Call {job.customer.name.split(' ')[0] || 'customer'}
          </a>
        ) : (
          <span className="inline-flex min-h-12 items-center justify-center rounded-control px-3 text-center text-[15px] font-semibold text-ink-2 ring-1 ring-line">No phone on file</span>
        )}
      </div>
      {ask.length ? (
        <div role="note" aria-label="Ask on arrival" className="mt-3 rounded-control border-l-4 border-solid border-edge bg-hivis-wash py-2.5 pr-3 pl-3" data-testid="ask-on-arrival">
          <SignLabel tone="ink">Ask on arrival</SignLabel>
          <ul className="mt-1 space-y-1">
            {ask.map((a) => (
              <li key={a} className="text-[16.5px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">
                {a}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {/* What the estimator and the office want the crew to know. */}
      {hasNotes(notes) ? (
        <section aria-labelledby="crew-notes-title" className="mt-4">
          <h3 id="crew-notes-title" className="mb-2 text-[17px] leading-snug font-extrabold text-ink">
            Notes for the crew
          </h3>
          <CrewNotesBlock notes={notes} />
        </section>
      ) : null}
    </section>
  );
}

/** A job cached before prices came: the sheet has its work, its prices come with the next sync. */
function PricesLater() {
  return (
    <section aria-labelledby="prices-later-title" className="plate p-4">
      <h2 id="prices-later-title" className="text-[22px] leading-tight font-extrabold text-ink">
        Price and rebates
      </h2>
      <p className="mt-1 text-[15.5px] leading-snug font-medium text-ink-2">Not on this phone yet. They come with the next sync with signal.</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The truck
// ---------------------------------------------------------------------------

export function TruckCard({
  load,
  dayTicks,
  equipment,
  today,
  onToggle,
}: {
  load: JobTruckLoad;
  dayTicks: Ticks;
  equipment: readonly EquipmentLine[];
  today: string;
  onToggle: (line: LoadLine | EquipmentLine) => void;
}) {
  const day = load.date ? dayLabel(load.date, today) : null;
  // "today" and "tomorrow" read better mid-sentence; a date stays as it is.
  const dayWord = day && /^(Today|Tomorrow|Yesterday)$/.test(day) ? day.toLowerCase() : day;
  const hint = load.parts.length
    ? 'The parts the booking lists. The booking gives no amounts.'
    : load.tickable && load.date
      ? `What the estimate calculated for this job, rounded up to whole units. A tick here is the Load list's tick for ${dayWord}.`
      : load.date
        ? `Loaded on ${dayLabel(load.date, today)}, the job's first day.`
        : 'What the estimate calculated for this job, rounded up to whole units.';
  return (
    <section aria-labelledby="load-truck-title" className="plate p-4" data-testid="load-truck">
      <div className="flex items-center gap-3">
        <Icon icon={Truck} size="l" className="text-ink" />
        <h2 id="load-truck-title" className="min-w-0 flex-1 text-[22px] leading-tight font-extrabold text-ink">
          Load the truck
        </h2>
      </div>
      <p className="mt-1 text-[15.5px] leading-snug font-medium text-ink-2">{hint}</p>
      {load.lines.length ? (
        load.tickable ? (
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-control border-[length:var(--bw)] border-solid border-edge">
            {load.lines.map(({ line, day }) =>
              day ? (
                <CheckRow key={line.key} checked={isTicked(dayTicks, day)} onToggle={() => onToggle(day)}>
                  <TruckLine line={line} day={day} dayTicks={dayTicks} />
                </CheckRow>
              ) : (
                <li key={line.key} className="flex min-h-14 items-center gap-3 px-3 py-2">
                  <TruckLine line={line} day={null} dayTicks={dayTicks} />
                </li>
              ),
            )}
          </ul>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {load.lines.map(({ line }) => (
              <li key={line.key} className="flex min-h-12 items-center gap-3 py-2">
                <TruckLine line={line} day={null} dayTicks={dayTicks} />
              </li>
            ))}
          </ul>
        )
      ) : load.parts.length ? (
        <ul className="mt-2 space-y-1" aria-label="Parts">
          {load.parts.map((p, i) => (
            <li key={`${i}:${p.name}`} className="flex items-baseline gap-3 text-[16.5px] leading-snug font-bold text-ink">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
              <PartCount count={p.count} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[15.5px] font-medium text-ink-2">No materials in the signed scope.</p>
      )}
      {load.tickable && equipment.length ? (
        <div className="mt-4">
          <SignLabel as="h3">Always bring</SignLabel>
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-control border-[length:var(--bw)] border-solid border-edge">
            {equipment.map((e) => (
              <CheckRow key={e.key} checked={isTicked(dayTicks, e)} onToggle={() => onToggle(e)}>
                <span className="block text-[17px] leading-snug font-bold text-ink">{e.text}</span>
              </CheckRow>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="mt-3 text-[15px] font-medium text-ink-3">From the estimate. Check amounts on site.</p>
    </section>
  );
}

/** A material: its name and this job's amount; with the day's total when other jobs need it too. */
function TruckLine({ line, day, dayTicks }: { line: LoadLine; day: LoadLine | null; dayTicks: Ticks }) {
  const was = day ? tickedBefore(dayTicks, day) : null;
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[17px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{line.name}</span>
        {line.plusUnknown ? <span className="block text-[15px] leading-snug font-semibold text-ink-2">{PLUS_UNKNOWN}</span> : null}
        {day && (day.qty !== line.qty || day.jobIds.length > 1) ? (
          <span className="block text-[15px] leading-snug font-semibold text-ink-2">{qtyText(day)} for all of the day&rsquo;s jobs</span>
        ) : null}
        {was && day ? <span className="mt-0.5 block text-[15px] leading-snug font-bold text-warn">{changedText(was, day)}</span> : null}
      </span>
      <span className={line.qty === null ? 'max-w-[9rem] shrink-0 text-right text-[15px] leading-snug font-semibold text-ink-2' : 'gauge-m shrink-0 text-right text-[22px] text-ink'} data-testid="truck-qty">
        {qtyText({ qty: line.qty, unit: line.unit })}
      </span>
    </>
  );
}

// ---------------------------------------------------------------------------
// The work order
// ---------------------------------------------------------------------------

export function WorkOrderCard({
  groups,
  ticks,
  onToggle,
  onHot,
}: {
  groups: readonly WorkGroup[];
  ticks: WorkTicks;
  onToggle: (key: string) => void;
  onHot?: (n: number | null) => void;
}) {
  const items = groups.flatMap((g) => g.items);
  const { done, total } = workProgress(items, ticks);
  return (
    <section aria-labelledby="work-order-title" className="plate p-4" data-testid="work-order">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="work-order-title" className="text-[24px] leading-tight font-extrabold text-ink">
          Work order
        </h2>
        {total ? (
          <span className="shrink-0 text-[15px] font-bold text-ink-2" aria-live="polite" data-testid="work-progress">
            {done} of {total} done
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-[15.5px] leading-snug font-medium text-ink-2">
        {items.length ? 'Tick each item as it is done. The numbers match the drawing.' : 'No work listed for this job yet.'}
      </p>
      {groups.map((g, gi) => (
        <div key={g.area?.areaId ?? `g${gi}`} className="mt-3">
          {g.area ? <AreaHead area={g.area} /> : null}
          {g.items.length ? (
            <ol className="divide-y divide-line border-t border-solid border-line" start={g.items[0]!.n} aria-label={g.area ? `Work in the ${g.area.name}` : 'Work'}>
              {g.items.map((i) => (
                <WorkRow key={i.key} item={i} done={isWorkDone(ticks, i)} onToggle={() => onToggle(i.key)} onHot={onHot} />
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-[15.5px] font-medium text-ink-2">No installed scope listed for this area.</p>
          )}
        </div>
      ))}
    </section>
  );
}

/** An area of Koala's quote: what kind, how big, the access, its hazards, removal and prep. */
function AreaHead({ area }: { area: SheetArea }) {
  return (
    <div className="pb-2" data-area={area.areaId}>
      <h3 className="text-[18px] leading-snug font-extrabold text-ink [overflow-wrap:anywhere]">{area.name}</h3>
      <p className="text-[15.5px] font-semibold text-ink-2">
        {area.kind} · {area.size} · {area.access}
      </p>
      {area.hazards.length ? (
        <div className="mt-2 rounded-control bg-bad-fill px-3 py-2 text-[15.5px] text-ink ring-1 ring-bad" role="note">
          <p className="font-bold text-bad">Hazards: {area.hazards.join(', ')}</p>
          {area.hazardDisposition ? <p className="mt-1">{area.hazardDisposition}</p> : null}
        </div>
      ) : null}
      {area.removalNeeded ? <p className="mt-2 text-[15.5px] font-bold text-ink">Remove the existing insulation first.</p> : null}
      {area.prepNotes ? (
        <p className="mt-2 text-[15.5px] whitespace-pre-line text-ink-2">
          <span className="font-bold text-ink">Prep: </span>
          {area.prepNotes}
        </p>
      ) : null}
    </div>
  );
}

function WorkRow({ item, done, onToggle, onHot }: { item: WorkItem; done: boolean; onToggle: () => void; onHot?: (n: number | null) => void }) {
  const hotOn = () => onHot?.(item.n);
  const hotOff = () => onHot?.(null);
  return (
    <li
      className={cx('-mx-4 flex items-start gap-3 px-4 py-3.5 transition-colors duration-[var(--t-quick)]', done && 'bg-hivis-wash')}
      data-n={item.n}
      data-spot={item.spot ?? ''}
      data-kind={item.kind}
      data-struck={item.struck ? 'true' : undefined}
      data-done={done ? 'true' : undefined}
      onPointerEnter={hotOn}
      onPointerLeave={hotOff}
      onFocus={hotOn}
      onBlur={hotOff}
    >
      <NumberBadge n={item.n} struck={item.struck} />
      <div className="min-w-0 flex-1">
        <h4 className={cx('text-[18px] leading-snug font-extrabold [overflow-wrap:anywhere]', item.struck ? 'text-ink-3 line-through' : 'text-ink')}>{item.title}</h4>
        {item.words ? <p className={cx('mt-1 text-[15.5px] leading-snug font-medium [overflow-wrap:anywhere]', item.struck ? 'text-ink-3 line-through' : 'text-ink-2')}>{item.words}</p> : null}
        {item.chips.length || item.price !== null ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {item.chips.map((c) => (
              <span key={c} className="rounded-full bg-hivis-wash px-2.5 py-0.5 text-[15px] font-bold text-ink" data-chip="qty">
                {c}
              </span>
            ))}
            {item.price !== null ? (
              <span
                className={cx(
                  'rounded-full border border-solid border-line-strong bg-surface px-2.5 py-0.5 text-[15px] font-bold tabular-nums',
                  item.struck ? 'text-ink-3 line-through' : item.price < 0 ? 'text-save' : 'text-ink',
                )}
                data-chip="price"
              >
                {formatMoney(item.price)}
              </span>
            ) : null}
          </div>
        ) : null}
        {item.struck ? (
          <span className="mt-2 flex">
            <Tag tone="bad" wrap>
              Taken off by a change order
            </Tag>
          </span>
        ) : null}
      </div>
      {item.struck ? null : (
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={`Done: ${item.n}. ${item.title}`}
          onClick={onToggle}
          className="-my-1 flex h-14 w-14 shrink-0 items-center justify-center rounded-control focus-visible:-outline-offset-[5px]"
        >
          <span
            aria-hidden="true"
            className={cx(
              'flex h-8 w-8 items-center justify-center rounded-[7px] border-[length:var(--bw)] border-solid',
              done ? 'border-hivis-edge bg-hivis text-on-hivis' : 'border-edge bg-surface',
            )}
          >
            {done ? <Icon icon={Check} size="s" /> : null}
          </span>
        </button>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------

export const SPRAY_FOAM_RULE = 'Everyone and pets out during the foam work and for 24 hours after.';
export const BLOWER_DOOR_ASSISTED = 'The air sealing is blower door assisted. Take readings before and after.';
export const BLOWER_DOOR_TEST = 'A blower door test is on this job. Take readings before and after.';

export function SafetyCard({ rules }: { rules: SafetyRules }) {
  if (!rules.sprayFoam && !rules.blowerDoor && !rules.hazards.length) return null;
  return (
    <section aria-labelledby="safety-title" className="plate p-4" data-testid="safety">
      <h2 id="safety-title" className="text-[24px] leading-tight font-extrabold text-ink">
        Safety
      </h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {rules.sprayFoam ? (
          <Rule icon={HardHat} title="Spray foam" rule="spray-foam">
            {SPRAY_FOAM_RULE}
          </Rule>
        ) : null}
        {rules.blowerDoor ? (
          <Rule icon={Wind} title="Blower door" rule="blower-door">
            {rules.blowerDoor === 'assisted' ? BLOWER_DOOR_ASSISTED : BLOWER_DOOR_TEST}
          </Rule>
        ) : null}
        {rules.hazards.map((h) => (
          <Rule key={h.area} icon={TriangleAlert} title={`Hazards: ${h.area}`} rule="hazard" bad>
            {h.hazards.join(', ')}
            {h.disposition ? <span className="mt-1 block text-ink-2">{h.disposition}</span> : null}
          </Rule>
        ))}
      </div>
    </section>
  );
}

function Rule({ icon, title, rule, bad = false, children }: { icon: typeof Wind; title: string; rule: string; bad?: boolean; children: ReactNode }) {
  return (
    <div className={cx('rounded-control border-[length:var(--bw)] border-solid p-3', bad ? 'border-bad bg-bad-fill' : 'border-line')} data-rule={rule}>
      <p className={cx('flex items-center gap-2 text-[17px] font-extrabold', bad ? 'text-bad' : 'text-ink')}>
        <Icon icon={icon} size="s" />
        {title}
      </p>
      <p className="mt-1 text-[16px] leading-snug font-semibold text-ink [overflow-wrap:anywhere]">{children}</p>
    </div>
  );
}


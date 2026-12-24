import type { Metadata } from 'next';
import Link from 'next/link';
import { Banner, ButtonLink, CalendarCheck, EmptyState, Hammer, SectionHead, Smartphone, StatusBadge, Tag, TriangleAlert } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { FilterChips, KpiStrip, ROW_LINK, TABLE, type KpiItem } from '@/components/office';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { formatDateTime, formatMoney, formatShortDateTime, num, plural } from '@/lib/format';
import { dayLabel, formatYmd, nyDate } from '@/lib/jobs/dates';
import { signedOption } from '@/lib/jobs/office';
import { BOOKED_TAG } from '@/lib/jobs/booked';
import type { BookingFlag } from '@/lib/jobs/crew';
import { parseShowAll, type HistoryGroup } from '@/lib/jobs/officeList';
import {
  actualsLine,
  byStage,
  historyGroupOf,
  JOB_STAGES,
  jobKpis,
  jobsHref,
  jobStage,
  OPEN_STAGES,
  parseStage,
  sortByCompletion,
  stageBadge,
  STAGE_HINTS,
  STAGE_LABELS,
  type JobMoneyGroup,
  type JobStage,
  type OpenStage,
} from '@/lib/office/jobs';
import { loadJobsSold, loadRebatePayer, type JobSoldSummary } from '@/lib/proposals/data';
import { sentenceStart } from '@/lib/proposals/rebates';
import { loadJobList, loadWaiting, type JobListItem } from './data';
import { WaitingSection } from './Waiting';

export const metadata: Metadata = { title: 'Jobs' };

interface Row {
  id: string;
  stage: JobStage;
  customer: string;
  address: string;
  /** The signed option's name, or a booked job's service. */
  work: string;
  price: number | null;
  /** Booked in ServiceMinder. */
  booked: boolean;
  /** No quote signed in Koala yet. */
  noQuote: boolean;
  /** Its price is what the customer accepted in ServiceMinder (no quote in Koala). */
  soldInServiceMinder: boolean;
  /**
   * Sold in ServiceMinder: the rebates the rebate program pays the business for it, on top of the
   * customer's price (lib/proposals/rebates.ts); below zero when a change order on this job takes
   * back a rebate counted on the customer's other job. Null when it pays nothing, or when the price
   * is only the part Koala knows: the row adds nothing.
   */
  programPays: number | null;
  /**
   * The sales tax in a ServiceMinder price (what the customer pays has it; signed work does not).
   * Below zero on the job of a change order that takes taxed work off (tax given back). Null with none.
   */
  salesTax: number | null;
  /** The ServiceMinder price is only the part Koala knows ("Part only"): the figures count that part, as before, and no rebate. */
  partOnly: boolean;
  /** What the rebate program pays could not be read: the figures count the customer's price, and the page says so. */
  revenueUnread: boolean;
  /**
   * What the program pays depends on a proposal whose lines Koala has not (a change order here may take
   * its rebate back): the row says the revenue is not known, the figures count the customer's price.
   */
  revenueWaits: boolean;
  /** Sold in ServiceMinder, its total still being read (no quote in Koala). */
  totalBeingRead: boolean;
  /** ServiceMinder names no proposal for this job and the customer has accepted ones: the office chooses on the job. */
  proposalToChoose: boolean;
  /**
   * Sold in ServiceMinder, its proposals counted on the customer's other job (counted once): that
   * job's first day ("Sun, Dec 13"). Never "No quote yet", and not a job without a price.
   */
  countedOn: string | null;
  /** Its price is counted on another row (countedOn): not missing from the figures. */
  pricedElsewhere: boolean;
  /** A proposal ServiceMinder says the job was booked from, that it refused to send. */
  refusedProposal: number | null;
  /**
   * A proposal counted on the job whose lines ServiceMinder refused to send (Koala asks again once a
   * day): the price is the part Koala knows ("Part only"), or "Total not known".
   */
  linesRefused: number | null;
  /**
   * No update reads ServiceMinder (disconnected, automatic updates off) and a proposal named on the
   * job was never read: "Total not known", never "being read".
   */
  totalNotKnown: boolean;
  /**
   * The office chose a proposal for this job that ServiceMinder's own record says the customer's other
   * install was booked from: that proposal and that job's first day ("Wed, Dec 30"; null when that
   * install is no longer booked). Its record wins (not counted here); the office settles it on the job
   * (Remove).
   */
  proposalElsewhere: { proposal: number; day: string | null } | null;
  bookingFlag: BookingFlag | null;
  /** "Tomorrow · 2.5 days", or null with no start date. */
  when: string | null;
  crew: string | null;
  /** For finished jobs: how many actuals rows are checked, and when the crew finished. */
  actuals: string | null;
  completedAt: string | null;
}

function toRow(j: JobListItem, today: string, sold: JobSoldSummary | undefined): Row {
  const option = signedOption({ document: { options: j.docOptions } }, j.signedTier, j.signedPrice);
  const stage = jobStage(j);
  const finished = stage === 'needs_check' || stage === 'verified';
  // A booked job with no quote in Koala: what its ServiceMinder proposals were sold for (each counted once).
  const smPrice = !option && j.noQuote && sold?.total != null ? sold.total : null;
  const countedOn = !option && j.noQuote && smPrice === null && !sold?.reading && sold?.countedOn ? sold.countedOn : null;
  return {
    id: j.id,
    stage,
    customer: j.customer,
    address: j.address,
    work: option ? option.label : j.noQuote ? (sold?.title ?? j.service ?? 'Install') : 'Signed option unknown',
    price: option?.price ?? smPrice,
    booked: j.booked,
    noQuote: j.noQuote,
    soldInServiceMinder: smPrice !== null,
    // Never beside a price that is only the part Koala knows: that job's revenue is not known (its page
    // says so), so the row and the figures add no rebate to the part of the price they show.
    programPays: smPrice !== null && !sold?.money.partOnly && (sold?.money.programPays ?? 0) !== 0 ? (sold?.money.programPays ?? null) : null,
    // Any tax the database took out of the job's revenue, above or below zero, so the figures are the
    // sum of the revenues the job pages show.
    salesTax: smPrice !== null && (sold?.money.salesTax ?? 0) !== 0 ? (sold?.money.salesTax ?? null) : null,
    partOnly: smPrice !== null && !!sold?.money.partOnly,
    revenueUnread: smPrice !== null && !!sold?.revenueUnread,
    revenueWaits: smPrice !== null && sold?.money.waitsFor !== undefined,
    totalBeingRead: !option && j.noQuote && !!sold?.reading,
    proposalToChoose: j.noQuote && !!sold?.toChoose,
    countedOn: countedOn ? (countedOn.day ? formatYmd(countedOn.day, today) : 'another day') : null,
    pricedElsewhere: countedOn !== null,
    refusedProposal: j.noQuote ? (sold?.refused ?? null) : null,
    linesRefused: !option && j.noQuote ? (sold?.linesRefused ?? null) : null,
    totalNotKnown: !option && j.noQuote && smPrice === null && !sold?.reading && sold?.notRead != null,
    proposalElsewhere:
      j.noQuote && sold?.overruled
        ? { proposal: sold.overruled.proposal, day: sold.overruled.jobId ? (sold.overruled.day ? formatYmd(sold.overruled.day, today) : 'another day') : null }
        : null,
    bookingFlag: j.bookingFlag,
    when: j.scheduledStart
      ? `${dayLabel(j.scheduledStart, today)}${j.scheduledDays ? ` · ${num(j.scheduledDays, 1)} ${j.scheduledDays === 1 ? 'day' : 'days'}` : ''}`
      : null,
    crew: j.crew,
    actuals: finished ? actualsLine(j) : null,
    completedAt: j.completedAt,
  };
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ all?: string | string[]; stage?: string | string[] }> }) {
  await requireRole('owner', 'office');
  const db = await createClient();
  const sp = await searchParams;
  const showAll = parseShowAll(sp.all);
  const stage = parseStage(sp.stage);
  const [{ jobs, partial, error }, waiting] = await Promise.all([loadJobList(db, showAll), loadWaiting(db)]);
  const sm = waiting.followsServiceMinder;
  const today = nyDate(new Date());
  // What each booked job with no quote in Koala was sold for in ServiceMinder (lib/proposals).
  const [sold, payer] = await Promise.all([
    loadJobsSold(
      db,
      jobs.filter((j) => j.booked && j.noQuote).map((j) => j.id),
    ),
    // Who pays the rebates, as the owner named them (Admin > Rebate programs).
    loadRebatePayer(db),
  ]);
  const rows = jobs.map((j) => toRow(j, today, sold.get(j.id)));
  const groups = byStage(rows);
  groups.needs_check = sortByCompletion(groups.needs_check);
  groups.verified = sortByCompletion(groups.verified);
  const kpis = jobKpis(rows);
  // Any ServiceMinder sale on the list (a price, one being read, one to choose, ...): before Koala
  // read a proposal (ServiceMinder not connected yet) the figures say what they said before.
  const smSales = rows.some(
    (r) =>
      r.soldInServiceMinder ||
      r.totalBeingRead ||
      r.proposalToChoose ||
      r.pricedElsewhere ||
      r.refusedProposal !== null ||
      r.linesRefused !== null ||
      r.totalNotKnown ||
      r.proposalElsewhere !== null,
  );
  // What the note under the figures says of the open jobs sold in ServiceMinder, each only when it is so:
  // the rebate program pays the business for one (or takes a rebate back); a price carries sales tax
  // (left out of signed work); a price is only the part Koala knows (the figures count that part, as
  // they always have, and add no rebate to it); what the program pays could not be read (the figures
  // count what the customers pay).
  const open = rows.filter((r) => (OPEN_STAGES as readonly string[]).includes(r.stage) && r.soldInServiceMinder);
  const programPays = open.some((r) => r.programPays !== null);
  const taxLeftOut = open.some((r) => r.salesTax !== null) ? ', with sales tax left out' : '';
  const partOnlyNote = open.some((r) => r.partOnly)
    ? ` A job marked Part only counts only the part of its price Koala knows so far${programPays ? ', with no rebate added' : ''}: its revenue is not known until ServiceMinder sends the rest.`
    : '';
  const unreadNote = open.some((r) => r.revenueUnread)
    ? ` Koala could not read what ${payer} pays for the jobs booked in ServiceMinder just now, so these figures count only what their customers pay.`
    : '';
  const waitsNote = open.some((r) => r.revenueWaits)
    ? ` A job marked Revenue not known yet counts only what its customer pays: a change order on it may take a rebate back, and Koala does not have the lines of the proposal it changes yet.`
    : '';
  const shown = (stage ? [stage] : JOB_STAGES).filter((s) => groups[s].length > 0);
  const openCount = OPEN_STAGES.reduce((n, s) => n + kpis[s].count, 0);

  return (
    <main className="@container mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-6">
      <PageHeader
        title="Jobs"
        description={
          sm
            ? 'Each install booked in ServiceMinder is a job: its date and crew come from ServiceMinder. A quote signed in Koala waits below until it is on its booked job. Check the crew’s numbers when they finish.'
            : 'A job starts when a customer signs. Give it a start date and a crew, then check the crew’s numbers when they finish.'
        }
        actions={
          <ButtonLink href="/crew" variant="ghost" size="sm" icon={Smartphone} prefetch={false}>
            Open the crew app
          </ButtonLink>
        }
      />

      {!error && jobs.length > 0 ? (
        <KpiStrip
          title="Figures for open jobs"
          items={OPEN_STAGES.map((s) => kpiItem(s, kpis[s], payer))}
          note={`These figures count every open job${stage && !(OPEN_STAGES as readonly string[]).includes(stage) ? ', not only the ones shown' : ''}: ${plural(openCount, 'job')} not yet verified or cancelled. Signed work is the total of their known prices${sm ? (smSales ? (programPays ? `; a job booked in ServiceMinder counts what its customer pays for its ServiceMinder proposal (counted once) plus the rebates ${payer} pays you for it${taxLeftOut}, until a quote signed in Koala is on it` : `; a job booked in ServiceMinder counts the price of its ServiceMinder proposal (counted once)${taxLeftOut}, until a quote signed in Koala is on it`) : '; a job booked in ServiceMinder has none until its signed quote is on it') : ''}.${partOnlyNote}${waitsNote}${unreadNote}`}
        />
      ) : null}

      <FilterChips
        label="Show"
        items={[
          { key: 'all', label: 'All jobs', current: stage === null, href: jobsHref({ stage: null, all: showAll }) },
          ...JOB_STAGES.map((s) => ({ key: s, label: STAGE_LABELS[s], current: stage === s, href: jobsHref({ stage: s, all: showAll }) })),
        ]}
      />

      {error ? (
        <Banner
          tone="bad"
          title="Could not load every job"
          action={
            <ButtonLink href={jobsHref({ stage, all: showAll })} size="sm" prefetch={false}>
              Try again
            </ButtonLink>
          }
        >
          {error}
        </Banner>
      ) : null}

      {waiting.error ? (
        <Banner tone="bad" title="Could not load the signed quotes waiting for a booking">
          {waiting.error}
        </Banner>
      ) : sm ? (
        <WaitingSection quotes={waiting.quotes} jobs={waiting.jobs} today={today} />
      ) : null}

      {!error && jobs.length === 0 ? (
        <EmptyState
          icon={Hammer}
          title="No jobs yet"
          hint={
            sm
              ? 'A job appears here as soon as an install booked in ServiceMinder is imported on Schedule.'
              : 'A job appears here as soon as a customer signs a quote.'
          }
        />
      ) : null}
      {!error && jobs.length > 0 && shown.length === 0 && stage ? (
        <EmptyState
          icon={Hammer}
          title={`No jobs in ${STAGE_LABELS[stage]} right now`}
          hint={STAGE_HINTS[stage]}
          action={
            <ButtonLink href={jobsHref({ stage: null, all: showAll })} prefetch={false}>
              Show every job
            </ButtonLink>
          }
        />
      ) : null}

      {shown.map((s) => (
        <StageSection key={s} stage={s} rows={groups[s]} partial={historyPartial(s, partial)} filterStage={stage} payer={payer} />
      ))}
    </main>
  );
}

function historyPartial(s: JobStage, partial: Partial<Record<HistoryGroup, { shown: number; total: number }>>) {
  const g = historyGroupOf(s);
  return g ? (partial[g] ?? null) : null;
}

const KPI_DETAIL: Record<OpenStage, (n: number) => string> = {
  to_schedule: (n) => `${n === 1 ? 'job has' : 'jobs have'} no start date`,
  needs_check: (n) => `${n === 1 ? 'job is' : 'jobs are'} done, actuals to check`,
  in_progress: (n) => `${n === 1 ? 'job has' : 'jobs have'} a crew on site`,
  scheduled: (n) => `${n === 1 ? 'job has' : 'jobs have'} a start date`,
};

function kpiItem(s: OpenStage, g: JobMoneyGroup, payer: string): KpiItem {
  // "... signed work, ... of it from <payer>": the rebates the program pays the business. A stage where
  // the program only takes a rebate back (a change order counted apart from the proposal it changes)
  // says that instead.
  const from =
    g.fromProgram > 0
      ? `, ${formatMoney(g.fromProgram)} of it from ${payer}`
      : g.fromProgram < 0
        ? `, after taking off ${formatMoney(-g.fromProgram)} of rebates that ${payer} no longer pays`
        : '';
  const work = g.total !== null ? `${formatMoney(g.total)} signed work${from}` : null;
  const missing = g.unpriced ? `${g.unpriced} without a price not in the total` : null;
  return {
    key: s,
    label: STAGE_LABELS[s],
    value: num(g.count),
    detail: [KPI_DETAIL[s](g.count), work, missing].filter(Boolean).join(' · '),
  };
}

function StageSection({
  stage,
  rows,
  partial,
  filterStage,
  payer,
}: {
  stage: JobStage;
  rows: Row[];
  partial: { shown: number; total: number } | null;
  filterStage: JobStage | null;
  /** Who pays the rebates, as the owner named them (Admin > Rebate programs). */
  payer: string;
}) {
  const id = `stage-${stage}`;
  const g = historyGroupOf(stage);
  return (
    <section className="space-y-3" aria-labelledby={id}>
      <SectionHead id={id} count={partial ? partial.total : rows.length}>
        {STAGE_LABELS[stage]}
      </SectionHead>
      <p className="text-[15px] font-medium text-ink-2">
        {STAGE_HINTS[stage]}
        {partial && g ? (
          <>
            {' '}
            Showing the latest {partial.shown} of {partial.total}.{' '}
            <Link href={jobsHref({ stage: filterStage, all: g })} prefetch={false} className="font-bold text-ink underline underline-offset-4">
              Show all {partial.total}
            </Link>
          </>
        ) : null}
      </p>

      {/* Narrow screens: one plate, a block per job. */}
      <ul aria-label={STAGE_LABELS[stage]} className="plate divide-y divide-solid divide-line @4xl:hidden">
        {rows.map((r) => (
          <li key={r.id} className="relative space-y-1.5 px-4 py-3.5 hover:bg-sunken">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link href={`/jobs/${r.id}`} prefetch={false} className={`${ROW_LINK} text-[18px]`}>
                  {r.customer}
                </Link>
                <p className="mt-0.5 text-[15px] font-medium text-ink-2">{r.address}</p>
              </div>
              <StatusBadge status={stageBadge(r.stage)} />
            </div>
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0 space-y-0.5 text-[15px] font-medium text-ink-2">
                <p className="font-bold text-ink [overflow-wrap:anywhere]">{r.work}</p>
                <BookingTags row={r} />
                <Schedule row={r} inline />
                {r.actuals ? <Finished row={r} /> : null}
              </div>
              <Price row={r} payer={payer} />
            </div>
          </li>
        ))}
      </ul>

      {/* Wide screens: a hairline table. */}
      <div className={`${TABLE.plate} hidden @4xl:block`}>
        <table className={`${TABLE.table} table-fixed`}>
          <caption className="sr-only">{STAGE_LABELS[stage]}</caption>
          {/* The same widths in every section, so the columns line up down the page. */}
          <colgroup>
            <col />
            <col />
            <col className="w-44" />
            <col className="w-56" />
            {/* Wide enough for "+ $2,800" and the payer's name under a ServiceMinder price. */}
            <col className="w-40" />
          </colgroup>
          <thead>
            <tr className={TABLE.headRow}>
              <th scope="col" className={TABLE.th}>
                Customer
              </th>
              <th scope="col" className={TABLE.th}>
                Work
              </th>
              <th scope="col" className={TABLE.th}>
                Start and crew
              </th>
              <th scope="col" className={TABLE.th}>
                Status
              </th>
              <th scope="col" className={`${TABLE.th} ${TABLE.thNum}`}>
                Price
              </th>
            </tr>
          </thead>
          <tbody className={TABLE.body}>
            {rows.map((r) => (
              <tr key={r.id} className={TABLE.row}>
                <td className={TABLE.td}>
                  <Link href={`/jobs/${r.id}`} prefetch={false} className={ROW_LINK}>
                    {r.customer}
                  </Link>
                  <p className="mt-0.5 text-[15px] font-medium text-ink-2">{r.address}</p>
                </td>
                <td className={`${TABLE.td} font-semibold text-ink`}>
                  <span className="[overflow-wrap:anywhere]">{r.work}</span>
                  <BookingTags row={r} />
                </td>
                <td className={`${TABLE.td} text-[15px] font-medium text-ink-2`}>
                  <Schedule row={r} />
                </td>
                <td className={TABLE.td}>
                  <StatusBadge status={stageBadge(r.stage)} />
                  {r.actuals ? (
                    <div className="mt-1.5 text-[15px] leading-snug font-medium text-ink-2">
                      <Finished row={r} />
                    </div>
                  ) : null}
                </td>
                <td className={`${TABLE.td} ${TABLE.tdNum}`}>
                  <Price row={r} payer={payer} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Start date and crew; a missing one is said in words (and in the warn colour, never colour alone). */
function Schedule({ row: r, inline = false }: { row: Row; inline?: boolean }) {
  const when = r.when ?? <span className="font-bold text-warn">No start date</span>;
  const crew = r.crew ?? <span className="font-bold text-warn">No crew yet</span>;
  if (r.stage === 'cancelled') return <p>{r.when ?? 'Never scheduled'}</p>;
  if (inline) {
    return (
      <p>
        {when} · {crew}
      </p>
    );
  }
  return (
    <>
      <p className="text-ink">{when}</p>
      <p>{crew}</p>
    </>
  );
}

const FLAG_TAG: Record<BookingFlag, string> = { changed_after_start: 'Booking moved after start', booking_removed: 'Booking removed' };

/** "Booked in ServiceMinder", and what needs the office about the booking (icon + word + colour). */
function BookingTags({ row: r }: { row: Row }) {
  if (!r.booked && !r.bookingFlag && !r.proposalToChoose && r.refusedProposal === null && r.linesRefused === null && r.proposalElsewhere === null) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1.5">
      {r.booked ? (
        <Tag tone="info" icon={CalendarCheck} wrap>
          {BOOKED_TAG}
        </Tag>
      ) : null}
      {r.bookingFlag ? (
        <Tag tone="warn" icon={TriangleAlert} wrap>
          {FLAG_TAG[r.bookingFlag]}
        </Tag>
      ) : null}
      {r.proposalToChoose ? (
        <Tag tone="warn" icon={TriangleAlert} wrap>
          Choose the proposal
        </Tag>
      ) : null}
      {r.refusedProposal !== null ? (
        <Tag tone="warn" icon={TriangleAlert} wrap>
          {`ServiceMinder refused to send proposal #${r.refusedProposal}`}
        </Tag>
      ) : null}
      {r.linesRefused !== null ? (
        <Tag tone="warn" icon={TriangleAlert} wrap>
          {`ServiceMinder refused to send proposal #${r.linesRefused}'s lines`}
        </Tag>
      ) : null}
      {r.proposalElsewhere !== null ? (
        <Tag tone="warn" icon={TriangleAlert} wrap>
          {r.proposalElsewhere.day !== null
            ? `ServiceMinder booked proposal #${r.proposalElsewhere.proposal} for the job of ${r.proposalElsewhere.day}`
            : `ServiceMinder booked proposal #${r.proposalElsewhere.proposal} for an install no longer booked`}
        </Tag>
      ) : null}
    </span>
  );
}

function Finished({ row: r }: { row: Row }) {
  return (
    <p>
      {r.actuals}
      {r.completedAt ? (
        <>
          {' · done '}
          <time dateTime={r.completedAt} title={formatDateTime(r.completedAt)}>
            {formatShortDateTime(r.completedAt)}
          </time>
        </>
      ) : null}
    </p>
  );
}

function Price({ row: r, payer }: { row: Row; payer: string }) {
  const price = r.price;
  if (price === null && r.countedOn) {
    // Sold, its price counted once on the customer's other job: said, never "No quote yet". Narrow (it
    // wraps onto three short lines), so the row's own words and tags keep their width on a phone.
    return (
      <span className="inline-flex max-w-32 flex-col items-end gap-1 text-right" data-testid="sold-counted-elsewhere">
        <span className="text-[15px] leading-snug font-semibold text-ink-2">
          <span className="sr-only">Sold in ServiceMinder. </span>
          Counted on the job of <span className="whitespace-nowrap">{r.countedOn}</span>
        </span>
        <span aria-hidden="true" className="sign-label text-ink-2 [--sign-size:11px]">
          ServiceMinder
        </span>
      </span>
    );
  }
  if (price === null) {
    const why = r.totalBeingRead ? 'Total being read' : r.linesRefused !== null || r.totalNotKnown ? 'Total not known' : r.noQuote ? 'No quote yet' : 'No price';
    return <span className="text-[15px] font-semibold text-ink-3">{why}</span>;
  }
  // A price signed in Koala: as before proposals were read.
  if (!r.soldInServiceMinder) {
    return (
      <span className="gauge-m text-[22px] whitespace-nowrap text-ink">
        <span className="sr-only">Signed price </span>
        {formatMoney(price)}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col items-end gap-1" data-testid="sold-in-serviceminder-price">
      <span className="gauge-m text-[22px] whitespace-nowrap text-ink">
        <span className="sr-only">{r.linesRefused !== null ? 'Sold in ServiceMinder, the part known: ' : 'Sold in ServiceMinder for '}</span>
        {formatMoney(price)}
      </span>
      <span aria-hidden="true" className="sign-label text-ink-2 [--sign-size:11px]">
        {r.linesRefused !== null ? 'Part only' : 'ServiceMinder'}
      </span>
      {/* What the rebate program pays the business on top of the customer's price (owner and office only). */}
      {r.programPays !== null ? (
        <span className="max-w-32 text-right text-[14px] leading-snug font-semibold whitespace-normal text-ink-2 [overflow-wrap:anywhere]" data-testid="program-pays">
          <span className="sr-only">
            {r.programPays > 0
              ? `${sentenceStart(payer)} pays you ${formatMoney(r.programPays)} more for this job.`
              : `${sentenceStart(payer)} pays you ${formatMoney(-r.programPays)} less for this job: a rebate is taken back.`}
          </span>
          <span aria-hidden="true">
            <span className="whitespace-nowrap">{r.programPays > 0 ? `+ ${formatMoney(r.programPays)}` : `− ${formatMoney(-r.programPays)}`}</span> {payer}
          </span>
        </span>
      ) : null}
      {r.revenueWaits ? (
        <span className="max-w-32 text-right text-[14px] leading-snug font-semibold whitespace-normal text-ink-2" data-testid="revenue-waits">
          Revenue not known yet
        </span>
      ) : null}
      {r.salesTax !== null ? (
        <span className="max-w-32 text-right text-[14px] leading-snug font-semibold whitespace-normal text-ink-2 [overflow-wrap:anywhere]" data-testid="sales-tax-in-price">
          {r.salesTax > 0 ? `${formatMoney(r.salesTax)} of the price is sales tax` : `${formatMoney(-r.salesTax)} of sales tax is given back`}
        </span>
      ) : null}
    </span>
  );
}

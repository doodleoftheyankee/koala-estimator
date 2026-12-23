// "Sold in ServiceMinder" on a booked job's page, for the owner and the office. Which proposal a job
// is comes from ServiceMinder's own record (the proposal each booking was booked from) or from the
// office's one tap; Koala never guesses. Each proposal on the job says where it came from ("Booked
// from this proposal in ServiceMinder", "Added by the office"), its title, status and accepted day,
// every line (Item | Description | Price, rebates as negatives), the tax and the total, and the
// customer's own copy to open. Its change orders and bundled proposals follow it; one not accepted yet
// (or declined, or not chosen) is listed, not counted. A proposal on two jobs is counted once, on the
// job with the earliest first day: the other says where ("Counted on the job of <day>"). A proposal
// ServiceMinder named that Koala does not have yet says "Proposal #N is being read". While which
// proposal a booking was booked from is not read yet (the update's read of ServiceMinder's appointment
// list did not get through), the job says so and waits: it never says ServiceMinder names none, asks
// or offers anything until the next update reads it. While that of the customer's other install is
// being read, the job asks and offers nothing either (the proposal may be that install's), and says
// why. A job with no
// proposal offers the customer's accepted ones ("Use for this job") and "No proposal for this job";
// a job with one offers the customer's other accepted ones the same way, without asking. A proposal
// that cannot count (one ServiceMinder no longer has, or a root it refuses to send) is said and holds
// nothing back: the job asks exactly when the Jobs list does (serviceminder_job_offers). A proposal
// whose lines ServiceMinder refuses to send says so, its total "Not known", and the job's price is the
// part Koala knows, said as such (never "being read" for good). The office can remove its own choice. The crew reads the same lines at the same prices and totals
// on its own jobs (crew_serviceminder_scope_view), never the customer's link.
// Nothing is "being read" unless an update will read it (sold.updating: serviceminder_updates_read).
// While updates run but their read of ServiceMinder's appointment list does not work
// (serviceminder_links_read), a link Koala does not know is not being read either: the job says
// plainly that it could not be read and asks the office (sold.linksNotRead); when the customer's other
// install's link could not be read, the proposals offered say they may be that install's
// (sold.customerLinksNotRead). ServiceMinder's record wins over a tap made while that link was not
// known, once read: a proposal the office chose that ServiceMinder says the customer's other install
// was booked from is listed with where ("ServiceMinder booked it for the job of <day>", or "for an
// install no longer booked" once ServiceMinder cancelled it: it stays out, and while it is on no other
// job it is offered on the customer's jobs, this one too), not counted, not on this crew's card, holds
// nothing back (the job asks again) and the office can Remove it (e.overruledOn);
// one ServiceMinder also names on this job shows as ServiceMinder's, with the office's choice beside it
// to Remove.
// What the business earns (the owner's decision, 2026-12-23; lib/proposals/rebates.ts): the rebate
// program pays the business the rebates (the franchise names it on Admin > Rebate programs: <payer>).
// The card keeps every line and the customer's total exactly as they are, marks each rebate line the
// program pays ("<payer> pays us"; a change order's line that takes a rebate back says so), and adds
// a small summary under the sold price: Customer pays / <payer> pays / Job revenue (the sales tax on its own line
// when there is any). No summary when the program pays nothing and the price carries no
// sales tax, or while the total is not known; when it is only the part Koala knows, the amounts say "known so far" and the revenue "Not known yet"; nor
// on a job with a quote signed in Koala, whose revenue stays that signed price (signedInKoala): there
// one sentence says the rebates marked on the lines are not added to it. On the job of a change order
// that takes back a rebate counted on the customer's other job, the summary says the program pays
// less. When what the program pays could not be read (sold.moneyError), the card is as it was before
// this was read (every line, the customer's total), with no tag and no revenue, and says why. The
// owner and the office only: the crew's card and the customer's papers show the customer's prices,
// as before.
// The proposals sold on the job print in Koala's proposal design for the customer (Print proposal:
// app/jobs/[id]/proposal, the same lines and prices, never a line ServiceMinder marks internal).
// Before the owner connects ServiceMinder, after a disconnect and while automatic updates are off, a
// job Koala read nothing for shows one plain line (a job that holds no booking, nothing), as it did
// before proposals were read; a job read before shows what was read, said plainly, and asks nothing.
import { ButtonLink, Card, FileText, Icon, Printer, Tag, buttonClass } from '@/components/daymark';
import { formatMoney, plural } from '@/lib/format';
import { formatYmd } from '@/lib/jobs/dates';
import type { JobSold, ProposalView, SoldEntry, UnreadEntry } from '@/lib/proposals/data';
import { scopeKey } from '@/lib/proposals/print';
import { revenueRows, sentenceStart } from '@/lib/proposals/rebates';
import { ActionForm } from '../../admin/pricing/ActionForm';
import { removeProposalChoice, useProposal } from '../actions';

const price = (n: number | null) => (n === null ? '—' : formatMoney(n, { cents: 'always' }));
const name = (p: ProposalView) => p.title ?? p.serviceName ?? `Proposal ${p.id}`;

/** While no update reads ServiceMinder, what is not read yet waits for this. */
const WHEN_UPDATES_RUN = 'once automatic updates from ServiceMinder run';
/** Why a link could not be read while updates run (serviceminder_links_read). */
const NOT_GETTING_THROUGH = 'the automatic updates do not get through ServiceMinder’s appointment list right now.';

/** Why a proposal's lines are not here yet, in plain words (updating: an update will read them). */
function linesNote(p: ProposalView, updating: boolean): string {
  if (p.linesNote === 'gone') return 'ServiceMinder no longer has this proposal: its lines cannot be read.';
  if (p.linesNote === 'refused') return updating ? 'ServiceMinder refused to send its lines. Koala asks again once a day.' : 'ServiceMinder refused to send its lines.';
  return updating ? 'The lines come with the next update.' : `Its lines are read ${WHEN_UPDATES_RUN}.`;
}

/** A proposal's total for a list: its amount, or why there is none yet. */
const listTotal = (p: ProposalView) => (p.total !== null ? price(p.total) : p.linesNote ? 'total not known' : 'total being read');

function when(p: ProposalView, today: string): string {
  if (p.acceptedOn) return `Accepted ${formatYmd(p.acceptedOn, today)}`;
  if (p.proposalDate) return `Written ${formatYmd(p.proposalDate, today)}`;
  return 'No date';
}

/**
 * The Description column's cell in a row that has none. The column shows only on a wide card; a
 * span over it would give a phone's table a third, empty column and squeeze the items.
 */
function DescriptionGap() {
  return <td aria-hidden="true" className="hidden @2xl:table-cell" />;
}

/** Which lines the rebate program pays the business for (or takes back), and the program's name. */
interface Rebates {
  lines: ReadonlyMap<string, 'program' | 'reversal'>;
  payer: string;
}

/** One proposal's lines: the service line, each part line, the tax and the total. */
function Lines({ p, updating, rebates }: { p: ProposalView; updating: boolean; rebates: Rebates }) {
  const rows = [
    ...(p.serviceName
      ? [{ key: 'service', item: p.serviceName, description: p.description, price: p.servicePrice, counted: true, internal: false, option: null as string | null, rebate: null as 'program' | 'reversal' | null }]
      : []),
    ...p.lines.map((l) => ({
      key: `l${l.lineNo}`,
      item: l.part ?? '—',
      description: [l.description, l.notes].filter(Boolean).join(' · ') || null,
      price: l.total,
      counted: l.counted,
      internal: l.internal,
      option: l.option,
      rebate: rebates.lines.get(scopeKey(p.id, l.lineNo)) ?? null,
    })),
  ];
  return (
    <table className="mt-3 w-full table-fixed text-left text-[15px]">
      <caption className="sr-only">Lines of {name(p)}</caption>
      <thead>
        <tr className="border-b border-line text-[12px] font-bold tracking-wide text-ink-2 uppercase">
          <th scope="col" className="py-2 pr-3 @2xl:w-56">
            Item
          </th>
          <th scope="col" className="hidden py-2 pr-3 @2xl:table-cell">
            Description
          </th>
          <th scope="col" className="w-32 py-2 text-right">
            Price
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rows.map((r) => (
          <tr key={r.key} className={r.counted ? 'align-top' : 'align-top text-ink-3'} data-line={r.key}>
            <td className="py-2 pr-3">
              <span className="block font-bold text-ink [overflow-wrap:anywhere]">{r.item}</span>
              {r.description ? <span className="mt-0.5 block font-medium text-ink-2 [overflow-wrap:anywhere] @2xl:hidden">{r.description}</span> : null}
              {r.internal || !r.counted || r.option || r.rebate ? (
                <span className="mt-1 flex min-w-0 flex-wrap gap-1">
                  {r.rebate ? (
                    <Tag tone="line" wrap>
                      {r.rebate === 'program' ? `${sentenceStart(rebates.payer)} pays us` : `Rebate taken back: ${rebates.payer} pays us less`}
                    </Tag>
                  ) : null}
                  {r.option ? (
                    <Tag tone="line" wrap>
                      {`Option: ${r.option}`}
                    </Tag>
                  ) : null}
                  {!r.counted ? (
                    <Tag tone="draft" wrap>
                      Not chosen: not in the total
                    </Tag>
                  ) : null}
                  {r.internal ? <Tag tone="line">Internal</Tag> : null}
                </span>
              ) : null}
            </td>
            <td className="hidden py-2 pr-3 font-medium text-ink-2 [overflow-wrap:anywhere] @2xl:table-cell">{r.description ?? ''}</td>
            <td className={`py-2 text-right whitespace-nowrap tabular-nums ${r.counted ? 'font-semibold text-ink' : 'line-through'}`}>{price(r.price)}</td>
          </tr>
        ))}
        {p.lines.length === 0 && !p.linesRead ? (
          <tr>
            <td className="py-2 pr-3 font-medium text-ink-2" data-lines-note={p.linesNote ?? (updating ? 'reading' : 'not_read')}>
              {linesNote(p, updating)}
            </td>
            <DescriptionGap />
            <td />
          </tr>
        ) : null}
      </tbody>
      <tfoot>
        {p.tax ? (
          <tr className="border-t border-line">
            <th scope="row" className="py-2 pr-3 font-bold text-ink-2">
              Tax
            </th>
            <DescriptionGap />
            <td className="py-2 text-right whitespace-nowrap tabular-nums text-ink">{price(p.tax)}</td>
          </tr>
        ) : null}
        <tr className="border-t-2 border-ink">
          <th scope="row" className="py-2 pr-3 text-[17px] font-extrabold text-ink">
            Total
          </th>
          <DescriptionGap />
          <td className="py-2 text-right text-[17px] font-extrabold whitespace-nowrap tabular-nums text-ink" data-testid="proposal-total">
            {p.total === null ? (p.linesNote || !updating ? 'Not known' : 'Being read') : price(p.total)}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Use for this job (a proposal), or No proposal for this job (none). */
function UseForm({ jobId, proposalId, label }: { jobId: string; proposalId: number | null; label: string }) {
  return (
    <ActionForm action={useProposal} readOnly={false} submitLabel={label} submitVariant="secondary" className="min-w-0 max-w-full">
      <input type="hidden" name="job_id" value={jobId} />
      {proposalId === null ? null : <input type="hidden" name="proposal_id" value={proposalId} />}
    </ActionForm>
  );
}

/** The office takes its own choice off this job. */
function RemoveForm({ jobId, choiceId, label = 'Remove' }: { jobId: string; choiceId: string; label?: string }) {
  return (
    <ActionForm action={removeProposalChoice} readOnly={false} submitLabel={label} submitVariant="danger" className="min-w-0 max-w-full">
      <input type="hidden" name="job_id" value={jobId} />
      <input type="hidden" name="choice_id" value={choiceId} />
    </ActionForm>
  );
}

/** Where a proposal on the job came from (the office's choice of one ServiceMinder names too: said beside it). */
function origin(e: SoldEntry): string {
  switch (e.via) {
    case 'root':
      return 'Booked from this proposal in ServiceMinder';
    case 'office':
      return 'Added by the office';
    case 'change_order':
      return 'Change order';
    default:
      return 'Bundled with the proposal';
  }
}

/** Why a listed proposal is not in the sold price (counted on another job: said beside it). */
function notCounted(e: SoldEntry): string | null {
  if (e.countedOn || e.overruledOn) return null;
  if (e.gone) return 'Not in the sold price';
  if (e.via === 'root' || e.via === 'office') return 'Not accepted: not in the sold price';
  if (e.acceptedOn) return 'What it goes with is not accepted: not in the sold price';
  return 'Not accepted yet: not in the sold price';
}

function ProposalBlock({ jobId, e, today, updating, rebates }: { jobId: string; e: SoldEntry; today: string; updating: boolean; rebates: Rebates }) {
  const why = e.inTotal ? null : notCounted(e);
  return (
    <article className="border-t border-line pt-4 first:border-t-0 first:pt-0" data-proposal={e.id} data-via={e.via} aria-label={name(e)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-[19px] leading-snug font-extrabold text-ink [overflow-wrap:anywhere]">{name(e)}</h3>
          <p className="mt-0.5 text-[15px] font-medium text-ink-2">
            {when(e, today)} · ServiceMinder proposal {e.id}
          </p>
        </div>
        {/* Each tag says why: on a phone it wraps onto more lines, never widens the page nor loses its words. */}
        <span className="flex min-w-0 flex-wrap gap-1.5">
          <Tag tone={e.via === 'root' ? 'signed' : 'info'} wrap>
            {origin(e)}
          </Tag>
          {e.via === 'root' && e.choiceId ? (
            <Tag tone="info" wrap>
              Also chosen by the office
            </Tag>
          ) : null}
          {e.status ? (
            <Tag tone={e.acceptedOn ? 'signed' : 'line'} wrap>
              {e.status}
            </Tag>
          ) : null}
          {e.gone ? (
            <Tag tone="warn" wrap>
              No longer in ServiceMinder
            </Tag>
          ) : null}
          {why ? (
            <Tag tone="warn" wrap>
              {why}
            </Tag>
          ) : null}
        </span>
      </div>
      {e.overruledOn?.jobId ? (
        <p className="mt-2 text-[15px] font-medium text-ink-2" data-overruled-on={e.overruledOn.jobId}>
          <Tag tone="warn" wrap>{`ServiceMinder booked it for the job of ${e.overruledOn.day ? formatYmd(e.overruledOn.day, today) : 'another day'}`}</Tag>{' '}
          <span className="[overflow-wrap:anywhere]">
            The office chose it for this job, but ServiceMinder says that job was booked from it, so it counts there and its scope is on that crew&apos;s card, not this one&apos;s. Remove the
            office&apos;s choice here.{' '}
          </span>
          <a href={`/jobs/${e.overruledOn.jobId}`} className="font-bold text-ink underline underline-offset-4">
            Open that job
          </a>
        </p>
      ) : e.overruledOn ? (
        <p className="mt-2 text-[15px] font-medium text-ink-2" data-overruled-on="none">
          <Tag tone="warn" wrap>
            ServiceMinder booked it for an install no longer booked
          </Tag>{' '}
          <span className="[overflow-wrap:anywhere]">
            The office chose it for this job, but ServiceMinder says another install of this customer was booked from it, and that install is no longer booked. It stays out of this job&apos;s
            price and off this crew&apos;s card, and holds nothing back: while it is on no other job, Koala offers it on this customer&apos;s jobs, to use for the job it was sold for.
          </span>
        </p>
      ) : null}
      {e.countedOn ? (
        <p className="mt-2 text-[15px] font-medium text-ink-2" data-counted-on={e.countedOn.jobId}>
          <Tag tone="info" wrap>{`Counted on the job of ${e.countedOn.day ? formatYmd(e.countedOn.day, today) : 'another day'}`}</Tag>{' '}
          <span className="[overflow-wrap:anywhere]">Its scope is on this job&apos;s crew card too; its price is counted there only. </span>
          <a href={`/jobs/${e.countedOn.jobId}`} className="font-bold text-ink underline underline-offset-4">
            Open that job
          </a>
        </p>
      ) : null}
      <Lines p={e} updating={updating} rebates={rebates} />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {/* A proposal ServiceMinder no longer has: its link would open nothing. */}
        {e.clientUrl && !e.gone ? (
          <a href={e.clientUrl} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')} data-testid="proposal-customer-link">
            <Icon icon={FileText} size="s" />
            Open the customer&apos;s copy
          </a>
        ) : null}
        {e.choiceId ? <RemoveForm jobId={jobId} choiceId={e.choiceId} label={e.via === 'root' ? 'Remove the office’s choice' : 'Remove'} /> : null}
      </div>
    </article>
  );
}

/** One proposal offered on the job: its title, when, its total, and Use for this job. */
function Offer({ jobId, p, today, kind }: { jobId: string; p: ProposalView; today: string; kind: 'possible' | 'also' }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3" data-offer={kind} data-proposal-offered={p.id}>
      <div className="min-w-0 flex-[1_1_14rem]">
        <p className="font-bold text-ink [overflow-wrap:anywhere]">{name(p)}</p>
        <p className="text-[15px] font-medium text-ink-2">
          {when(p, today)} · {listTotal(p)} · proposal {p.id}
        </p>
      </div>
      <UseForm jobId={jobId} proposalId={p.id} label="Use for this job" />
    </li>
  );
}

function Unread({ u, updating }: { u: UnreadEntry; updating: boolean }) {
  const named = u.via === 'root' ? `ServiceMinder says this job was booked from proposal #${u.id}` : `The office chose proposal #${u.id}`;
  return (
    <p
      className="rounded-control border border-line bg-sunken p-3 text-[15px] font-semibold text-ink [overflow-wrap:anywhere]"
      data-testid={updating ? 'proposal-being-read' : 'proposal-not-read'}
      data-proposal-unread={u.id}
    >
      {u.refused
        ? `ServiceMinder ${u.via === 'root' ? 'says this job was booked from' : 'has'} proposal #${u.id}, but refused to send it.${updating ? ' Koala asks again once a day.' : ''}`
        : updating
          ? `Proposal #${u.id} is being read. ${u.via === 'root' ? 'ServiceMinder says this job was booked from it. ' : ''}It shows here after the next update.`
          : `${named}. Koala reads it ${WHEN_UPDATES_RUN}.`}
    </p>
  );
}

/**
 * Why the job asks the office, in one sentence: ServiceMinder names no proposal for it, or the one on
 * it cannot count (ServiceMinder no longer has it, or will not send it).
 */
function whyAsk(sold: JobSold): string {
  const dead = sold.entries.find((e) => (e.via === 'root' || e.via === 'office') && e.gone);
  if (dead) return `ServiceMinder no longer has the proposal ${dead.via === 'root' ? 'this install was booked from' : 'the office chose for this job'}.`;
  if (sold.entries.some((e) => e.overruledOn)) return 'ServiceMinder says the proposal the office chose for this job was booked for another install of this customer.';
  if (sold.unread.some((u) => u.refused)) return 'ServiceMinder will not send the proposal this install was booked from.';
  // Never "ServiceMinder does not say": Koala could not read what it says.
  if (sold.linksNotRead) return `Koala could not read which proposal this install was booked from: ${NOT_GETTING_THROUGH}`;
  return 'ServiceMinder does not say which proposal this install was booked from.';
}

/**
 * What "About this job" says was sold, for a booked job with no quote in Koala: the price sold in
 * ServiceMinder, that its total is being read, or where it is counted (its proposals count on the
 * customer's other job, counted once). Never "no quote" for a job sold in ServiceMinder.
 */
export function SoldFact({ sold, today }: { sold: JobSold | null; today: string }) {
  const refused = sold?.linesRefused != null ? `ServiceMinder refused to send proposal #${sold.linesRefused}'s lines` : null;
  if (sold?.soldTotal != null) {
    return (
      <span className="flex flex-col gap-1">
        <span>Sold in ServiceMinder</span>
        <span className="gauge-m text-[22px]">{formatMoney(sold.soldTotal, { cents: 'always' })}</span>
        {refused ? <span className="[overflow-wrap:anywhere]">{`Part only: ${refused}`}</span> : null}
      </span>
    );
  }
  if (refused && !sold?.reading) {
    return (
      <span className="flex flex-col gap-1">
        <span>Sold in ServiceMinder</span>
        <span className="[overflow-wrap:anywhere]">{`Total not known: ${refused}`}</span>
      </span>
    );
  }
  // No update reads ServiceMinder, and a proposal named on the job was never read: its price is not known.
  if (sold?.notRead != null && !sold.reading) {
    return (
      <span className="flex flex-col gap-1">
        <span>Sold in ServiceMinder</span>
        <span>Total not known</span>
      </span>
    );
  }
  if (sold?.reading || sold?.countedOn) {
    return (
      <span className="flex flex-col gap-1">
        <span>Sold in ServiceMinder</span>
        {sold.reading ? (
          <span>Total being read</span>
        ) : sold.countedOn ? (
          <a
            href={`/jobs/${sold.countedOn.jobId}`}
            className="-my-2 inline-flex min-h-12 items-center self-start rounded-control font-bold text-ink underline underline-offset-4 [overflow-wrap:anywhere] hover:bg-sunken"
            data-testid="sold-counted-on"
          >
            {`Counted on the job of ${sold.countedOn.day ? formatYmd(sold.countedOn.day, today) : 'another day'}`}
          </a>
        ) : null}
      </span>
    );
  }
  return 'No quote on this job yet';
}

/**
 * What the business earns on the job, under the sold price: Customer pays / <payer> pays / Job
 * revenue (lib/proposals/rebates.ts revenueRows). The customer's total above it is unchanged.
 */
function RevenueSummary({ rows, payer, programPays }: { rows: NonNullable<ReturnType<typeof revenueRows>>; payer: string; programPays: number }) {
  return (
    <div className="mt-3 rounded-control border border-line bg-sunken p-3">
      <dl className="grid max-w-md grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-[15px]" data-testid="sold-revenue">
        {rows.map((r) => (
          <div key={r.key} className={`contents ${r.key === 'revenue' ? 'text-[17px] font-extrabold text-ink' : 'font-semibold text-ink-2'}`}>
            <dt className="[overflow-wrap:anywhere]">{r.label}</dt>
            <dd className="text-right whitespace-nowrap tabular-nums text-ink" data-revenue-row={r.key}>
              {r.amount === null ? 'Not known yet' : price(r.amount)}
            </dd>
          </div>
        ))}
      </dl>
      {programPays > 0 ? (
        <p className="mt-2 text-[14px] font-medium text-ink-2 [overflow-wrap:anywhere]">
          {`The customer pays the total after rebates. ${sentenceStart(payer)} pays you the rebates later, so they are part of what you earn on this job.`}
        </p>
      ) : null}
      {programPays < 0 ? (
        <p className="mt-2 text-[14px] font-medium text-ink-2 [overflow-wrap:anywhere]">
          {`A rebate counted on this customer’s other job is taken back here, so ${payer} pays you that much less.`}
        </p>
      ) : null}
    </div>
  );
}

export function SoldCard({
  jobId,
  sold,
  today,
  signedInKoala = false,
}: {
  jobId: string;
  sold: JobSold;
  today: string;
  /**
   * The job has a quote signed in Koala: its revenue is that signed price, as before (the Costs card
   * and the Jobs list count it), so this card shows no revenue of its own.
   */
  signedInKoala?: boolean;
}) {
  // No update reads ServiceMinder (not connected yet, disconnected, automatic updates off): a job
  // Koala read nothing for is as it was before proposals were read: one plain line, or nothing for a
  // job that holds no booking.
  const read = sold.entries.length > 0 || sold.unread.length > 0 || sold.noProposal !== null;
  if (!sold.updating && !sold.error && (!sold.live || !read)) {
    if (!sold.live) return null;
    return (
      <p className="text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]" data-testid="sold-not-read-yet">
        {`What this job was sold for in ServiceMinder shows here ${WHEN_UPDATES_RUN}.`}
      </p>
    );
  }
  // The job's own proposals that hold: not one ServiceMinder no longer has, nor a root it refuses to
  // send (as serviceminder_job_offers counts them). With none, and no choice of the office, it asks.
  // While which proposal a booking was booked from is being read, the job waits: it never asks; and
  // while no update reads ServiceMinder nothing asks (serviceminder_job_offers offers nothing).
  // An office choice ServiceMinder's record puts on another job holds nothing back either.
  const holding = sold.entries.some((e) => (e.via === 'root' || e.via === 'office') && !e.gone && !e.overruledOn) || sold.unread.some((u) => !u.refused);
  const counted = sold.entries.filter((e) => e.inTotal);
  const waiting = sold.updating && sold.live && !holding && !sold.noProposal && !sold.linksReading;
  // Which proposal the customer's other install was booked from is being read: what this job could be
  // offered may be that install's, so it waits too (serviceminder_jobs_waiting) and asks nothing yet.
  const customerWait = waiting && sold.customerLinksReading;
  const asking = waiting && !sold.customerLinksReading;
  // What the business earns: only when the rebate program pays something (or there is tax to leave out).
  const rebates: Rebates = { lines: sold.rebateLines, payer: sold.payer };
  const revenue = sold.error || signedInKoala ? null : revenueRows(sold.money, sold.payer);
  // A quote signed in Koala is the job's revenue: the rebates the lines below are marked with are not in it.
  const signedNote = !sold.error && signedInKoala && [...sold.rebateLines.values()].includes('program');
  // What the program pays could not be read: said where the summary would be (nothing to say on a job
  // whose revenue is the price signed in Koala).
  const unread = !sold.error && !signedInKoala && sold.moneyError !== null && sold.money.customerPays !== null ? sold.moneyError : null;
  // What the program pays depends on another proposal whose lines Koala has not: the revenue is not known.
  const waitsFor = !sold.error && !signedInKoala && sold.moneyError === null ? (sold.money.waitsFor ?? null) : null;
  return (
    <Card aria-labelledby="sold-title" className="space-y-4">
      <div data-testid="sold-in-serviceminder">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 id="sold-title" className="text-[22px] leading-tight font-extrabold text-ink">
            Sold in ServiceMinder
          </h2>
          {/* The customer's copy in Koala's proposal design, to print or save as a PDF (app/jobs/[id]/proposal). */}
          {counted.length ? (
            <ButtonLink href={`/jobs/${jobId}/proposal`} size="sm" icon={Printer} data-testid="print-proposal-link">
              Print proposal
            </ButtonLink>
          ) : null}
        </div>
        <p className="mt-1 text-[15px] font-medium text-ink-2">
          The proposal ServiceMinder says this job was booked from, or the one the office chose. Koala never guesses. The crew sees it on their phones at the customer&apos;s prices, rebates included, never Koala&apos;s costs or margins.
        </p>
        {!sold.updating && !sold.error ? (
          <p className="mt-2 text-[15px] font-semibold text-ink [overflow-wrap:anywhere]" data-testid="sold-not-updated">
            This is what Koala last read from ServiceMinder. Automatic updates are not running, so it is not kept up to date.
          </p>
        ) : null}
        {sold.soldTotal !== null && counted.length > 1 && sold.linesRefused === null ? (
          <p className="mt-2 text-[17px] font-bold text-ink" data-testid="sold-total">
            Sold price, all told: {price(sold.soldTotal)}
          </p>
        ) : null}
        {sold.linesRefused !== null ? (
          <p className="mt-2 text-[17px] font-bold text-ink [overflow-wrap:anywhere]" data-testid="sold-total" data-lines-refused={sold.linesRefused}>
            {sold.soldTotal !== null ? `Known so far: ${price(sold.soldTotal)}. ` : ''}
            {`ServiceMinder refused to send proposal #${sold.linesRefused}'s lines, so the sold price is not known yet.`}
          </p>
        ) : null}
        {revenue ? <RevenueSummary rows={revenue} payer={sold.payer} programPays={sold.money.programPays ?? 0} /> : null}
        {signedNote ? (
          <p className="mt-2 text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]" data-testid="signed-price-is-revenue">
            {`This job’s revenue is the price signed in Koala, so the rebates marked “${sentenceStart(sold.payer)} pays us” below are not added to it.`}
          </p>
        ) : null}
        {waitsFor !== null ? (
          <p className="mt-2 text-[15px] font-semibold text-ink [overflow-wrap:anywhere]" data-testid="revenue-waits">
            {`A change order on this job may take back a rebate given on proposal #${waitsFor}, and Koala does not have that proposal’s lines yet. What ${sold.payer} pays for this job, and its revenue, are not known until it does.`}
          </p>
        ) : null}
        {unread !== null ? (
          <p className="mt-2 text-[15px] font-semibold text-bad [overflow-wrap:anywhere]" data-testid="revenue-unread">
            {`Koala could not read what ${sold.payer} pays for this job, so its revenue is not shown here: ${unread}`}
          </p>
        ) : null}
      </div>

      {sold.error ? <p className="text-[15px] font-semibold text-bad">Could not load the proposals: {sold.error}</p> : null}

      {!sold.live && !sold.error ? (
        <p className="text-[15px] font-medium text-ink-2" data-testid="sold-not-live">
          This job holds no booking still booked in ServiceMinder (or it is cancelled), so no proposal is shown on it.
        </p>
      ) : null}

      {sold.linksReading && sold.live ? (
        <p className="rounded-control border border-line bg-sunken p-3 text-[15px] font-semibold text-ink" data-testid="proposal-link-being-read">
          Which proposal this install was booked from is being read. It shows here after the next update.
        </p>
      ) : null}

      {/* A job that asks says it in its question (whyAsk); one with proposals of its own says it here. */}
      {sold.linksNotRead && sold.live && !asking ? (
        <p className="rounded-control border border-line bg-sunken p-3 text-[15px] font-semibold text-ink [overflow-wrap:anywhere]" data-testid="proposal-link-not-read">
          {`Koala could not read which proposal one install of this job was booked from: ${NOT_GETTING_THROUGH} It shows here once an update reads it.`}
        </p>
      ) : null}

      {customerWait ? (
        <p className="rounded-control border border-line bg-sunken p-3 text-[15px] font-semibold text-ink" data-testid="proposal-link-being-read-customer">
          Which proposal this customer’s other install was booked from is being read. The customer’s accepted proposals are offered here after the next update.
        </p>
      ) : null}

      {sold.unread.map((u) => (
        <Unread key={u.id} u={u} updating={sold.updating} />
      ))}

      {sold.noProposal ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-sunken p-3" data-testid="no-proposal">
          <p className="min-w-0 flex-[1_1_14rem] text-[16px] font-bold text-ink">The office said: no proposal for this job.</p>
          <RemoveForm jobId={jobId} choiceId={sold.noProposal} />
        </div>
      ) : null}

      {/* The possible ones come only for a job that asks (serviceminder_job_offers): the Jobs list asks then too. */}
      {sold.possible.length ? (
        <div className="space-y-3 rounded-control border border-line bg-sunken p-3" data-testid="sold-possible">
          <p className="text-[16px] font-bold text-ink">
            {whyAsk(sold)} {plural(sold.possible.length, 'accepted proposal')} of this customer could be it: use the one sold here. Koala never guesses.
          </p>
          {sold.customerLinksNotRead ? (
            <p className="text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]" data-testid="sold-possible-other-install">
              {`Koala could not read which proposal this customer’s other install was booked from either: ${NOT_GETTING_THROUGH} One of these may be that install’s. If ServiceMinder says so on a later update, its record wins and this job shows it.`}
            </p>
          ) : null}
          <ul className="divide-y divide-line">
            {sold.possible.map((p) => (
              <Offer key={p.id} jobId={jobId} p={p} today={today} kind="possible" />
            ))}
          </ul>
          <UseForm jobId={jobId} proposalId={null} label="No proposal for this job" />
        </div>
      ) : null}

      {sold.entries.length ? (
        <div className="space-y-4">
          {sold.entries.map((e) => (
            <ProposalBlock key={e.id} jobId={jobId} e={e} today={today} updating={sold.updating} rebates={rebates} />
          ))}
        </div>
      ) : null}

      {/* An overruled choice listed above is accepted and on another job now (else it is offered): never "no accepted proposal". */}
      {asking && !sold.possible.length && !sold.error ? (
        <p className="text-[15px] font-medium text-ink-2" data-testid="sold-none-to-offer">
          {whyAsk(sold)}{' '}
          {sold.entries.some((e) => e.overruledOn)
            ? 'Every accepted proposal ServiceMinder has for this customer is on a job already, so Koala has none to offer here.'
            : 'Koala has no accepted ServiceMinder proposal of this customer to offer.'}{' '}
          Proposals come in with the automatic updates.
        </p>
      ) : null}

      {sold.also.length ? (
        <details className="group" data-testid="sold-also">
          <summary className="inline-flex min-h-12 cursor-pointer items-center font-bold text-ink underline underline-offset-4">
            Also accepted by this customer ({sold.also.length})
          </summary>
          <p className="mt-2 text-[15px] font-medium text-ink-2">On no job yet. If one was sold here too (an add-on), use it for this job.</p>
          <ul className="mt-1 divide-y divide-line">
            {sold.also.map((p) => (
              <Offer key={p.id} jobId={jobId} p={p} today={today} kind="also" />
            ))}
          </ul>
        </details>
      ) : null}
    </Card>
  );
}

// "Sold in ServiceMinder" on a booked job's page, for the owner and the office: the proposal the
// customer accepted in ServiceMinder (read by the automatic updates, lib/proposals), its title,
// status and accepted day, every line (Item | Description | Price, rebates as negatives), the tax
// and the total, and the customer's own copy to open. Its bundled proposals and change orders follow
// it; one not accepted yet (or declined, or not chosen) is listed, not counted, and so is one that goes
// with sales on two jobs, until the office puts it on one (asked first). When Koala could not tell which
// accepted proposal was sold, each possible one has "This is the one"; any linked one has "Not this
// job"; the customer's other proposals can be put on the job. A proposal is sold on one job only: one
// already sold on another job says which (with a link), and moving it here asks first (a box to tick).
// On a job made of two installs (ServiceMinder booked them close together), a proposal put on the job
// says which install it is for: Koala never guesses it. Every choice is kept by the updates.
// The crew reads the scope from the same lines, without a price (crew_serviceminder_scope_view).
import { Card, FileText, Icon, Select, Tag, buttonClass } from '@/components/daymark';
import { formatMoney, plural } from '@/lib/format';
import { formatYmd } from '@/lib/jobs/dates';
import type { JobSold, ProposalView, SoldEntry } from '@/lib/proposals/data';
import { ActionForm } from '../../admin/pricing/ActionForm';
import { chooseProposal, notThisJobProposal } from '../actions';

const price = (n: number | null) => (n === null ? '—' : formatMoney(n, { cents: 'always' }));
const name = (p: ProposalView) => p.title ?? p.serviceName ?? `Proposal ${p.id}`;

/** Why a proposal's lines are not here yet, in plain words. */
function linesNote(p: ProposalView): string {
  if (p.linesNote === 'gone') return 'ServiceMinder no longer has this proposal: its lines cannot be read.';
  if (p.linesNote === 'refused') return 'ServiceMinder refused to send its lines. Koala asks again once a day.';
  return 'The lines come with the next update.';
}

/** A proposal's total for a list: its amount, or why there is none yet. */
const listTotal = (p: ProposalView) => (p.total !== null ? price(p.total) : p.linesNote === 'gone' ? 'total not known' : 'total being read');

function when(p: ProposalView, today: string): string {
  if (p.acceptedOn) return `Accepted ${formatYmd(p.acceptedOn, today)}`;
  if (p.proposalDate) return `Written ${formatYmd(p.proposalDate, today)}`;
  return 'No date';
}

/** One install of a job made of two: a booking it holds (serviceminder_job_choice p_booking) and its day. */
export interface ProposalInstall {
  id: string;
  label: string;
}

function ChoiceForm({
  jobId,
  proposalId,
  label,
  notThis = false,
  move = false,
  installs = [],
}: {
  jobId: string;
  proposalId: number;
  label: string;
  notThis?: boolean;
  move?: boolean;
  /** On a job made of two: the installs to say which one the proposal is for. */
  installs?: readonly ProposalInstall[];
}) {
  return (
    // min-w-0: on a phone the install's days wrap and never widen the page.
    <ActionForm action={notThis ? notThisJobProposal : chooseProposal} readOnly={false} submitLabel={label} submitVariant={notThis ? 'danger' : 'secondary'} className="min-w-0 max-w-full">
      <input type="hidden" name="job_id" value={jobId} />
      <input type="hidden" name="proposal_id" value={proposalId} />
      {installs.length === 1 ? <input type="hidden" name="booking_id" value={installs[0]!.id} /> : null}
      {installs.length > 1 ? (
        <label className="block min-w-0">
          <span className="mb-1.5 block text-[15px] font-bold text-ink">Which install is it for?</span>
          <Select name="booking_id" required defaultValue="">
            <option value="" disabled>
              Choose its day
            </option>
            {installs.map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
          </Select>
        </label>
      ) : null}
      {move ? (
        // Asked first: the browser does not send the form until it is ticked.
        <label className="flex min-h-12 cursor-pointer items-center gap-3 text-[15px] font-semibold text-ink">
          <input type="checkbox" name="move" value="true" required className="size-5 shrink-0 accent-current" />
          Take it off that job
        </label>
      ) : null}
    </ActionForm>
  );
}

/**
 * The Description column's cell in a row that has none. The column shows only on a wide card; a
 * span over it would give a phone's table a third, empty column and squeeze the items.
 */
function DescriptionGap() {
  return <td aria-hidden="true" className="hidden @2xl:table-cell" />;
}

/** One proposal's lines: the service line, each part line, the tax and the total. */
function Lines({ p }: { p: ProposalView }) {
  const rows = [
    ...(p.serviceName ? [{ key: 'service', item: p.serviceName, description: p.description, price: p.servicePrice, counted: true, internal: false, option: null as string | null }] : []),
    ...p.lines.map((l) => ({ key: `l${l.lineNo}`, item: l.part ?? '—', description: [l.description, l.notes].filter(Boolean).join(' · ') || null, price: l.total, counted: l.counted, internal: l.internal, option: l.option })),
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
              {r.internal || !r.counted || r.option ? (
                <span className="mt-1 flex min-w-0 flex-wrap gap-1">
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
            <td className="py-2 pr-3 font-medium text-ink-2" data-lines-note={p.linesNote ?? 'reading'}>
              {linesNote(p)}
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
            {p.total === null ? (p.linesNote === 'gone' ? 'Not known' : 'Being read') : price(p.total)}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Why a listed proposal is not in the sold price. */
function notCounted(e: SoldEntry): string {
  if (e.shared) return 'Goes with a sale on another job too: not in the sold price until you choose';
  // A sold one: deleted in ServiceMinder (tagged so beside), or declined by the customer.
  if (e.role === 'sold') return e.gone ? 'Not in the sold price' : 'Not accepted: not in the sold price';
  if (e.acceptedOn) return 'What it goes with is not accepted: not in the sold price';
  return 'Not accepted yet: not in the sold price';
}

function ProposalBlock({
  jobId,
  e,
  today,
  elsewhere,
  installs,
}: {
  jobId: string;
  e: SoldEntry;
  today: string;
  elsewhere: JobSold['elsewhere'][number] | undefined;
  installs: readonly ProposalInstall[];
}) {
  const role = e.role === 'change_order' ? 'Change order' : e.role === 'bundled' ? 'Bundled with the proposal' : null;
  return (
    <article className="border-t border-line pt-4 first:border-t-0 first:pt-0" data-proposal={e.id} aria-label={name(e)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="text-[19px] leading-snug font-extrabold text-ink [overflow-wrap:anywhere]">{name(e)}</h3>
          <p className="mt-0.5 text-[15px] font-medium text-ink-2">
            {when(e, today)} · ServiceMinder proposal {e.id}
          </p>
        </div>
        {/* Each tag says why: on a phone it wraps onto more lines, never widens the page nor loses its words. */}
        <span className="flex min-w-0 flex-wrap gap-1.5">
          {role ? (
            <Tag tone="info" wrap>
              {role}
            </Tag>
          ) : null}
          {e.status ? (
            <Tag tone={e.acceptedOn ? 'signed' : 'line'} wrap>
              {e.status}
            </Tag>
          ) : null}
          {e.setBy === 'office' && e.role === 'sold' ? (
            <Tag tone="line" wrap>
              Chosen by the office
            </Tag>
          ) : null}
          {e.gone ? (
            <Tag tone="warn" wrap>
              No longer in ServiceMinder
            </Tag>
          ) : null}
          {!e.inTotal ? (
            <Tag tone="warn" wrap>
              {notCounted(e)}
            </Tag>
          ) : null}
        </span>
      </div>
      {e.shared && elsewhere ? (
        <p className="mt-2 text-[15px] font-medium text-ink-2" data-shared-with={elsewhere.jobId}>
          {`Also listed on the job of ${elsewhere.day ? formatYmd(elsewhere.day, today) : 'another day'}. `}
          <a href={`/jobs/${elsewhere.jobId}`} className="font-bold text-ink underline underline-offset-4">
            Open that job
          </a>
        </p>
      ) : null}
      <Lines p={e} />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {e.clientUrl ? (
          <a href={e.clientUrl} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', size: 'sm' }, 'no-underline')} data-testid="proposal-customer-link">
            <Icon icon={FileText} size="s" />
            Open the customer&apos;s copy
          </a>
        ) : null}
        {e.role === 'sold' ? <ChoiceForm jobId={jobId} proposalId={e.id} label="Not this job" notThis /> : null}
        {e.shared && e.acceptedOn ? <ChoiceForm jobId={jobId} proposalId={e.id} label="Sold on this job" move installs={installs} /> : null}
      </div>
    </article>
  );
}

export function SoldCard({ jobId, sold, today, installs = [] }: { jobId: string; sold: JobSold; today: string; installs?: readonly ProposalInstall[] }) {
  const nothing = sold.sold.length === 0 && sold.possible.length === 0;
  // A job made of two installs: a proposal chosen for it names its install (its own sale aside).
  const which = sold.madeOfTwo ? installs : [];
  return (
    <Card aria-labelledby="sold-title" className="space-y-4">
      <div data-testid="sold-in-serviceminder">
        <h2 id="sold-title" className="text-[22px] leading-tight font-extrabold text-ink">
          Sold in ServiceMinder
        </h2>
        <p className="mt-1 text-[15px] font-medium text-ink-2">
          The proposal the customer accepted in ServiceMinder, read by the automatic updates. The crew sees its scope on their phones, without prices or rebates.
        </p>
        {sold.soldTotal !== null && sold.sold.filter((e) => e.inTotal).length > 1 ? (
          <p className="mt-2 text-[17px] font-bold text-ink" data-testid="sold-total">
            Sold price, all told: {price(sold.soldTotal)}
          </p>
        ) : null}
      </div>

      {sold.error ? <p className="text-[15px] font-semibold text-bad">Could not load the proposals: {sold.error}</p> : null}

      {sold.possible.length ? (
        <div className="space-y-3 rounded-control border border-line bg-sunken p-3" data-testid="sold-possible">
          <p className="text-[16px] font-bold text-ink">
            {plural(sold.possible.length, 'accepted proposal')} could be this job&apos;s. Koala does not guess: choose the one that was sold.
          </p>
          <ul className="divide-y divide-line">
            {sold.possible.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-possible={p.id}>
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="font-bold text-ink [overflow-wrap:anywhere]">{name(p)}</p>
                  <p className="text-[15px] font-medium text-ink-2">
                    {when(p, today)} · {listTotal(p)} · proposal {p.id}
                  </p>
                </div>
                <ChoiceForm jobId={jobId} proposalId={p.id} label="This is the one" installs={which} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {sold.sold.length ? (
        <div className="space-y-4">
          {sold.sold.map((e) => (
            <ProposalBlock key={e.id} jobId={jobId} e={e} today={today} elsewhere={sold.elsewhere[e.id]} installs={which} />
          ))}
        </div>
      ) : null}

      {nothing && !sold.error ? (
        <p className="text-[15px] font-medium text-ink-2">
          {sold.others.length
            ? 'No accepted proposal is on this job yet. If one of this customer’s proposals below was sold here, use it for this job.'
            : 'Koala has no ServiceMinder proposal for this customer yet. Proposals come in with the automatic updates.'}
        </p>
      ) : null}

      {sold.others.length ? (
        <details className="group">
          <summary className="inline-flex min-h-12 cursor-pointer items-center font-bold text-ink underline underline-offset-4">
            This customer&apos;s other proposals ({sold.others.length})
          </summary>
          <ul className="mt-2 divide-y divide-line">
            {sold.others.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-other={p.id}>
                <div className="min-w-0 flex-[1_1_14rem]">
                  <p className="font-bold text-ink [overflow-wrap:anywhere]">{name(p)}</p>
                  <p className="text-[15px] font-medium text-ink-2">
                    {[p.status, when(p, today), p.total === null ? null : price(p.total), `proposal ${p.id}`].filter(Boolean).join(' · ')}
                  </p>
                  {sold.notThisJob.includes(p.id) || p.gone ? (
                    <p className="mt-1 flex min-w-0 flex-wrap gap-1.5">
                      {sold.notThisJob.includes(p.id) ? (
                        <Tag tone="draft" wrap>
                          Not this job (your choice)
                        </Tag>
                      ) : null}
                      {p.gone ? (
                        <Tag tone="warn" wrap>
                          No longer in ServiceMinder
                        </Tag>
                      ) : null}
                    </p>
                  ) : null}
                  {sold.elsewhere[p.id] ? (
                    <p className="mt-1 text-[15px] font-medium text-ink-2" data-sold-elsewhere={sold.elsewhere[p.id]!.jobId}>
                      <Tag tone="info" wrap>{`Sold on another job${sold.elsewhere[p.id]!.day ? `: ${formatYmd(sold.elsewhere[p.id]!.day!, today)}` : ''}`}</Tag>{' '}
                      <a href={`/jobs/${sold.elsewhere[p.id]!.jobId}`} className="font-bold text-ink underline underline-offset-4">
                        Open that job
                      </a>
                    </p>
                  ) : null}
                </div>
                {sold.elsewhere[p.id] ? (
                  <ChoiceForm jobId={jobId} proposalId={p.id} label="Move to this job" move installs={which} />
                ) : (
                  <ChoiceForm jobId={jobId} proposalId={p.id} label="Use for this job" installs={which} />
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Card>
  );
}

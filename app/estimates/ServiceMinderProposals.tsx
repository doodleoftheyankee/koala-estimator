// The Estimates page's "From ServiceMinder" section: the proposals the franchise writes in
// ServiceMinder, open and accepted, newest first, read by the automatic updates (lib/proposals). One
// ServiceMinder no longer has (deleted there) is left out.
// Each with its customer, what it is for, its status (as ServiceMinder writes it; accepted says
// when) and its total. The owner and the office see every one, with a link to the booked job it is
// on (a booking ServiceMinder made from it, or the office's choice) and to the customer's own copy;
// an estimator sees those of their own visits' customers, with no customer link and no job (they do
// not open Jobs). Nothing shows before Koala has read a proposal (ServiceMinder not connected yet).
// While no update reads ServiceMinder (disconnected, automatic updates off) it is what Koala last
// read, said plainly: a total not read is "not known", never "being read".
import Link from 'next/link';
import { Card, FileText, Icon, SignLabel, Tag, buttonClass } from '@/components/daymark';
import { formatMoney, plural } from '@/lib/format';
import { formatYmd } from '@/lib/jobs/dates';
import type { EstimateProposals } from '@/lib/proposals/data';

export function ServiceMinderProposals({ list, staff, today }: { list: EstimateProposals; staff: boolean; today: string }) {
  if (list.error) {
    return (
      <Card aria-label="From ServiceMinder">
        <p className="text-[15px] font-semibold text-bad">Could not load the proposals from ServiceMinder: {list.error}</p>
      </Card>
    );
  }
  if (list.items.length === 0) return null;
  return (
    <Card aria-labelledby="sm-proposals-title" className="space-y-3">
      <div data-testid="serviceminder-proposals">
        <SignLabel tone="ink" size={12}>
          From ServiceMinder
        </SignLabel>
        <h2 id="sm-proposals-title" className="mt-1 text-[22px] leading-tight font-extrabold text-ink">
          {plural(list.total, 'proposal')} written in ServiceMinder
        </h2>
        <p className="mt-1 text-[15px] font-medium text-ink-2">
          {staff
            ? 'Open and accepted, newest first. They come in with the automatic updates; one a booking was booked from shows on its job.'
            : 'Your estimate visits’ customers, open and accepted, newest first. They come in with the automatic updates.'}
        </p>
        {list.updating ? null : (
          <p className="mt-1 text-[15px] font-semibold text-ink" data-testid="serviceminder-proposals-not-updated">
            What Koala last read from ServiceMinder. Automatic updates are not running, so it is not kept up to date.
          </p>
        )}
      </div>
      <ul className="divide-y divide-solid divide-line" aria-label="Proposals from ServiceMinder">
        {list.items.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3" data-sm-proposal={p.id}>
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="text-[18px] font-bold text-ink [overflow-wrap:anywhere]">{p.customer ?? 'No name in ServiceMinder'}</p>
              <p className="text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]">
                {[p.title ?? p.serviceName, p.address].filter(Boolean).join(' · ') || `Proposal ${p.id}`}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5">
                {p.acceptedOn ? (
                  <Tag tone="signed">{`Accepted ${formatYmd(p.acceptedOn, today)}`}</Tag>
                ) : (
                  <Tag tone="viewed">{p.status ?? 'Open'}</Tag>
                )}
                {p.acceptedOn && p.status && !/^accepted$/i.test(p.status) ? <Tag tone="line">{p.status}</Tag> : null}
                {p.proposalDate ? <span className="text-[14px] font-medium text-ink-3">{`Written ${formatYmd(p.proposalDate, today)}`}</span> : null}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              <span className="gauge-m text-[22px] whitespace-nowrap text-ink">
                <span className="sr-only">Total </span>
                {p.total === null ? (
                  <span className="text-[15px] font-semibold text-ink-3">{list.updating ? 'Total being read' : 'Total not known'}</span>
                ) : (
                  formatMoney(p.total, { cents: 'always' })
                )}
              </span>
              {staff && p.jobId ? (
                <Link href={`/jobs/${p.jobId}`} prefetch={false} className="inline-flex min-h-12 items-center font-bold text-ink underline underline-offset-4">
                  Its job
                </Link>
              ) : null}
              {staff && p.clientUrl ? (
                <a href={p.clientUrl} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'ghost', size: 'sm' }, 'no-underline')} aria-label={`The customer's copy of proposal ${p.id}`}>
                  <Icon icon={FileText} size="s" />
                  Customer&apos;s copy
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {list.total > list.items.length ? (
        <p className="text-[15px] font-medium text-ink-2">{`Showing the newest ${list.items.length} of ${list.total}.`}</p>
      ) : null}
    </Card>
  );
}

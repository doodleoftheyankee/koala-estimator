// The printed ServiceMinder proposal (/jobs/<id>/proposal): what the office hands or sends the
// customer, in the proposal design the owner approved. The band with the Koala Insulation logo, the
// title, the customer and the house; the house drawing with a numbered marker on each spot of the work
// and its legend; each proposal sold on the job with its lines (numbered like the drawing; a rebate as
// minus; what a change order took off crossed out at its price), its tax and its total; the sold price
// all told; and the franchise's contact details from its settings. The numbers are the office's sold
// card's (lib/proposals/print.ts). On screen, above the sheet, the office's own notes (print:hidden):
// what is left off the paper and why, and the Print button. No hooks: the server renders it.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Banner } from '@/components/daymark/Banner';
import { cx } from '@/components/daymark/cx';
import { SignLabel } from '@/components/daymark/Gauge';
import { Tag } from '@/components/daymark/StatusBadge';
import { Icon, Minus } from '@/components/daymark/icons';
import { HouseDrawing } from '@/components/house/HouseDrawing';
import { HouseLegend, NumberBadge } from '@/components/house/HouseLegend';
import { PageHeader } from '@/components/shell';
import { KOALA_LOGO_SRC } from '@/lib/brand';
import { formatPhone } from '@/lib/format';
import { drawingSentence } from '@/lib/house/markers';
import type { UnreadEntry } from '@/lib/proposals/data';
import { NOT_SHOWN, printMoney, type PrintBlock, type PrintLine, type PrintModel } from '@/lib/proposals/print';
import type { Branding } from '@/lib/quotes/model';
import { bandIsCover } from './cover';
import { PrintButton } from './PrintButton';

export interface PrintPageProps {
  jobId: string;
  /** The job's customer and house as the job page names them (when the proposal does not). */
  job: { customer: string; address: string };
  /** The franchise's branding from its settings (null: they could not be read). */
  branding: Branding | null;
  /** The printed proposal; null when the job holds no booking or its proposals could not be read. */
  model: PrintModel | null;
  /** Why the proposals could not be read, when they could not. */
  error: string | null;
}

/**
 * A line on the paper: its number (or a struck mark), its heading (what it is) and words, how much,
 * what the ticket calls it when the heading is not that ("On the ticket as Sales", as the approved
 * design and the crew's tech sheet say it), and its price.
 */
function Row({ l }: { l: PrintLine }) {
  return (
    <li
      className="proposal-row grid grid-cols-[30px_minmax(0,1fr)_auto] items-start gap-x-3 py-3"
      data-line={l.key}
      data-n={l.n ?? undefined}
      data-spot={l.spot ?? ''}
      data-kind={l.kind}
      data-struck={l.struck ? 'true' : undefined}
    >
      {l.n !== null ? (
        <NumberBadge n={l.n} tone="lime" size={28} />
      ) : l.struck ? (
        <span aria-hidden="true" className="inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-solid border-line-strong text-ink-3">
          <Icon icon={Minus} size="xs" />
        </span>
      ) : (
        <span aria-hidden="true" />
      )}
      <span className="min-w-0">
        {l.n !== null ? <span className="sr-only">{l.n}. </span> : null}
        <span className={cx('block text-[16px] leading-snug font-extrabold [overflow-wrap:anywhere]', l.struck ? 'text-ink-3 line-through' : 'text-ink')}>{l.heading}</span>
        {l.description ? <span className={cx('mt-0.5 block text-[15px] leading-snug font-medium [overflow-wrap:anywhere]', l.struck ? 'text-ink-3 line-through' : 'text-ink-2')}>{l.description}</span> : null}
        {l.quantity || l.struck || l.kind === 'taken_off' ? (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            {l.quantity ? <span className={cx('rounded-full px-2.5 py-0.5 text-[13.5px] font-bold', l.struck ? 'bg-draft-fill text-ink-3 line-through' : 'bg-hivis-wash text-ink')}>{/^[\d,.]+$/.test(l.quantity) ? `×${l.quantity}` : l.quantity}</span> : null}
            {l.struck ? <Tag tone="draft" wrap>Taken off by a change order</Tag> : null}
            {l.kind === 'taken_off' ? <Tag tone="draft">Taken off</Tag> : null}
          </span>
        ) : null}
        {l.ticketAs ? <span className="mt-1 block text-[13.5px] leading-snug font-semibold [overflow-wrap:anywhere] text-ink-3">On the ticket as {l.ticketAs}</span> : null}
      </span>
      <span
        className={cx('gauge-m pt-0.5 text-right text-[19px] whitespace-nowrap', l.struck ? 'text-ink-3 line-through' : l.price !== null && l.price < 0 ? 'text-save' : 'text-ink')}
        data-testid="print-price"
      >
        {printMoney(l.price)}
      </span>
    </li>
  );
}

function Block({ b }: { b: PrintBlock }) {
  return (
    <section className="proposal-block mt-7 first:mt-0" aria-labelledby={`proposal-${b.id}`} data-proposal={b.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b-2 border-solid border-ink pb-2">
        <div className="min-w-0">
          {b.changeOrder || b.bundled ? <SignLabel tone="ink-3">{b.changeOrder ? 'Change order' : 'With the proposal'}</SignLabel> : null}
          <h3 id={`proposal-${b.id}`} className="text-[20px] leading-tight font-extrabold [overflow-wrap:anywhere] text-ink">
            {b.title}
          </h3>
          {b.service ? <p className="text-[15px] font-semibold text-ink-2">{b.service}</p> : null}
        </div>
        <p className="text-[14.5px] font-semibold text-ink-2">
          Proposal {b.id}
          {b.date ? ` · ${b.date}` : ''}
        </p>
      </div>
      {b.lines.length ? (
        <ul className="divide-y divide-line" aria-label={`Lines of ${b.title}`}>
          {b.lines.map((l) => (
            <Row key={l.key} l={l} />
          ))}
        </ul>
      ) : null}
      {b.linesMissing ? <p className="py-3 text-[15px] font-medium text-ink-2">The lines of this proposal are not in Koala yet.</p> : null}
      <dl className="proposal-row border-t border-solid border-line pt-2">
        {b.tax !== null ? (
          <div className="flex items-baseline justify-between gap-3 py-1">
            <dt className="text-[15px] font-bold text-ink-2">Tax</dt>
            <dd className="gauge-m text-[18px] text-ink">{printMoney(b.tax)}</dd>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between gap-3 py-1">
          <dt className="text-[17px] font-extrabold text-ink">{b.changeOrder ? 'Change order total' : 'Total'}</dt>
          <dd className="gauge text-[30px] text-ink" data-testid="print-proposal-total">
            {b.totalText}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** While no update reads ServiceMinder, what is not read yet waits for this (the sold card's words). */
const WHEN_UPDATES_RUN = 'once automatic updates from ServiceMinder run';
/** Why a link could not be read while updates run (the sold card's words). */
const NOT_GETTING_THROUGH = 'the automatic updates do not get through ServiceMinder’s appointment list right now.';
/** A link in the notes: a full 48 px tap target, in its sentence. */
const NOTE_LINK = 'inline-flex min-h-12 items-center font-bold underline underline-offset-4';

/** Why a proposal Koala does not have is not printed, as the sold card words it (refused, being read, or waiting for updates). */
function unreadNote(u: UnreadEntry, updating: boolean): string {
  if (u.refused) return `Proposal #${u.id} is not printed: ServiceMinder ${u.via === 'root' ? 'says this job was booked from it' : 'has it'}, but refused to send it.${updating ? ' Koala asks again once a day.' : ''}`;
  return `Proposal #${u.id} is not in Koala yet, so it is not printed. ${updating ? 'It comes with the next update from ServiceMinder.' : `Koala reads it ${WHEN_UPDATES_RUN}.`}`;
}

/**
 * Why a proposal sold on the job prints none of its lines, as the sold card words it (refused, no longer
 * in ServiceMinder, being read, or waiting for updates), and that the paper is not ready to hand over:
 * it says its lines are not in Koala yet and its total is not known. When Koala holds lines it read
 * before ServiceMinder changed the proposal, the note says so: those may not be its lines any more.
 */
function linesMissingNote(b: PrintBlock, updating: boolean): string {
  const changed = b.linesChanged ? ' ServiceMinder changed it after Koala read its lines, so the lines Koala has may not be its lines any more.' : '';
  const why =
    b.linesNote === 'gone'
      ? 'ServiceMinder no longer has this proposal: its lines cannot be read.'
      : b.linesNote === 'refused'
        ? `ServiceMinder refused to send its lines.${updating ? ' Koala asks again once a day.' : ''}`
        : updating
          ? 'Its lines come with the next update from ServiceMinder.'
          : `Its lines are read ${WHEN_UPDATES_RUN}.`;
  const paper = b.linesNote === 'gone' ? 'The paper lists none of its lines and says its total is not known.' : 'Until then the paper lists none of its lines and says its total is not known: wait for them before you hand it to the customer.';
  return `Proposal ${b.id} (${b.title}):${changed} ${why} ${paper}`;
}

/**
 * The office's notes above the sheet, never on the paper: what the paper leaves out and why, and only
 * what holds (the paper says "Not known" wherever the sold price is not known).
 */
function ScreenNotes({ model, jobId }: { model: PrintModel; jobId: string }) {
  const notes: ReactNode[] = [];
  for (const l of model.left) {
    notes.push(
      <li key={`left-${l.id}`}>
        {`Proposal ${l.id} (${l.title}) is not printed. ${l.why}`}
        {l.jobId ? (
          <>
            {' '}
            <Link href={`/jobs/${l.jobId}`} className={NOTE_LINK}>
              Open that job
            </Link>
          </>
        ) : null}
      </li>,
    );
  }
  for (const b of model.blocks) if (b.linesMissing) notes.push(<li key={`lines-${b.id}`}>{linesMissingNote(b, model.updating)}</li>);
  for (const u of model.unread) notes.push(<li key={`unread-${u.id}`}>{unreadNote(u, model.updating)}</li>);
  if (model.linksReading) {
    notes.push(
      <li key="links-reading">Which proposal one install of this job was booked from is being read, so this paper may be missing a proposal. It shows on the job page after the next update.</li>,
    );
  }
  if (model.linksNotRead) {
    notes.push(<li key="links-not-read">{`Koala could not read which proposal one install of this job was booked from: ${NOT_GETTING_THROUGH} This paper may be missing a proposal: check the job page.`}</li>);
  }
  if (model.officeOnly.length) {
    notes.push(
      <li key="office-only">
        {`Proposal ${model.officeOnly.join(', ')} has a line ServiceMinder marks internal, with an amount. Internal lines never print, and neither does a total that counts one, so it cannot be worked out from the lines: the paper says "${NOT_SHOWN}". The customer's own ServiceMinder copy shows the total.`}
      </li>,
    );
  }
  // What is left: a sold price not known (the paper says "Not known"). A proposal whose lines are not in
  // Koala has its own note above.
  if (!model.complete && !notes.length) notes.push(<li key="unknown">The sold price is not known yet: the paper says so.</li>);
  if (!notes.length) return null;
  return (
    <Banner tone="info" title="Before you print" className="print:hidden" live={false}>
      <ul className="mt-1 list-disc space-y-1 pl-5" data-testid="print-notes">
        {notes}
      </ul>
      <p className="mt-2">
        The job page has every proposal on this job:{' '}
        <Link href={`/jobs/${jobId}`} className={NOTE_LINK}>
          back to the job
        </Link>
        .
      </p>
    </Banner>
  );
}

export function ProposalPrint({ jobId, job, branding, model, error }: PrintPageProps) {
  const back = { href: `/jobs/${jobId}`, label: 'Back to the job' };
  const blocks = model?.blocks ?? [];
  if (!blocks.length) {
    return (
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 md:px-6">
        <PageHeader back={back} title="Print proposal" description={job.customer} />
        {error ? (
          <Banner tone="bad" title="Could not load the proposals">
            {error}
          </Banner>
        ) : (
          <p className="text-[17px] font-medium text-ink-2" data-testid="print-none">
            This job has no ServiceMinder proposal sold on it, so there is nothing to print.{' '}
            <Link href={back.href} className={cx(NOTE_LINK, 'text-ink')}>
              Back to the job
            </Link>
          </p>
        )}
        {model ? <ScreenNotes model={model} jobId={jobId} /> : null}
      </main>
    );
  }
  const first = blocks[0]!;
  const customer = model?.customer?.name ?? job.customer;
  const address = model?.customer?.address ?? job.address;
  const contact = branding ? [branding.phone ? formatPhone(branding.phone) : null, branding.email, branding.website].filter((x): x is string => !!x) : [];
  // The house is drawn when a line names a spot on it. The band with it is the paper's cover page, one
  // page at most (./cover.ts, app/globals.css): worked out from the band's own words and its legend.
  // With no house the band is a heading and the work follows it; with a legend too long for a cover,
  // the legend starts the next page and the work follows it there.
  const number = `ServiceMinder proposal ${first.id}${first.date ? ` · ${first.date}` : ''}`;
  const drawn = !!model && model.markers.length > 0;
  const cover = !!model && bandIsCover(model.markers, model.legend, { company: branding?.company ?? null, contact: contact.join(' · ') || null, customer, address, number });
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 md:px-6 print:max-w-none print:space-y-0 print:p-0">
      <div className="space-y-4 print:hidden">
        <PageHeader
          back={back}
          title="Print proposal"
          description="The customer's copy of what was sold in ServiceMinder, in Koala's proposal design: the same lines and prices as the job page."
          actions={<PrintButton />}
        />
        {model ? <ScreenNotes model={model} jobId={jobId} /> : null}
      </div>

      <article className="proposal-print overflow-hidden rounded-[22px] border border-solid border-line bg-surface text-ink print:rounded-none print:border-0" data-testid="print-proposal" data-theme="day" data-register="quiet">
        <header className="band-bg px-6 pt-6 pb-7 text-on-band sm:px-8" data-cover={cover ? 'true' : undefined}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="inline-flex rounded-2xl bg-logo-plate px-3.5 py-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- the franchise's logo (an https address) or the Koala Insulation logo */}
              <img src={branding?.logoUrl ?? KOALA_LOGO_SRC} alt={branding?.company ?? 'Koala Insulation'} className="block h-14 w-auto max-w-[10rem] object-contain" />
            </span>
            {branding ? (
              <div className="min-w-0 [overflow-wrap:anywhere] sm:text-right print:text-right">
                <p className="text-[17px] font-extrabold text-on-band">{branding.company}</p>
                {contact.length ? <p className="text-[14.5px] font-semibold text-on-band-2">{contact.join(' · ')}</p> : null}
              </div>
            ) : null}
          </div>
          <h1 className="mt-5 text-[34px] leading-[1.05] font-extrabold tracking-[-0.02em] text-on-band sm:text-[40px]">Your home comfort proposal</h1>
          <p className="mt-2 text-[17px] font-medium [overflow-wrap:anywhere] text-on-band-2">
            For <strong className="font-extrabold text-on-band">{customer}</strong>
            {address ? <span className="block">{address}</span> : null}
          </p>
          <p className="mt-2 text-[15px] font-medium text-on-band-2" data-testid="print-proposal-number">
            ServiceMinder proposal <b className="font-bold text-on-band">{first.id}</b>
            {first.date ? <span> · {first.date}</span> : null}
          </p>
          {model && drawn ? (
            <div className="proposal-house mt-6">
              <HouseDrawing markers={model.markers} />
              <HouseLegend legend={model.legend} tone="lime" />
            </div>
          ) : null}
        </header>

        <div className="px-6 py-7 sm:px-8">
          <h2 className="text-[24px] leading-tight font-extrabold text-ink">What we&rsquo;ll do in your home</h2>
          <p className="mt-1 text-[15.5px] font-medium text-ink-2">{(model && drawingSentence(model.blocks.flatMap((b) => b.lines), model.markers)) ?? 'The work, as your proposal lists it.'}</p>
          <div className="mt-5">
            {blocks.map((b) => (
              <Block key={b.id} b={b} />
            ))}
          </div>
          {model?.showTotal ? (
            <div className="proposal-row mt-6 flex items-baseline justify-between gap-3 rounded-[16px] bg-sunken px-5 py-4">
              <span className="text-[19px] font-extrabold text-ink">Total for this job</span>
              <span className="gauge text-[40px] text-ink" data-testid="print-total">
                {model.totalText}
              </span>
            </div>
          ) : null}
        </div>

        {branding ? (
          <footer className="proposal-row border-t border-solid border-line px-6 py-5 text-[14.5px] font-medium [overflow-wrap:anywhere] text-ink-2 sm:px-8" data-testid="print-footer">
            <p className="font-extrabold text-ink">{branding.company}</p>
            {contact.length ? <p>{contact.join(' · ')}</p> : null}
            {branding.license ? <p>License {branding.license}</p> : null}
          </footer>
        ) : null}
      </article>
    </main>
  );
}

import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { Alert, Badge, Card, Field, Input, Select, Textarea } from '@/components/ui';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { formatDateTime, formatMoney, formatPhone, formatTime, num, pct } from '@/lib/format';
import { Ban, Banner, ButtonLink, CalendarCheck, CircleDashed, Download, Icon, jobBadgeStatus, Mail, PencilLine, Phone, ShieldCheck, StatusBadge, Tag } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { FactStrip } from '@/components/office';
import { UNIT_LABELS } from '@/lib/jobs/crew';
import { formatNyDateTime, formatYmd, nyDate } from '@/lib/jobs/dates';
import { compareActuals, costTotals, HOURS_OVERLAP_TEXT, signedOption, verifyBlocker, type CompareRow, type OfficeActual } from '@/lib/jobs/office';
import { allowedTransitions, JOB_STATUS_LABELS, REOPEN_LABEL, VERIFIED_STATUS_TEXT, type JobStatus } from '@/lib/jobs/status';
import { formatVariance, varianceTone } from '@/lib/jobs/variance';
import type { ProductCode, ProductUnit } from '@/lib/pricing';
import { ActionForm, ToggleInput } from '../../admin/pricing/ActionForm';
import { NumberField, TextField } from '../../admin/pricing/fields';
import { changeStatus, linkQuote, saveActual, saveCrewNotes, saveSchedule, setExcluded, splitBooking, unlinkQuote, unverifyActuals, verifyActuals } from '../actions';
import { loadCrewCopy, loadCrews, loadFollowsServiceMinder, loadJob, loadPossibleQuotes, type JobDetail } from '../data';
import { BOOKED_TAG, bookingAddress, bookingFlagAction, bookingFlagText, followsBooking, FOLLOWS_BOOKING_TEXT, splittableBookings, type JobBooking } from '@/lib/jobs/booked';
import { matchText, type PossibleMatch, type WaitingQuote } from '@/lib/jobs/waiting';
import { CREW_NOTES_MAX } from '@/lib/jobs/forms';
import { dayText, isBookedOnly, jobDays, jobLoadList, qtyText } from '@/lib/jobs/loadList';
import type { CrewJob } from '@/lib/jobs/crew';
import { BlowerDoorCard } from './BlowerDoorCard';
import { SoldCard, type ProposalInstall } from './SoldCard';
import { loadJobSold, serviceMinderContact } from '@/lib/proposals/data';
import { SourceTag } from '../../field/measure/roof/SourceTag';

export const metadata: Metadata = { title: 'Job' };

/** Costs and revenue with cents, as the actuals were entered. */
const usdCents = { format: (n: number) => formatMoney(n, { cents: 'always' }) };

const ACTION_LABEL: Record<JobStatus, string> = {
  scheduled: 'Back to scheduled',
  in_progress: 'Mark in progress',
  completed: 'Mark completed',
  cancelled: 'Cancel job',
};

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requireRole('owner', 'office');
  const { id } = await params;
  if (!z.guid().safeParse(id).success) notFound();
  const db = await createClient();
  const [{ job, error }, crews, crewCopy] = await Promise.all([loadJob(db, id), loadCrews(db), loadCrewCopy(db, id)]);
  if (!job && !error) notFound();

  if (!job) {
    return (
      <main className="@container mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-6">
        <PageHeader back={{ href: '/jobs', label: 'Jobs' }} title="This job did not load" />
        <Banner
          tone="bad"
          title="Could not load this job"
          action={
            <ButtonLink href={`/jobs/${id}`} size="sm" prefetch={false}>
              Try again
            </ButtonLink>
          }
        >
          {error}
        </Banner>
      </main>
    );
  }

  // What was sold in ServiceMinder for a booked job (its accepted proposal, lib/proposals).
  const contacts = [...new Set(job.bookings.flatMap((b) => serviceMinderContact(b.contact) ?? []))];
  const [possible, followsServiceMinder, sold] = await Promise.all([
    loadPossibleQuotes(db, job),
    loadFollowsServiceMinder(db),
    job.bookings.length ? loadJobSold(db, job.id, contacts) : Promise.resolve(null),
  ]);
  const today = nyDate(new Date());
  // A job Koala made when its quote was signed, before installs followed ServiceMinder: the quote
  // still waits for its booked install (database: job_signed_before_bookings).
  const signedBeforeBookings =
    followsServiceMinder && job.quote !== null && job.bookings.length === 0 && !job.startedAt && job.actuals.length === 0 && (job.status === 'scheduled' || job.status === 'cancelled');
  const option = signedOption(job.quote?.snapshot, job.quote?.signedTier ?? null, job.quote?.signedPrice ?? job.revenue);
  const { rows, job: jobCmp } = compareActuals({
    snapshot: job.quote?.snapshot,
    signedTier: job.quote?.signedTier ?? null,
    areas: job.areas,
    actuals: job.actuals,
    driveMinutesEstFallback: job.driveMinutesEst,
  });
  const costs = costTotals(job.actuals);
  const verifiedCount = job.actuals.filter((a) => a.verifiedAt).length;
  const fromBooking = followsBooking(job.bookings);
  const transitions = allowedTransitions(job.status, profile.role, verifiedCount, { stillBooked: fromBooking });
  // A booking ServiceMinder moved after the crew started: one button follows it (its date and crew).
  const flagAction = bookingFlagAction(job.bookingFlag, transitions);
  const badge = jobBadgeStatus({ status: job.status, scheduledStart: job.scheduledStart, actualsCount: job.actuals.length, verifiedCount });
  // A booked job with no quote in Koala: what was sold in ServiceMinder.
  const soldInServiceMinder = !job.quote ? (sold?.soldTotal ?? null) : null;
  const revenue = option?.price ?? job.revenue ?? soldInServiceMinder;
  const crewOptions = crews.filter((c) => c.active || c.id === job.crewId);
  const phoneHref = job.customer.phone ? `tel:${job.customer.phone.replace(/[^\d+]/g, '')}` : null;
  const crewName = crews.find((c) => c.id === job.crewId)?.name ?? null;

  return (
    <>
      <main className="@container mx-auto max-w-6xl space-y-5 px-4 py-6 md:px-6">
        <PageHeader back={{ href: '/jobs', label: 'Jobs' }} title={job.customer.name} meta={<StatusBadge status={badge} />} description={job.address} />
        <div className="-mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[16px] font-semibold text-ink-2">
          {phoneHref ? (
            <a href={phoneHref} className="-ml-1 inline-flex min-h-12 items-center gap-2 rounded-control px-1 font-bold text-ink underline underline-offset-4 hover:bg-sunken">
              <Icon icon={Phone} size="s" />
              {formatPhone(job.customer.phone)}
            </a>
          ) : (
            <span className="inline-flex min-h-12 items-center gap-2">
              <Icon icon={Phone} size="s" />
              No phone
            </span>
          )}
          {job.customer.email ? (
            <a href={`mailto:${job.customer.email}`} className="inline-flex min-h-12 items-center gap-2 rounded-control px-1 font-bold text-ink underline underline-offset-4 hover:bg-sunken [overflow-wrap:anywhere]">
              <Icon icon={Mail} size="s" />
              {job.customer.email}
            </a>
          ) : null}
          {job.bookings.length ? (
            <Tag tone="info" icon={CalendarCheck}>
              {BOOKED_TAG}
            </Tag>
          ) : null}
        </div>

        {job.bookingFlag ? (
          <Banner tone="warn" title={bookingFlagText(job.bookingFlag, job.status).title}>
            {bookingFlagText(job.bookingFlag, job.status).body}
            {flagAction ? (
              <div className="mt-3">
                <ActionForm action={changeStatus} readOnly={false} submitLabel={flagAction.label} submitVariant="secondary">
                  <input type="hidden" name="id" value={job.id} />
                  <input type="hidden" name="status" value={flagAction.status} />
                </ActionForm>
              </div>
            ) : null}
          </Banner>
        ) : null}
        {job.status === 'cancelled' && job.cancelledByBooking ? (
          <Banner tone="info" title="Cancelled because the booking left ServiceMinder">
            The last import no longer lists this install and no work had started. The job opens again if the booking comes back in ServiceMinder
            {job.quote ? ', with its quote. If the customer books again as a new appointment, the quote waits on Jobs for it.' : '.'}
          </Banner>
        ) : null}
        {signedBeforeBookings ? (
          <Banner tone="warn" title="Signed before installs followed ServiceMinder" id="signed-before-bookings">
            Koala made this job when the quote was signed. Installs are now scheduled in ServiceMinder, so its quote waits on Jobs under Signed, waiting for a booking. Link it there to the install booked in ServiceMinder: the booked job takes this one&apos;s place, with its notes for the crew, and the crew has the house once. Giving this job a date instead would show the crew the house twice.
          </Banner>
        ) : null}
        {job.status === 'cancelled' && !job.cancelledByBooking && !fromBooking && job.bookings.length > 0 && job.quote && !job.actuals.some((a) => a.areaId) ? (
          <Banner tone="info" title="Cancelled, and no longer in ServiceMinder" id="cancelled-quote-waits">
            Its signed quote waits on Jobs under Signed, waiting for a booking. When the customer books again, Koala puts it on the new install by itself only when the estimate was made from their ServiceMinder visit, the quote was not linked by hand, and the new install is their only one there; otherwise link it there.
          </Banner>
        ) : null}
        {job.status === 'cancelled' && !job.cancelledByBooking && fromBooking ? (
          <Banner tone="warn" title="Cancelled here, but still booked in ServiceMinder" id="cancelled-still-booked">
            ServiceMinder still has this install booked{job.scheduledStart ? ` (${formatYmd(job.scheduledStart, today)})` : ''}, and no crew sees it while it is cancelled here. If the customer cancelled, cancel the booking in ServiceMinder too. If not, reopen the job below. A change to the booking in ServiceMinder reopens it by itself. Reopened beside a job of this install booked meanwhile, the two become this one job, and whatever the crew saved on the other comes here.
          </Banner>
        ) : null}

        <FactStrip
          title="About this job"
          facts={[
            {
              key: 'option',
              label: 'Signed option',
              value: option ? (
                <span className="flex flex-col gap-1">
                  <span>{option.label}</span>
                  {option.price != null ? <span className="gauge-m text-[22px]">{formatMoney(option.price)}</span> : null}
                </span>
              ) : job.quote ? (
                '—'
              ) : soldInServiceMinder !== null ? (
                <span className="flex flex-col gap-1">
                  <span>Sold in ServiceMinder</span>
                  <span className="gauge-m text-[22px]">{formatMoney(soldInServiceMinder, { cents: 'always' })}</span>
                </span>
              ) : (
                'No quote on this job yet'
              ),
            },
            {
              key: 'quote',
              label: 'Quote',
              value: job.quote ? (
                <span className="flex flex-col gap-1">
                  <span>
                    Quote v{job.quote.version}
                    {job.quote.signedAt ? `, signed ${formatDateTime(job.quote.signedAt)}` : ''}
                  </span>
                  <a className="-my-2 inline-flex min-h-12 items-center gap-1.5 self-start rounded-control font-bold text-ink underline underline-offset-4 hover:bg-sunken" href={`/api/quotes/${job.quote.id}/pdf`} target="_blank" rel="noopener">
                    <Icon icon={Download} size="s" />
                    PDF
                  </a>
                </span>
              ) : (
                <span className="text-[15px] font-medium text-ink-2">None linked yet. Link the customer’s signed quote below.</span>
              ),
            },
            { key: 'estimator', label: 'Estimator', value: job.estimator ?? '—' },
            {
              key: 'work',
              label: 'Work',
              value: (
                <>
                  {job.startedAt ? `Started ${formatDateTime(job.startedAt)}` : 'Not started'}
                  {job.completedAt ? <span className="block">Done {formatDateTime(job.completedAt)}</span> : null}
                </>
              ),
            },
          ]}
        />

        {sold ? <SoldCard jobId={job.id} sold={sold} today={today} installs={sold.madeOfTwo ? proposalInstalls(job, today) : []} /> : null}

        <SatelliteSources areas={job.areas} />

        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <h2 className="mb-1 text-lg font-semibold text-slate-900">Crew and schedule</h2>
            <p className="mb-3 text-sm text-slate-600">
              {job.status === 'cancelled'
                ? `Cancelled${job.scheduledStart ? `: it was to start ${formatYmd(job.scheduledStart, today)}` : ''}`
                : job.scheduledStart
                  ? `Starts ${formatYmd(job.scheduledStart, today)}`
                  : 'Not scheduled yet'}
              {job.status !== 'cancelled' && job.scheduledDays ? ` · ${num(job.scheduledDays, 1)} day${job.scheduledDays === 1 ? '' : 's'}` : ''}
            </p>
            {fromBooking ? (
              <div data-testid="schedule-from-booking">
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <Item label="Crew">{crewName ?? 'No crew on the booking'}</Item>
                  <Item label="Start date">{job.scheduledStart ? formatYmd(job.scheduledStart, today) : '—'}</Item>
                  <Item label="Days">{job.scheduledDays !== null ? num(job.scheduledDays, 1) : '—'}</Item>
                </dl>
                <p className="mt-3 text-sm text-slate-700">{FOLLOWS_BOOKING_TEXT}</p>
              </div>
            ) : (
            <ActionForm action={saveSchedule} readOnly={false} submitLabel="Save schedule">
              <input type="hidden" name="id" value={job.id} />
              {/* Crew on its own row; the date keeps room for a whole date (11/18/2026) at every width. */}
              <div className="grid gap-3">
                <Field label="Crew">
                  <Select name="crew_id" defaultValue={job.crewId ?? ''}>
                    <option value="">Unassigned</option>
                    {crewOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.active ? '' : ' (inactive)'}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid grid-cols-[minmax(11.5rem,1fr)_minmax(5rem,7rem)] gap-3">
                  <Field label="Start date">
                    <Input type="date" name="scheduled_start" defaultValue={job.scheduledStart ?? ''} />
                  </Field>
                  <NumberField label="Days" name="scheduled_days" defaultValue={job.scheduledDays} required={false} />
                </div>
              </div>
            </ActionForm>
            )}
          </Card>

          <Card>
            <h2 className="mb-1 text-lg font-semibold text-slate-900">Status</h2>
            <p className="mb-3 text-sm text-slate-600">Crews start and complete jobs from the crew app. Change it here when they cannot.</p>
            {transitions.length === 0 ? (
              <p className="text-sm text-slate-500">
                {verifiedCount > 0
                  ? VERIFIED_STATUS_TEXT[profile.role === 'owner' ? 'owner' : 'office']
                  : `No status changes are possible from ${JOB_STATUS_LABELS[job.status].toLowerCase()}.`}
              </p>
            ) : null}
            <div className="space-y-3">
              {transitions.map((t) => (
                <ActionForm
                  key={t}
                  action={changeStatus}
                  readOnly={false}
                  submitLabel={job.status === 'cancelled' && t === 'scheduled' ? REOPEN_LABEL : ACTION_LABEL[t]}
                  submitVariant={t === 'cancelled' ? 'danger' : 'secondary'}
                >
                  <input type="hidden" name="id" value={job.id} />
                  <input type="hidden" name="status" value={t} />
                  {t === 'cancelled' ? (
                    <label className="flex min-h-12 items-center gap-3 text-sm text-slate-700">
                      <input type="checkbox" name="confirm" value="true" className="h-5 w-5" />
                      Yes, cancel this job (the crew stops seeing it)
                    </label>
                  ) : null}
                </ActionForm>
              ))}
            </div>
          </Card>
        </div>

        {job.bookings.length ? (
          <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
            <QuoteCard job={job} possible={possible} />
            <BookingCard job={job} today={today} />
          </div>
        ) : null}

        {/* Clear direction to the crew, and exactly what they load at the shop (the crew app's own list). */}
        <div className="grid gap-5 lg:grid-cols-2">
          <Card aria-labelledby="crew-notes-title">
            <h2 id="crew-notes-title" className="mb-1 text-lg font-semibold text-slate-900">
              Notes for the crew
            </h2>
            <p className="mb-3 text-sm text-slate-600">The crew sees these on the job and on their load list. Never on the customer&apos;s quote.</p>
            <div className="mb-3">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">From the estimator</p>
              {job.estimatorCrewNotes ? (
                <p className="mt-1 whitespace-pre-line text-slate-900 [overflow-wrap:anywhere]" data-testid="estimator-crew-notes">
                  {job.estimatorCrewNotes}
                </p>
              ) : (
                <p className="mt-1 text-sm text-slate-500">None. The estimator writes these on the estimate&apos;s Customer step.</p>
              )}
            </div>
            <ActionForm action={saveCrewNotes} readOnly={false} submitLabel="Save notes for the crew">
              <input type="hidden" name="id" value={job.id} />
              <Field label="From the office" hint="Added after booking: the signed estimate cannot change. The crew gets them on their next sync.">
                <Textarea name="crew_notes" rows={4} maxLength={CREW_NOTES_MAX} defaultValue={job.crewNotes ?? ''} />
              </Field>
            </ActionForm>
          </Card>

          <CrewLoadCard copy={crewCopy} scheduledStart={job.scheduledStart} today={today} />
        </div>

        <Card className="overflow-x-auto p-0">
          <div className="p-4 pb-2">
            <h2 className="text-lg font-semibold text-slate-900">Actuals vs estimate</h2>
            <p className="text-sm text-slate-600">
              Estimate = the signed option&apos;s quantities and hours. Variance: <Badge tone="green">within 10%</Badge> <Badge tone="amber">within 25%</Badge>{' '}
              <Badge tone="red">beyond</Badge>
            </p>
          </div>
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-2">Area · product</th>
                <th scope="col" className="px-3 py-2 text-right">Est. qty</th>
                <th scope="col" className="px-3 py-2 text-right">Actual</th>
                <th scope="col" className="px-3 py-2">Var.</th>
                <th scope="col" className="px-3 py-2 text-right">Est. hrs</th>
                <th scope="col" className="px-3 py-2 text-right">Actual</th>
                <th scope="col" className="px-3 py-2">Var.</th>
                <th scope="col" className="px-4 py-2">Row</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-3 text-slate-500">
                    {job.quote ? 'The signed quote has no area scope to compare.' : 'No quote on this job yet, so there is nothing to compare. The crew enters the whole job’s person-hours.'}
                  </td>
                </tr>
              ) : null}
              {rows.map((r) => (
                <tr key={r.key} className="align-middle">
                  <td className="px-4 py-2">
                    <span className="font-medium text-slate-900">{r.areaName}</span> · {r.label}
                    {r.inScope ? null : <span className="ml-1 text-xs text-slate-500">(not in quote)</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.hasMaterial ? qty(r.estQty, r.unit) : ''}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.hasMaterial ? qty(r.actualQty, r.unit) : ''}</td>
                  <td className="px-3 py-2">{r.hasMaterial ? <VarianceBadge pct={r.qtyVariance} /> : null}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.estHours !== null ? num(r.estHours, 1) : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.actualHours !== null ? num(r.actualHours, 1) : '—'}</td>
                  <td className="px-3 py-2">
                    <VarianceBadge pct={r.hoursVariance} />
                  </td>
                  <td className="px-4 py-2">
                    <RowBadge actual={r.actual} />
                  </td>
                </tr>
              ))}
              {jobCmp.showHours ? (
                <tr className="bg-slate-50/60 align-middle" data-testid="whole-job-hours">
                  <td className="px-4 py-2 font-medium text-slate-900">
                    Whole job: person-hours
                    {jobCmp.hoursOverlap ? (
                      <span className="mt-0.5 block text-xs font-normal text-amber-800" data-testid="whole-job-hours-overlap">
                        {HOURS_OVERLAP_TEXT}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums" />
                  <td className="px-3 py-2 text-right tabular-nums" />
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2 text-right tabular-nums">—</td>
                  <td className="px-3 py-2 text-right tabular-nums">{jobCmp.actualHours !== null ? num(jobCmp.actualHours, 1) : '—'}</td>
                  <td className="px-3 py-2" />
                  <td className="px-4 py-2">
                    {jobCmp.actualHours === null ? (
                      <Tag tone="warn" icon={CircleDashed}>
                        Not entered
                      </Tag>
                    ) : (
                      <RowBadge actual={jobCmp.actual} />
                    )}
                  </td>
                </tr>
              ) : null}
              <tr className="bg-slate-50/60 align-middle">
                <td className="px-4 py-2 font-medium text-slate-900">Whole job: drive min (one way) · days</td>
                <td className="px-3 py-2 text-right tabular-nums">{jobCmp.estDriveMinutes !== null ? num(jobCmp.estDriveMinutes) : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{jobCmp.actualDriveMinutes !== null ? num(jobCmp.actualDriveMinutes) : '—'}</td>
                <td className="px-3 py-2">
                  <VarianceBadge pct={jobCmp.driveVariance} />
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{jobCmp.estDays !== null ? `${num(jobCmp.estDays, 1)} d` : '—'}</td>
                <td className="px-3 py-2 text-right tabular-nums">{jobCmp.actualDays !== null ? `${num(jobCmp.actualDays, 1)} d` : '—'}</td>
                <td className="px-3 py-2">
                  <VarianceBadge pct={jobCmp.daysVariance} />
                </td>
                <td className="px-4 py-2">
                  <RowBadge actual={jobCmp.actual} />
                  {jobCmp.actualCrewSize !== null ? <span className="ml-1 text-xs text-slate-500">crew of {jobCmp.actualCrewSize}</span> : null}
                </td>
              </tr>
            </tbody>
          </table>
        </Card>

        <BlowerDoorCard db={db} jobId={job.id} estimateId={job.estimateId} label={`${job.customer.name}, ${job.address.split(',')[0] ?? ''}`.replace(/, $/, '')} />

        <div className="grid gap-5 lg:grid-cols-2">
          <Card>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">Verification</h2>
            {job.actuals.length === 0 ? (
              <p className="text-sm text-slate-600">No actuals yet. The crew enters them in the crew app, or enter them below.</p>
            ) : (
              <p className="text-sm text-slate-600">
                {verifiedCount} of {job.actuals.length} row{job.actuals.length === 1 ? '' : 's'} verified
                {verifiedCount ? ` (last by ${lastVerifier(job.actuals)})` : ''}. Verified rows are locked for the crew and feed learning unless excluded.
              </p>
            )}
            <div className="mt-3 space-y-3">
              {job.status === 'completed' && job.actuals.length > verifiedCount && verifyBlocker(rows, jobCmp) ? (
                <Alert tone="amber">{verifyBlocker(rows, jobCmp)}</Alert>
              ) : job.status === 'completed' && job.actuals.length > verifiedCount ? (
                <ActionForm action={verifyActuals} readOnly={false} submitLabel="Verify actuals">
                  <input type="hidden" name="id" value={job.id} />
                  <p className="text-sm text-slate-700">Check the numbers above against the crew&apos;s sheet and invoices first.</p>
                </ActionForm>
              ) : job.status !== 'completed' && job.actuals.length ? (
                <Alert tone="blue">Actuals can be verified once the job is completed.</Alert>
              ) : null}
              {profile.role === 'owner' && verifiedCount > 0 ? (
                <ActionForm action={unverifyActuals} readOnly={false} submitLabel="Unverify" submitVariant="danger">
                  <input type="hidden" name="id" value={job.id} />
                  <p className="text-sm text-slate-700">Owner only: unlocks the rows so they can be corrected. They leave learning until verified again.</p>
                </ActionForm>
              ) : null}
            </div>
          </Card>

          <Card>
            <h2 className="mb-2 text-lg font-semibold text-slate-900">Costs</h2>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <Item label="Material">{costs.material !== null ? usdCents.format(costs.material) : '—'}</Item>
              <Item label="Labor">{costs.labor !== null ? usdCents.format(costs.labor) : '—'}</Item>
              <Item label="Other">{costs.other !== null ? usdCents.format(costs.other) : '—'}</Item>
              <Item label="Total">{costs.total !== null ? usdCents.format(costs.total) : '—'}</Item>
              <Item label="Revenue">{revenue != null ? formatMoney(revenue, { cents: 'never' }) : '—'}</Item>
              <Item label="Gross margin">
                {costs.total !== null && revenue != null && revenue > 0 ? `${usdCents.format(revenue - costs.total)} (${pct((revenue - costs.total) / revenue, 1)})` : '—'}
              </Item>
            </dl>
            <p className="mt-2 text-xs text-slate-500">From invoices and payroll, entered per row below. Office and owner only.</p>
          </Card>
        </div>

        <section className="space-y-3" aria-labelledby="enter-actuals">
          <h2 id="enter-actuals" className="text-lg font-semibold text-slate-900">
            Enter or correct actuals
          </h2>
          {rows.map((r) => (
            <RowEditor key={r.key} jobId={job.id} row={r} />
          ))}
          <JobRowEditor jobId={job.id} actual={jobCmp.actual} hours={jobCmp.showHours} />
        </section>
      </main>
    </>
  );
}

/**
 * "What the crew loads": the job's load list as the crew app builds it (lib/jobs/loadList.ts) from
 * the crew's own copy of the job (crew_job_view), and the owner's always-bring list.
 */
function CrewLoadCard({
  copy,
  scheduledStart,
  today,
}: {
  copy: { job: Omit<CrewJob, 'actuals' | 'verified'> | null; alwaysBring: string[]; error: string | null };
  scheduledStart: string | null;
  today: string;
}) {
  const lines = copy.job ? jobLoadList(copy.job) : [];
  const days = copy.job ? jobDays(copy.job) : 1;
  const bookedOnly = copy.job ? isBookedOnly(copy.job) : false;
  // Each booking's own parts under its day when the job has more than one (a day booked on its own).
  const each = copy.job?.booking?.perBooking ?? [];
  const groups = bookedOnly
    ? each.length > 1
      ? each.map((b) => ({ day: b.days.length ? b.days.map((d) => formatYmd(d, today)).join(', ') : null, parts: b.parts }))
      : [{ day: null, parts: copy.job?.booking?.parts ?? [] }]
    : [];
  return (
    <Card aria-labelledby="crew-load-title">
      <h2 id="crew-load-title" className="mb-1 text-lg font-semibold text-slate-900">
        What the crew loads
      </h2>
      <p className="mb-3 text-sm text-slate-600">
        The signed estimate&apos;s materials, added up over its areas and rounded up to whole units: exactly what the crew app lists
        {scheduledStart ? ` for ${formatYmd(scheduledStart, today)}` : ' once the job is scheduled'}
        {days > 1 ? ` (${dayText({ day: 1, days })}: a job over several days loads on its first day)` : ''}.
      </p>
      {copy.error ? <Alert tone="red">Could not load the crew&apos;s copy of this job: {copy.error}</Alert> : null}
      {!copy.error && bookedOnly ? (
        <div data-testid="crew-load-booking-parts">
          <p className="text-sm text-slate-600">No quote on this job yet: the crew sees the booking&apos;s parts, by name (the booking gives no amounts).</p>
          {groups.map((g, gi) => (
            <div key={gi}>
              {g.day ? <p className="mt-2 text-sm font-semibold text-slate-900">{g.day}</p> : null}
              {g.parts.length ? (
                <ul className="mt-1 divide-y divide-slate-100" aria-label={g.day ? `Parts on the booking for ${g.day}` : 'Parts on the booking'}>
                  {g.parts.map((p, i) => (
                    <li key={`${i}:${p.name}`} className="flex items-baseline justify-between gap-3 py-2">
                      <span className="text-slate-900 [overflow-wrap:anywhere]">{p.name}</span>
                      {p.count > 1 ? <span className="shrink-0 font-semibold tabular-nums text-slate-900">×{p.count}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-slate-500">No parts on the booking.</p>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {!copy.error && !bookedOnly && lines.length === 0 ? (
        <p className="text-sm text-slate-500">{copy.job ? 'No materials in the signed scope.' : 'The crew does not see this job yet (it has no date, or it is cancelled).'}</p>
      ) : null}
      {lines.length ? (
        <ul className="divide-y divide-slate-100" aria-label="Materials the crew loads">
          {lines.map((l) => (
            <li key={l.key} className="flex items-baseline justify-between gap-3 py-2">
              <span className="text-slate-900">{l.name}</span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-900">{qtyText(l)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-xs font-medium uppercase tracking-wide text-slate-500">Always bring (every job)</p>
      {copy.alwaysBring.length ? (
        <p className="mt-1 text-sm text-slate-700">{copy.alwaysBring.join(' · ')}</p>
      ) : (
        <p className="mt-1 text-sm text-slate-500">Nothing set. The owner sets this list on Pricing.</p>
      )}
    </Card>
  );
}

/**
 * The signed quote on a booked job: Unlink takes it off (it waits on Jobs for its booking again), and
 * with none, the customer's possible signed quotes, each with Link. Linking sets only the job's
 * quote, estimate and price: the job, its booking, date and crew stay as they are. Owner and office.
 */
function QuoteCard({ job, possible }: { job: JobDetail; possible: Array<PossibleMatch<WaitingQuote>> }) {
  return (
    <Card aria-labelledby="quote-link-title">
      <h2 id="quote-link-title" className="mb-1 text-lg font-semibold text-slate-900">
        Signed quote
      </h2>
      <div data-testid="job-quote-link">
      {job.quote ? (
        <>
          <p className="mb-3 text-sm text-slate-600">
            Quote v{job.quote.version} is on this job: the crew works to its signed scope. If it is the wrong customer or house, unlink it. The job keeps its booking, date and crew, and the quote waits on Jobs for its own booking.
          </p>
          <ActionForm action={unlinkQuote} readOnly={false} submitLabel="Unlink quote" submitVariant="danger">
            <input type="hidden" name="job_id" value={job.id} />
          </ActionForm>
        </>
      ) : (
        <>
          <p className="mb-3 text-sm text-slate-600">
            No quote on this job yet. Koala links the customer’s signed quote by itself only when the estimate was made from their ServiceMinder estimate visit and this is the install booked for it (not a return trip or an air sealing day on its own). Otherwise check the house, then tap Link.
          </p>
          {possible.length ? (
            <ul className="divide-y divide-slate-100" aria-label="Possible matches">
              {possible.map((m) => (
                <li key={m.item.quoteId} className="flex flex-wrap items-center justify-between gap-3 py-3" data-quote={m.item.quoteId}>
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="font-semibold text-slate-900 [overflow-wrap:anywhere]">
                      {m.item.customer} · {m.item.address}
                    </p>
                    <p className="text-slate-700">
                      Quote v{m.item.version}
                      {m.item.signedAt ? `, signed ${formatDateTime(m.item.signedAt)}` : ''}
                      {m.item.signedPrice != null ? ` · ${formatMoney(m.item.signedPrice)}` : ''}
                    </p>
                    <p className="mt-1">
                      <Tag tone="info" wrap>
                        Possible match: {matchText(m.reasons)}
                      </Tag>
                    </p>
                  </div>
                  <ActionForm action={linkQuote} readOnly={false} submitLabel="Link">
                    <input type="hidden" name="job_id" value={job.id} />
                    <input type="hidden" name="quote_id" value={m.item.quoteId} />
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No signed quote matches this booking’s customer, phone, email or address.</p>
          )}
        </>
      )}
      </div>
    </Card>
  );
}

/**
 * The ServiceMinder bookings the job is made of: each with its day, time, crew and service, and
 * whether ServiceMinder still has it. Read-only: each import keeps them up to date (a job booked in
 * ServiceMinder is its bookings; the office never moves one). With more than one booked, the office
 * may make one a job of its own: a second signed quote for the house, booked the same week, then
 * goes on it (split_job_booking).
 */
function BookingCard({ job, today }: { job: JobDetail; today: string }) {
  const splittable = splittableBookings(job);
  return (
    <Card aria-labelledby="bookings-title">
      <h2 id="bookings-title" className="mb-1 text-lg font-semibold text-slate-900">
        ServiceMinder booking
      </h2>
      <p className="mb-3 text-sm text-slate-600">
        {job.status === 'cancelled'
          ? 'The install booked in ServiceMinder. The job is cancelled, so the crews do not see it.'
          : 'The install booked in ServiceMinder. The date, days and crew follow it; each import updates them.'}
      </p>
      <ul className="divide-y divide-slate-100" aria-label="Bookings of this job" data-testid="job-bookings">
        {job.bookings.map((b) => (
          <li key={b.id} className="py-3" data-booking={b.id}>
            <BookingLine booking={b} today={today} />
            {splittable.has(b.id) ? (
              <div className="mt-2">
                <ActionForm action={splitBooking} readOnly={false} submitLabel="Make it a job of its own" submitVariant="secondary">
                  <input type="hidden" name="job_id" value={job.id} />
                  <input type="hidden" name="appointment_id" value={b.id} />
                </ActionForm>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {splittable.size ? (
        <p className="mt-2 text-sm text-slate-600">
          A second signed quote for this house, booked on another of these days? Make that day a job of its own, then link the quote there. Koala never puts the two back together.
        </p>
      ) : null}
    </Card>
  );
}

/**
 * The installs of a job made of two, for a proposal the office puts on it: each booking the job holds
 * (still booked, or any once the crew started), by its day and service.
 */
function proposalInstalls(job: JobDetail, today: string): ProposalInstall[] {
  return job.bookings.filter((b) => b.active || job.startedAt).map((b) => ({ id: b.id, label: `${formatYmd(nyDate(b.startsAt), today)} · ${b.service}` }));
}

function BookingLine({ booking: b, today }: { booking: JobBooking; today: string }) {
  const address = bookingAddress(b);
  return (
    <div className="min-w-0 flex-1 text-sm">
      <p className="font-semibold text-slate-900">
        {formatYmd(nyDate(b.startsAt), today)} · {formatTime(b.startsAt)}
        {b.crew ? ` · ${b.crew}` : ' · no crew'}
      </p>
      <p className="text-slate-700 [overflow-wrap:anywhere]">
        {b.service}
        {b.customer.name ? ` · ${b.customer.name}` : ''}
        {address ? ` · ${address}` : ''}
      </p>
      {b.active ? null : (
        <p className="mt-1">
          <Tag tone="warn" icon={Ban}>
            {b.removed ? 'No longer in ServiceMinder' : 'Not an install'}
          </Tag>
        </p>
      )}
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-slate-900">{children}</dd>
    </div>
  );
}

const qty = (n: number | null, unit: ProductUnit | null) => (n === null ? '—' : `${num(n, 1)}${unit ? ` ${UNIT_LABELS[unit]}` : ''}`);

function VarianceBadge({ pct }: { pct: number | null }) {
  const tone = varianceTone(pct);
  return tone ? <Badge tone={tone}>{formatVariance(pct)}</Badge> : <span className="text-slate-400">—</span>;
}

/** One actuals row's state: icon + word + colour, Verified as on the job's own badge. */
function RowBadge({ actual }: { actual: OfficeActual | null }) {
  if (!actual)
    return (
      <Tag tone="warn" icon={CircleDashed}>
        Not entered
      </Tag>
    );
  if (actual.excluded)
    return (
      <Tag tone="draft" icon={Ban}>
        Excluded
      </Tag>
    );
  if (actual.verifiedAt)
    return (
      <Tag tone="ok" icon={ShieldCheck}>
        Verified
      </Tag>
    );
  return (
    <Tag tone="info" icon={PencilLine}>
      Entered
    </Tag>
  );
}

function lastVerifier(actuals: OfficeActual[]): string {
  const last = actuals.filter((a) => a.verifiedAt).sort((a, b) => (b.verifiedAt ?? '').localeCompare(a.verifiedAt ?? ''))[0];
  return last ? `${last.verifiedBy ?? 'someone'}, ${formatNyDateTime(last.verifiedAt!)}` : '';
}

function Entered({ actual }: { actual: OfficeActual | null }) {
  if (!actual) return <span className="text-xs text-slate-500">Not entered yet</span>;
  return (
    <span className="text-xs text-slate-500">
      Entered by {actual.enteredBy ?? 'unknown'}
      {actual.enteredAt ? `, ${formatNyDateTime(actual.enteredAt)}` : ''}
      {actual.verifiedAt ? ` · verified by ${actual.verifiedBy ?? 'unknown'}` : ''}
    </span>
  );
}

/** A verified row's numbers are shown, not edited (and not sent: its save writes costs only). */
function Locked({ value, label }: { value: string | number | null; label: string }) {
  return (
    <div>
      <p className="text-sm text-slate-500">{label}</p>
      <p className="min-h-12 whitespace-pre-line py-3 font-medium text-slate-900">{value === null || value === '' ? '—' : value}</p>
    </div>
  );
}

/** Notes keep the crew's line breaks. */
function NotesField({ defaultValue }: { defaultValue: string | null | undefined }) {
  return (
    <Field label="Notes" className="col-span-full">
      <Textarea name="notes" rows={3} maxLength={2000} defaultValue={defaultValue ?? ''} />
    </Field>
  );
}

function CostFields({ actual }: { actual: OfficeActual | null }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <NumberField label="Material cost" name="material_cost" prefix="$" defaultValue={actual?.materialCost} required={false} />
      <NumberField label="Labor cost" name="labor_cost" prefix="$" defaultValue={actual?.laborCost} required={false} />
      <NumberField label="Other cost" name="other_cost" prefix="$" defaultValue={actual?.otherCost} required={false} />
    </div>
  );
}

function RowEditor({ jobId, row }: { jobId: string; row: CompareRow }) {
  const a = row.actual;
  const locked = Boolean(a?.verifiedAt);
  const unit = row.unit ? UNIT_LABELS[row.unit] : 'units';
  return (
    <Card>
      <details>
        <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-900">
            {row.areaName} · {row.label}
          </span>
          <span className="flex items-center gap-2">
            <RowBadge actual={a} />
            <span className="text-sm font-semibold text-brand-800">Edit</span>
          </span>
        </summary>
        <div className="mt-3 space-y-4">
          <Entered actual={a} />
          <ActionForm action={saveActual} readOnly={false} submitLabel={a ? 'Save row' : 'Add actuals'}>
            <Hidden jobId={jobId} id={a?.id ?? null} areaId={row.areaId} product={row.product} unit={row.unit} />
            {locked ? (
              <div className="grid gap-3 sm:grid-cols-3">
                {row.hasMaterial ? <Locked value={a?.materialQty ?? null} label={`${unit} used`} /> : null}
                <Locked value={a?.hours ?? null} label="Person-hours" />
                <Locked value={a?.notes ?? null} label="Notes" />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-3">
                {row.hasMaterial ? (
                  <NumberField
                    label={`${unit[0]!.toUpperCase()}${unit.slice(1)} used`}
                    name="material_qty"
                    defaultValue={a?.materialQty}
                    placeholder={row.estQty !== null ? String(row.estQty) : undefined}
                    required={false}
                  />
                ) : null}
                <NumberField label="Person-hours" name="hours" defaultValue={a?.hours} placeholder={row.estHours !== null ? String(row.estHours) : undefined} required={false} />
                <NotesField defaultValue={a?.notes} />
              </div>
            )}
            <CostFields actual={a} />
          </ActionForm>
          {a ? <ExcludeForm jobId={jobId} actual={a} /> : null}
        </div>
      </details>
    </Card>
  );
}

function JobRowEditor({ jobId, actual, hours }: { jobId: string; actual: OfficeActual | null; hours: boolean }) {
  const locked = Boolean(actual?.verifiedAt);
  return (
    <Card>
      <details>
        <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-900">Whole job: drive, days, crew size{hours ? ', person-hours' : ''}, other costs</span>
          <span className="flex items-center gap-2">
            <RowBadge actual={actual} />
            <span className="text-sm font-semibold text-brand-800">Edit</span>
          </span>
        </summary>
        <div className="mt-3 space-y-4">
          <Entered actual={actual} />
          <ActionForm action={saveActual} readOnly={false} submitLabel={actual ? 'Save row' : 'Add actuals'}>
            <Hidden jobId={jobId} id={actual?.id ?? null} areaId={null} product={null} unit={null} />
            {locked ? (
              <div className="grid gap-3 sm:grid-cols-4">
                <Locked value={actual?.driveMinutes ?? null} label="Drive, one way (min)" />
                <Locked value={actual?.days ?? null} label="Days on site" />
                <Locked value={actual?.crewSize ?? null} label="Crew size" />
                {hours ? <Locked value={actual?.hours ?? null} label="Person-hours" /> : null}
                <Locked value={actual?.notes ?? null} label="Notes" />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-4">
                <NumberField label="Drive, one way (min)" name="drive_minutes" defaultValue={actual?.driveMinutes} required={false} />
                <NumberField label="Days on site" name="days" defaultValue={actual?.days} required={false} />
                <NumberField label="Crew size" name="crew_size" integer defaultValue={actual?.crewSize} required={false} />
                {hours ? <NumberField label="Person-hours" name="hours" defaultValue={actual?.hours} required={false} /> : null}
                <NotesField defaultValue={actual?.notes} />
              </div>
            )}
            <CostFields actual={actual} />
          </ActionForm>
          {actual ? <ExcludeForm jobId={jobId} actual={actual} /> : null}
        </div>
      </details>
    </Card>
  );
}

function Hidden({ jobId, id, areaId, product, unit }: { jobId: string; id: string | null; areaId: string | null; product: ProductCode | null; unit: ProductUnit | null }) {
  return (
    <>
      <input type="hidden" name="job_id" value={jobId} />
      <input type="hidden" name="id" value={id ?? ''} />
      <input type="hidden" name="area_id" value={areaId ?? ''} />
      <input type="hidden" name="product" value={product ?? ''} />
      <input type="hidden" name="material_unit" value={unit ?? ''} />
    </>
  );
}

function ExcludeForm({ jobId, actual }: { jobId: string; actual: OfficeActual }) {
  return (
    <ActionForm action={setExcluded} readOnly={false} submitLabel="Save learning setting">
      <input type="hidden" name="job_id" value={jobId} />
      <input type="hidden" name="id" value={actual.id} />
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <ToggleInput name="exclude" label="Exclude from learning" hint="For callbacks, rework or anything unusual" defaultChecked={actual.excluded} />
        <TextField label="Reason (required to exclude)" name="reason" defaultValue={actual.excludeReason} placeholder="e.g. callback to fix a missed bay" />
      </div>
    </ActionForm>
  );
}

/**
 * Where the estimate's satellite numbers came from (the estimate's roofSources, P1-A): each area
 * whose size is still the lookup's, with the same tag and line the estimator saw on the area. Shown
 * only when an area has one; a wall run or a band length is shown as kept (its height is the estimator's).
 */
function SatelliteSources({ areas }: { areas: JobDetail['areas'] }) {
  // A wall run or a rim joist's band is a length in the area's Measure (its height is the estimator's to change).
  const shown = areas.filter((a) => a.source && (a.source.pick === 'wall_run' || a.source.pick === 'band' || a.source.value === a.sqft));
  if (!shown.length) return null;
  return (
    <Card aria-labelledby="sources-title">
      <h2 id="sources-title" className="mb-1 text-lg font-semibold text-slate-900">
        Where the sizes came from
      </h2>
      <p className="mb-3 text-sm text-slate-600">From the satellite lookup on the estimate.</p>
      <ul className="space-y-4">
        {shown.map((a) => (
          <li key={a.id} data-area-source={a.id}>
            <p className="font-medium text-slate-900">
              {a.name}
              {a.sqft !== null ? ` · ${num(a.sqft)} sq ft` : ''}
            </p>
            <SourceTag source={a.source!} jobType={a.jobType} className="mt-1" />
          </li>
        ))}
      </ul>
    </Card>
  );
}

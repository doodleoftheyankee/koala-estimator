// "Signed, waiting for a booking" on Jobs (owner and office), when installs are scheduled in
// ServiceMinder: each signed quote not yet on a booked job, and the booked jobs it may be for
// ("Possible match", lib/jobs/waiting.ts), each with a one-tap Link. Not a job: no crew sees it.
import Link from 'next/link';
import { ButtonLink, Download, Icon, SectionHead, Tag } from '@/components/daymark';
import { formatDateTime, formatMoney } from '@/lib/format';
import { dayLabel } from '@/lib/jobs/dates';
import { matchText, possibleJobs, type OpenBookedJob, type WaitingQuote } from '@/lib/jobs/waiting';
import { ActionForm } from '../admin/pricing/ActionForm';
import { linkQuote } from './actions';

export const WAITING_HINT =
  'Signed in Koala. A quote becomes a job’s scope once it is on the install booked in ServiceMinder: Koala links it by itself only when the estimate was made from the customer’s ServiceMinder estimate visit and one install was booked for it since (an install or retrofit, not a return trip or an air sealing day on its own); otherwise check the house and tap Link. No crew sees these until then.';

export function WaitingSection({ quotes, jobs, today }: { quotes: readonly WaitingQuote[]; jobs: readonly OpenBookedJob[]; today: string }) {
  if (quotes.length === 0) return null;
  return (
    <section className="space-y-3" aria-labelledby="waiting-title" data-testid="waiting-for-booking">
      <SectionHead id="waiting-title" count={quotes.length}>
        Signed, waiting for a booking
      </SectionHead>
      <p className="text-[15px] font-medium text-ink-2">{WAITING_HINT}</p>
      <ul className="plate divide-y divide-solid divide-line" aria-label="Signed quotes waiting for a booking">
        {quotes.map((q) => {
          const matches = possibleJobs(q, jobs);
          return (
            <li key={q.quoteId} className="space-y-3 p-4" data-waiting-quote={q.quoteId}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[17px] font-bold text-ink [overflow-wrap:anywhere]">{q.customer}</p>
                  <p className="text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]">{q.address}</p>
                  <p className="text-[15px] font-medium text-ink-2">
                    Quote v{q.version}
                    {q.signedAt ? `, signed ${formatDateTime(q.signedAt)}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {q.signedPrice != null ? <span className="gauge-m text-[22px] whitespace-nowrap text-ink">{formatMoney(q.signedPrice)}</span> : null}
                  <a
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-control font-bold text-ink underline underline-offset-4 hover:bg-sunken"
                    href={`/api/quotes/${q.quoteId}/pdf`}
                    target="_blank"
                    rel="noopener"
                  >
                    <Icon icon={Download} size="s" />
                    PDF
                  </a>
                </div>
              </div>
              {q.cancelledJobId ? (
                <p className="text-[15px] font-medium text-ink-2">
                  Its job was cancelled, and ServiceMinder no longer has the booking.{' '}
                  <Link href={`/jobs/${q.cancelledJobId}`} prefetch={false} className="font-bold text-ink underline underline-offset-4">
                    The cancelled job
                  </Link>
                </p>
              ) : null}
              {q.signedJobId ? (
                <p className="text-[15px] font-medium text-ink-2">
                  Signed before installs followed ServiceMinder, so Koala made{' '}
                  <Link href={`/jobs/${q.signedJobId}`} prefetch={false} className="font-bold text-ink underline underline-offset-4">
                    a job for it
                  </Link>{' '}
                  then. Link puts the quote on the install booked in ServiceMinder, in that job&apos;s place: the crew has the house once.
                </p>
              ) : null}
              {matches.length ? (
                <ul className="space-y-3" aria-label={`Possible matches for ${q.customer}`}>
                  {matches.map((m) => (
                    <li key={m.item.jobId} className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-sunken p-3" data-possible-job={m.item.jobId}>
                      <div className="min-w-0 flex-1 text-[15px] font-medium text-ink-2">
                        <p className="font-bold text-ink [overflow-wrap:anywhere]">
                          <Link href={`/jobs/${m.item.jobId}`} prefetch={false} className="underline underline-offset-4">
                            {m.item.customer}
                          </Link>
                          {' · '}
                          {m.item.address}
                        </p>
                        <p>
                          {[m.item.scheduledStart ? dayLabel(m.item.scheduledStart, today) : null, m.item.service, m.item.crew, m.item.status === 'in_progress' ? 'crew started' : m.item.status === 'completed' ? 'done' : null]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <p className="mt-1">
                          <Tag tone="info" wrap>
                            Possible match: {matchText(m.reasons)}
                          </Tag>
                        </p>
                        {m.item.hasQuote ? (
                          <p className="mt-1" data-testid="possible-job-has-quote">
                            It has another signed quote. If one of its days is for this quote, open the job, make that day a job of its own, then Link.
                          </p>
                        ) : null}
                      </div>
                      {m.item.hasQuote ? (
                        <ButtonLink href={`/jobs/${m.item.jobId}`} size="sm" prefetch={false}>
                          Open the job
                        </ButtonLink>
                      ) : (
                        <ActionForm action={linkQuote} readOnly={false} submitLabel="Link">
                          <input type="hidden" name="job_id" value={m.item.jobId} />
                          <input type="hidden" name="quote_id" value={q.quoteId} />
                        </ActionForm>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[15px] font-medium text-ink-3">No booked install matches yet. Once the install is booked in ServiceMinder and imported on Schedule, it shows here.</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

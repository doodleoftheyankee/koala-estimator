import type { Metadata } from 'next';
import { PrintButton } from '@/app/jobs/[id]/proposal/PrintButton';
import { Banner } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { businessDate, calendarDay, formatDate, usd } from '@/lib/format';
import { loadQuotes } from '@/lib/quoteCheck/data';
import { parsePeriod, periodQuery, type Params } from '@/lib/quoteCheck/period';
import { newestFirst, totalsOf } from '@/lib/quoteCheck/totals';
import { RESULT_LABELS, STATUS_LABELS } from '@/lib/quoteCheck/types';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { extrasOut, leftPct, TotalsView, Trust } from '../parts';

export const metadata: Metadata = { title: 'Quote check' };

// Quote check on paper: the totals, how far to trust them, and every quote of the period in one table.
export default async function QuoteCheckPrintPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireRole('owner');
  const today = businessDate(new Date())!;
  const period = parsePeriod(await searchParams, today);
  const { quotes, settings, guesses, assumed, error } = await loadQuotes(await createClient(), period);
  return (
    <main className="@container mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-6 print:max-w-none print:p-0">
      <div className="print:hidden">
        <PageHeader back={{ href: `/admin/quote-check?${periodQuery(period)}`, label: 'Quote check' }} title="Print view" actions={error ? null : <PrintButton />} />
      </div>
      {error ? (
        <Banner tone="bad" title="The quotes did not load.">
          {error}
        </Banner>
      ) : (
        <>
          <header>
            <h2 className="text-[26px] font-extrabold text-ink">Quote check</h2>
            <p className="text-[16px] font-medium text-ink-2">
              {period.key === 'all' ? 'Every quote' : `Quotes from ${formatDate(calendarDay(period.from))} to ${formatDate(calendarDay(period.through))}`}. Printed {formatDate(calendarDay(today))}.
            </p>
          </header>
          {/* On paper the wide table of totals is set small enough to fit the sheet. */}
          <div className="print:[&_table]:text-[10px] print:[&_td]:px-1.5 print:[&_td]:py-1 print:[&_th]:px-1.5 print:[&_th]:py-1 print:[&_th]:whitespace-normal">
            <TotalsView totals={totalsOf(quotes)} settings={settings} />
          </div>
          <Trust guesses={guesses} assumed={assumed} />
          <p className="text-[16px] font-medium text-ink-2 @3xl:hidden print:hidden">Slide the table sideways to see the dollars.</p>
          <div className="overflow-x-auto print:overflow-visible" tabIndex={0} role="region" aria-label="Every quote of the period">
            <table className="w-full border-collapse text-left text-[14px] print:text-[10px]" data-testid="print-table">
              <caption className="sr-only">Every quote of the period</caption>
              <thead>
                <tr className="border-b border-ink align-bottom">
                  {['Date', 'Quote', 'Customer', 'Status', 'Result', 'You receive', 'For the work checked', 'Job cost', 'Left', 'Left, %'].map((h, i) => (
                    <th key={h} scope="col" className={`py-1.5 pr-3 font-bold ${i > 4 ? 'text-right' : ''}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...quotes].sort(newestFirst).map((q) => (
                  <tr key={q.id} className="break-inside-avoid border-b border-line align-top">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{formatDate(calendarDay(q.date))}</td>
                    <td className="py-1.5 pr-3">{q.id}</td>
                    <td className="min-w-56 py-1.5 pr-3 [overflow-wrap:anywhere] print:min-w-0">
                      {q.customer}
                      {q.review?.leftOut ? <span className="block">Left out: {q.review.reason}</span> : null}
                      {q.replacedBy !== null ? <span className="block">Replaced by {q.replacedBy}, not in the totals</span> : null}
                      {q.leftOutPrice ? <span className="block">{extrasOut(q)}.</span> : null}
                      {q.cost ? q.missing.map((m) => <span key={m} className="block font-bold">{m}</span>) : null}
                      {q.earlier.map((e) => (
                        <span key={e} className="block">
                          {e}
                        </span>
                      ))}
                      {q.why ? <span className="block">{q.why}</span> : null}
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{STATUS_LABELS[q.sale]}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap font-bold">{RESULT_LABELS[q.result]}</td>
                    {[q.received === null ? '—' : usd(q.received), q.compared === null ? '—' : usd(q.compared), q.cost ? usd(q.cost.total) : '—', q.left === null ? '—' : usd(q.left), leftPct(q)].map((v, i) => (
                      <td key={i} className="py-1.5 pr-3 text-right whitespace-nowrap tabular-nums">
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

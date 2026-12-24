import type { Metadata } from 'next';
import Link from 'next/link';
import { Banner, Button, ButtonLink, Card, Download, EmptyState, Field, Input, Printer, Search, Tag } from '@/components/daymark';
import { FilterChips, TABLE } from '@/components/office';
import { PageHeader } from '@/components/shell';
import { businessDate, calendarDay, formatDate, plural, usd } from '@/lib/format';
import { loadQuotes } from '@/lib/quoteCheck/data';
import { applyFilters, listQuery, parseFilters, parsePage, type Filters } from '@/lib/quoteCheck/filters';
import { parsePeriod, PERIODS, periodQuery, type Params, type Period } from '@/lib/quoteCheck/period';
import { newestFirst, totalsOf, type ListedQuote } from '@/lib/quoteCheck/totals';
import { KIND_LABELS, RESULT_LABELS, STATUS_LABELS, type QuoteCheckSettings } from '@/lib/quoteCheck/types';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { ActionForm } from '../pricing/ActionForm';
import { saveQuoteCheckSettings } from './actions';
import { extrasOut, leftPct, ResultTag, TotalsView, Trust } from './parts';

export const metadata: Metadata = { title: 'Quote check' };

// Quote check (docs/quote-check.md): every ServiceMinder quote next to what the same work costs the
// business today. The owner's alone: the page, its saves, its download and the database under them.
const PER_PAGE = 50;

export default async function QuoteCheckPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireRole('owner');
  const sp = await searchParams;
  const period = parsePeriod(sp, businessDate(new Date())!);
  const filters = parseFilters(sp);
  const { quotes, settings, guesses, assumed, error } = await loadQuotes(await createClient(), period);
  const totals = totalsOf(quotes);
  const shown = applyFilters(quotes, filters).sort(newestFirst);
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE));
  const at = Math.min(pages, parsePage(sp));
  // To the quotes, not to the top of a long page: a filter changes nothing up there.
  const href = (f: Partial<Filters>, page = 1) => `/admin/quote-check?${listQuery(period, { ...filters, ...f }, page)}#quotes`;

  return (
    <main className="@container mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-6">
      <PageHeader
        title="Quote check"
        description="What each ServiceMinder quote brings in, next to what the same work costs you. Only you, the owner, can see this page."
        actions={
          error ? null : (
            <>
              {/* A plain link: the file is asked for once, by the tap. */}
              <a href={`/admin/quote-check/download?${periodQuery(period)}`} download className="inline-flex min-h-12 items-center gap-2 rounded-control border-solid border-[length:var(--bw)] border-line-strong bg-surface px-4 text-[16px] font-bold text-ink hover:bg-sunken">
                <Download aria-hidden className="size-5" />
                Download
              </a>
              <ButtonLink href={`/admin/quote-check/print?${periodQuery(period)}`} icon={Printer} prefetch={false}>
                Print view
              </ButtonLink>
            </>
          )
        }
      />
      <PeriodPicker period={period} />
      {error ? (
        <Banner tone="bad" title="The quotes did not load.">
          {error}
        </Banner>
      ) : (
        <>
          <TotalsView totals={totals} settings={settings} />
          <Trust guesses={guesses} assumed={assumed} />
          <SettingsCard settings={settings} />
          <section id="quotes" aria-label="Quotes" className="scroll-mt-20 space-y-4">
            <h2 className="text-[22px] font-extrabold text-ink">The quotes</h2>
            <Chips label="Result" labels={RESULT_LABELS} current={filters.result} href={(result) => href({ result })} />
            <Chips label="Status" labels={STATUS_LABELS} current={filters.status} href={(status) => href({ status })} />
            <Chips label="Kind of work" labels={KIND_LABELS} current={filters.kind} href={(kind) => href({ kind })} />
            {shown.length ? (
              <>
                <p className="text-[15px] font-medium text-ink-2">
                  {plural(shown.length, 'quote')}, newest first.{pages > 1 ? ` Page ${at} of ${pages}.` : ''}
                </p>
                <ul className={`${TABLE.plate} divide-y divide-solid divide-line`} data-testid="quotes">
                  {shown.slice((at - 1) * PER_PAGE, at * PER_PAGE).map((q) => (
                    <Row key={q.id} q={q} from={listQuery(period, filters, at)} />
                  ))}
                </ul>
                {pages > 1 ? (
                  <nav aria-label="Pages" className="flex gap-3">
                    {at > 1 ? <ButtonLink href={href({}, at - 1)}>Newer quotes</ButtonLink> : null}
                    {at < pages ? <ButtonLink href={href({}, at + 1)}>Older quotes</ButtonLink> : null}
                  </nav>
                ) : null}
              </>
            ) : (
              <EmptyState
                icon={Search}
                title={quotes.length ? 'No quote fits these filters' : 'No quotes in this period'}
                hint={quotes.length ? 'Pick All to see the others.' : 'Quotes appear here by themselves after each update from ServiceMinder.'}
              />
            )}
          </section>
        </>
      )}
    </main>
  );
}

function Chips<K extends string>({ label, labels, current, href }: { label: string; labels: Record<K, string>; current: K | null; href: (v: K | null) => string }) {
  return (
    <FilterChips
      label={label}
      items={[{ key: 'all', label: 'All', current: current === null, href: href(null) }, ...(Object.keys(labels) as K[]).map((k) => ({ key: k, label: labels[k], current: current === k, href: href(k) }))]}
    />
  );
}

function PeriodPicker({ period }: { period: Period }) {
  const dates = period.key === 'dates';
  return (
    <section aria-label="Period" className="space-y-3">
      <FilterChips label="Quotes from" items={PERIODS.map((p) => ({ key: p.key, label: p.label, current: period.key === p.key, href: `/admin/quote-check?period=${p.key}` }))} />
      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="period" value="dates" />
        <Field label="First day">
          <Input type="date" name="from" required defaultValue={dates ? period.from : ''} />
        </Field>
        <Field label="Last day">
          <Input type="date" name="through" required defaultValue={dates ? period.through : ''} />
        </Field>
        <Button type="submit">Show these days</Button>
      </form>
      {period.problem ? <Banner tone="warn">{period.problem}</Banner> : null}
    </section>
  );
}

function SettingsCard({ settings: s }: { settings: QuoteCheckSettings }) {
  return (
    <Card aria-labelledby="qc-settings">
      <h2 id="qc-settings" className="text-[19px] font-extrabold text-ink">
        Numbers for this check only
      </h2>
      <p className="mt-1 mb-4 text-[16px] font-medium text-ink-2">
        These change what you see here and nothing else: not Pricing, not a quote, not a job. Materials, hours, waste, setup, truck and disposal come from{' '}
        <Link href="/admin/pricing" className="font-bold text-ink underline">
          Pricing
        </Link>
        .
      </p>
      <ActionForm action={saveQuoteCheckSettings} readOnly={false} submitLabel="Save these numbers" submitVariant="secondary">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Crew cost an hour ($)" hint="For each person, working or driving.">
            <Input name="crew_hourly" inputMode="decimal" required defaultValue={s.crewHourly} />
          </Field>
          <Field label="Share left after job costs (%)" hint="A quote that leaves less is Low.">
            <Input name="keep_share" inputMode="decimal" required defaultValue={Math.round(s.keepShare * 1000) / 10} />
          </Field>
          <Field label="Drive to a job, one way (minutes)" hint="ServiceMinder does not say how far a job is, so every job uses this.">
            <Input name="drive_minutes" inputMode="numeric" required defaultValue={s.driveMinutes} />
          </Field>
          <Field label="Rim joist height (ft)" hint="Quotes give a rim joist’s length only.">
            <Input name="rim_height_ft" inputMode="decimal" required defaultValue={s.rimHeightFt} />
          </Field>
        </div>
      </ActionForm>
    </Card>
  );
}

/** from: the list it is on, so that the quote's own page leads back to it. */
function Row({ q, from }: { q: ListedQuote; from: string }) {
  return (
    <li className="px-4 py-3.5" data-quote={q.id}>
      <Link href={`/admin/quote-check/${q.id}?${from}`} prefetch={false} className="block min-h-12 hover:bg-sunken">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">{q.customer ?? 'No name'}</span>
          <ResultTag result={q.result} />
          <Tag tone="line">{STATUS_LABELS[q.sale]}</Tag>
          {q.review?.leftOut ? <Tag tone="info">Left out</Tag> : null}
          {q.replacedBy !== null ? (
            <Tag tone="info" wrap>
              Replaced by {q.replacedBy}
            </Tag>
          ) : null}
        </span>
        <span className="mt-1 block text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]">
          {[formatDate(calendarDay(q.date)), `Quote ${q.id}`, q.address, q.kinds.map((k) => KIND_LABELS[k]).join(', ')].filter(Boolean).join(' · ')}
        </span>
        <span className="mt-1 block text-[16px] font-bold text-ink">
          {q.cost && q.received !== null && q.compared !== null && q.left !== null
            ? `You receive ${usd(q.received)}. ${q.leftOutPrice ? `${extrasOut(q)}, so ${usd(q.compared)} is for the work checked. ` : ''}Job cost ${usd(q.cost.total)}. Left ${usd(q.left)} (${leftPct(q)}).`
            : `${q.why ?? ''}${q.lines.some((l) => l.problem?.how) ? ' Open the quote to answer.' : ''}`}
        </span>
        {q.cost
          ? q.missing.map((m) => (
              <span key={m} className="mt-1 block text-[15px] font-bold text-warn">
                {m}
              </span>
            ))
          : null}
        {q.earlier.map((e) => (
          <span key={e} className="mt-1 block text-[15px] font-bold text-ink [overflow-wrap:anywhere]">
            {e}
          </span>
        ))}
        {q.review?.note ? <span className="mt-1 block text-[15px] font-medium text-ink-2 [overflow-wrap:anywhere]">Your note: {q.review.note}</span> : null}
      </Link>
    </li>
  );
}

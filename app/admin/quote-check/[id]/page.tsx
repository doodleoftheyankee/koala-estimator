import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Banner, Card, Field, Input, Select, Tag, Textarea } from '@/components/daymark';
import { PageHeader } from '@/components/shell';
import { businessDate, calendarDay, formatDate, formatMoney, num, personHours } from '@/lib/format';
import { loadRebateName } from '@/lib/proposals/data';
import { sentenceStart } from '@/lib/proposals/rebates';
import type { CheckedLine, CheckedQuote } from '@/lib/quoteCheck/check';
import { loadQuotes } from '@/lib/quoteCheck/data';
import { listQuery, parseFilters, parsePage } from '@/lib/quoteCheck/filters';
import { OVERHEAD_NOTE } from '@/lib/quoteCheck/guesses';
import { parsePeriod, type Params } from '@/lib/quoteCheck/period';
import { wordsHash } from '@/lib/quoteCheck/read';
import { KIND_LABELS, STATUS_LABELS, type QuoteCheckSettings, type WorkReading } from '@/lib/quoteCheck/types';
import { requireRole } from '@/lib/server/auth';
import { createClient } from '@/lib/supabase/server';
import { ActionForm, ToggleInput } from '../../pricing/ActionForm';
import { clearSize, saveReview, saveSize } from '../actions';
import { cents, keep, leftPct, ResultTag, Trust } from '../parts';

export const metadata: Metadata = { title: 'Quote check' };

// One quote on Quote check: what the business receives, what the job costs, what is left, and every line
// with the words its size was read from. The owner types a size, a note, or leaves the quote out.
export default async function QuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  await requireRole('owner');
  const { id } = await params;
  if (!/^[1-9]\d{0,14}$/.test(id)) notFound();
  const sp = await searchParams;
  const period = parsePeriod(sp, businessDate(new Date())!);
  // Back to the quotes the owner was going through: the same filter and page.
  const back = { href: `/admin/quote-check?${listQuery(period, parseFilters(sp), parsePage(sp))}#quotes`, label: 'Quote check' };
  const db = await createClient();
  const [{ quotes, settings, guesses, assumed, error }, { payer }] = await Promise.all([loadQuotes(db, { id: Number(id), from: period.from, through: period.through }), loadRebateName(db)]);
  const q = quotes[0];
  if (!q && !error) notFound();
  if (!q) {
    return (
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6 md:px-6">
        <PageHeader back={back} title="This quote did not load" />
        <Banner tone="bad">{error}</Banner>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 md:px-6">
      <PageHeader
        back={back}
        title={q.customer ?? `Quote ${q.id}`}
        meta={
          <>
            <ResultTag result={q.result} />
            <Tag tone="line">{STATUS_LABELS[q.sale]}</Tag>
            {q.review?.leftOut ? <Tag tone="info">Left out</Tag> : null}
            {q.replacedBy !== null ? (
              <Tag tone="info" wrap>
                Replaced by {q.replacedBy}
              </Tag>
            ) : null}
          </>
        }
        description={[`Quote ${q.id}`, formatDate(calendarDay(q.date)), q.address].filter(Boolean).join(' · ')}
      />
      {q.replacedBy !== null ? (
        <Banner tone="info" live={false}>
          {`Quote ${q.replacedBy} is counted instead: the same customer has a sold or newer quote for the same kind of work. This one is not in the totals.`}
        </Banner>
      ) : null}
      {q.reasons.length ? (
        <Banner tone="info" live={false} title="Koala can’t tell yet.">
          <ul className="list-disc pl-5">
            {q.reasons.map((r) => (
              <li key={r.text}>{r.text}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {q.earlier.length ? (
        <Banner tone={q.joinedLeftOut.length ? 'warn' : 'info'} live={false}>
          {q.earlier.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </Banner>
      ) : null}
      {q.cost && q.missing.length ? (
        <Banner tone="warn" live={false}>
          {q.missing.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </Banner>
      ) : null}
      {q.notes.length ? (
        <Banner tone="info" live={false}>
          {q.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </Banner>
      ) : null}
      <Money q={q} settings={settings} payer={payer} />
      <section aria-label="Lines" className="space-y-3">
        <h2 className="text-[22px] font-extrabold text-ink">Line by line</h2>
        {q.lines.map((l) => (
          <Line key={`${l.line.proposalId}-${l.line.lineNo}`} l={l} quote={q.id} payer={payer} />
        ))}
      </section>
      <Card aria-labelledby="qc-review">
        <h2 id="qc-review" className="mb-3 text-[19px] font-extrabold text-ink">
          Your note
        </h2>
        <ActionForm action={saveReview} readOnly={false} submitLabel="Save the note" submitVariant="secondary">
          <input type="hidden" name="quote" value={q.id} />
          <Field label="Note" hint="Only you can see it. It stays in Koala.">
            <Textarea name="note" rows={3} maxLength={2000} defaultValue={q.review?.note ?? ''} />
          </Field>
          <ToggleInput name="left_out" label="Leave out" hint="This quote stays on the list but not in the totals." defaultChecked={q.review?.leftOut ?? false} />
          <Field label="Why it is left out">
            <Input name="reason" maxLength={300} defaultValue={q.review?.reason ?? ''} />
          </Field>
        </ActionForm>
      </Card>
      <Trust guesses={guesses} assumed={assumed} />
    </main>
  );
}

function MoneyRow({ label, value, strong = false, detail }: { label: ReactNode; value: string; strong?: boolean; detail?: ReactNode }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-2 ${strong ? 'text-[18px] font-extrabold text-ink' : 'text-[16px] font-medium text-ink-2'}`}>
      <dt className="min-w-0 [overflow-wrap:anywhere]">
        {label}
        {detail ? <span className="block text-[15px] font-medium text-ink-3">{detail}</span> : null}
      </dt>
      <dd className="shrink-0 tabular-nums">{value}</dd>
    </div>
  );
}

function Money({ q, settings: s, payer }: { q: CheckedQuote; settings: QuoteCheckSettings; payer: string }) {
  const c = q.cost;
  return (
    <Card aria-label="What is left">
      <dl className="divide-y divide-line" data-testid="money">
        <MoneyRow label="The customer pays" value={cents(q.customerPays)} />
        {q.tax ? <MoneyRow label="Sales tax" value={cents(-q.tax)} /> : null}
        <MoneyRow label={`${sentenceStart(payer)} pays you`} value={cents(q.programPays)} />
        <MoneyRow strong label="You receive" value={cents(q.received)} />
        {q.leftOutPrice ? <MoneyRow label="Extras Koala has no cost for" detail={q.discountOnExtras ? 'Their price, less their share of a discount on the whole job, and their cost are both left out.' : 'Their price and their cost are both left out.'} value={cents(-q.leftOutPrice)} /> : null}
        {q.leftOutPrice ? <MoneyRow strong label="For the work checked" value={cents(q.compared)} /> : null}
        {c ? (
          <>
            <MoneyRow label="Materials" value={cents(c.materials)} />
            <MoneyRow label="Crew" detail={`${personHours(c.hours)} at ${formatMoney(s.crewHourly)} an hour`} value={cents(c.labor)} />
            <MoneyRow label="Driving" detail={`${personHours(c.driveHours)}, ${c.people === 1 ? '1 person' : `${c.people} people`}, ${num(s.driveMinutes)} minutes each way`} value={cents(c.driving)} />
            <MoneyRow label="Truck" detail={c.trips === 1 ? '1 trip' : `${c.trips} trips`} value={cents(c.truck)} />
            {c.disposal ? <MoneyRow label="Disposal" value={cents(c.disposal)} /> : null}
            <MoneyRow strong label="Job cost" value={cents(c.total)} />
          </>
        ) : null}
        <MoneyRow strong label="Left" value={q.left === null ? 'Can’t tell yet' : `${cents(q.left)}${q.leftShare === null ? '' : ` (${leftPct(q)})`}`} />
        {q.needed ? <MoneyRow label={`More needed to leave ${keep(s)}`} value={cents(q.needed)} /> : null}
      </dl>
      {c
        ? q.missing.map((m) => (
            <p key={m} className="mt-3 text-[16px] font-bold text-warn">
              {m}
            </p>
          ))
        : null}
      <p className="mt-3 text-[16px] font-bold text-ink">{OVERHEAD_NOTE}</p>
    </Card>
  );
}

const sizeWords = (r: WorkReading): string => {
  const s = r.size;
  return s ? `${num(s.value, 1)} ${s.unit === 'sqft' ? 'sq ft' : 'linear ft'}` : 'No size';
};
function Read({ r }: { r: WorkReading }) {
  const bits = [r.size, r.addedR, r.inches].filter((b) => b !== null);
  const words = [...new Set(bits.filter((b) => b.from !== 'owner' && b.from !== 'attic').map((b) => `“${b.words}”`))];
  return (
    <p className="text-[16px] font-medium text-ink-2">
      <span className="font-bold text-ink">
        {[KIND_LABELS[r.kind], sizeWords(r), r.addedR ? `R-${num(r.addedR.value, 1)}` : null, r.inches ? `${num(r.inches.value, 1)} in` : null].filter(Boolean).join(', ')}.
      </span>{' '}
      {words.length ? `Read from ${words.join(' and ')}.` : null}
    </p>
  );
}

function Line({ l, quote, payer }: { l: CheckedLine; quote: number; payer: string }) {
  const r = l.reading.type === 'work' ? l.reading : null;
  const mine = l.correction === 'used';
  const said: Record<Exclude<CheckedLine['role'], 'work'>, string> = {
    left_out: 'Koala has no cost for this, so its price and its cost are both left out.',
    extra_off: 'This is money off an extra, so it is left out with that extra.',
    money: l.line.reads === 'program' ? `${sentenceStart(payer)} pays you this rebate.` : l.line.reads === 'reversal' ? `A rebate taken back: ${payer} pays you less.` : 'Money only. No work to measure.',
    taken_off: 'Another line took this work off, so it costs nothing.',
    takes_off: l.line.changeOrder ? 'This change order takes work off.' : 'This line takes work off.',
    no_work: 'You said there is no work on this line, only its price.',
  };
  return (
    <Card className="space-y-2" aria-label={l.line.part || 'Line'}>
      <div className="flex items-start justify-between gap-4" data-line={`${l.line.proposalId}-${l.line.lineNo}`}>
        <div className="min-w-0">
          <h3 className="text-[17px] font-extrabold text-ink [overflow-wrap:anywhere]">{l.line.part || 'A line with no part name'}</h3>
          {l.line.changeOrder ? <p className="text-[15px] font-medium text-ink-3">From change order {l.line.proposalId}</p> : null}
        </div>
        <span className="shrink-0 text-[17px] font-extrabold text-ink tabular-nums">{cents(l.line.total)}</span>
      </div>
      {l.line.description ? <p className="text-[16px] font-medium text-ink-2 [overflow-wrap:anywhere]">{l.line.description}</p> : null}
      {l.line.notes ? <p className="text-[15px] font-medium text-ink-3 [overflow-wrap:anywhere]">{l.line.notes}</p> : null}
      {mine ? <Tag tone="info">Your size</Tag> : null}
      {l.role === 'work' && r ? <Read r={r} /> : l.role !== 'work' ? <p className="text-[16px] font-medium text-ink-2">{said[l.role]}</p> : null}
      {l.problem ? (
        <p className="text-[16px] font-bold text-warn">
          {l.problem.text} {l.problem.how}
        </p>
      ) : null}
      {l.notes.map((n) => (
        <p key={n} className="text-[16px] font-medium text-ink-2">
          {n}
        </p>
      ))}
      {l.cost ? (
        <p className="text-[16px] font-medium text-ink-2">
          {[l.cost.materialText ? `${l.cost.materialText} (${cents(l.cost.materials)})` : null, `${personHours(l.cost.hours)} (${cents(l.cost.labor)})`, l.cost.disposal ? `disposal (${cents(l.cost.disposal)})` : null].filter(Boolean).join(', ')}.{' '}
          <span className="font-bold text-ink">Costs you {cents(l.cost.total)} before driving and truck.</span>
        </p>
      ) : null}
      {l.correctable ? <SizeForm l={l} r={r} quote={quote} mine={mine} /> : null}
    </Card>
  );
}

function SizeForm({ l, r, quote, mine }: { l: CheckedLine; r: WorkReading | null; quote: number; mine: boolean }) {
  // A free-form line ("Sales") that takes money off has no kind of work of its own: only a size.
  const size = r?.size ?? l.typed;
  const ids = (
    <>
      <input type="hidden" name="quote" value={quote} />
      <input type="hidden" name="proposal" value={l.line.proposalId} />
      <input type="hidden" name="line" value={l.key} />
      <input type="hidden" name="words" value={wordsHash(l.line)} />
    </>
  );
  return (
    <details className="border-t border-line pt-2">
      <summary className="flex min-h-12 cursor-pointer items-center text-[16px] font-bold text-ink underline">{mine ? 'Change your size' : 'Type the right size'}</summary>
      <div className="space-y-4 pt-2">
        <ActionForm action={saveSize} readOnly={false} submitLabel="Save my size" submitVariant="secondary">
          {ids}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Size" hint="Type 0 if there is no work on this line, only its price.">
              <Input name="size" inputMode="decimal" required defaultValue={size?.value ?? ''} />
            </Field>
            <Field label="Measured in">
              <Select name="unit" defaultValue={size?.unit ?? 'sqft'}>
                <option value="sqft">Square feet</option>
                <option value="lnft">Linear feet of rim joist</option>
              </Select>
            </Field>
            {r?.kind === 'blown' || r?.kind === 'batts' ? (
              <Field label={r.kind === 'batts' ? 'R-value of the batts' : 'R-value added'}>
                <Input name="added_r" inputMode="decimal" defaultValue={r.addedR?.value ?? ''} />
              </Field>
            ) : null}
            {r?.kind === 'foam' ? (
              <Field label="Inches of foam">
                <Input name="inches" inputMode="decimal" defaultValue={r.inches?.value ?? ''} />
              </Field>
            ) : null}
          </div>
        </ActionForm>
        {l.correction ? (
          <ActionForm action={clearSize} readOnly={false} submitLabel="Go back to what Koala reads" submitVariant="danger">
            {ids}
          </ActionForm>
        ) : null}
      </div>
    </details>
  );
}

// The crew phone's Price and rebates (the field tech sheet's, app/crew/TechSheet.tsx) and Koala's own
// signed price, at the customer's prices (the owner's
// decision, Dec 2026: crews see the customer's pricing and rebates on their own jobs, the way
// ServiceMinder's field ticket shows them). Each proposal on the card: every line at its price (a
// rebate or a discount as a negative line), how much and what to do, the line a change order took
// off struck through at its price, the tax and the total, as the office's job page shows them; a
// proposal whose price counts on another job says so ("Counted on the job of ..."); the card's total
// ("Sold total") only when it is the office's sold price for the job; a proposal whose total counts
// items only the office sees (lines ServiceMinder marks internal) shows none, and says why. Whole
// dollars when an amount is whole (lib/format.ts formatMoney). A job cached before prices came shows
// its scope as before, with no amount (the card is "Scope" then). A rebate, a discount or a take-off (a
// negative amount) is in the leaf green of savings (--save). Never Koala's own costs, margins or crew
// pay: the phone never gets them.
//
// On the field tech sheet the card is short (summary), as the owner approved it: for each proposal what
// the work and add-ons come to, each take-off, change order note and rebate by name, the tax and the
// total, with every state the full card has (a change order, "Not shown" for the office's only total,
// "Counted on the job of ...", the card's total); every line at its price folded under one tap ("Each
// line at its price"), since the work order lists the work with its prices.
import { Card, ChevronDown, Icon, Tag } from '@/components/daymark';
import { formatMoney, num } from '@/lib/format';
import type { SoldScopeLine } from '@/lib/jobs/crew';
import { lineRate, priceSumRows, soldPriceBlocks, type SignedQuote, type SoldPriceBlock, type SoldPrices } from '@/lib/jobs/crewPrices';
import { formatYmd } from '@/lib/jobs/dates';
import { scopeQuantity } from '@/lib/proposals/scope';

const money = (n: number | null | undefined) => formatMoney(n);

/** The colour a line's words take: what a change order took off, its note, a line taken off. */
function tone(l: SoldScopeLine): string {
  if (l.kind === 'removed') return 'text-ink-3';
  if (l.takenOff) return 'text-bad';
  if (l.changed) return 'text-warn';
  return 'text-ink';
}

/** An amount's colour: what comes off the price (a rebate, a discount, a take-off) in the green of savings. */
const amountTone = (n: number | null | undefined) => (typeof n === 'number' && n < 0 ? 'text-save' : 'text-ink');

/** One line as the scope card read before prices came: the item, how much, what to do. */
function WorkLine({ l }: { l: SoldScopeLine }) {
  const qty = scopeQuantity(l);
  return (
    <li className="py-2" data-taken-off={l.takenOff ? 'true' : undefined} data-changed={l.changed ? 'true' : undefined}>
      <div className="flex items-baseline justify-between gap-3">
        <span className={`min-w-0 text-[17px] leading-snug font-bold ${tone(l)} [overflow-wrap:anywhere]`}>{l.part || 'Item'}</span>
        {qty ? <span className={`gauge-m shrink-0 text-right text-[20px] ${tone(l)}`}>{qty}</span> : null}
      </div>
      {l.description ? <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2 [overflow-wrap:anywhere]">{l.description}</p> : null}
    </li>
  );
}

/**
 * One line at the customer's price, as ServiceMinder's ticket reads it: the item and its amount, then
 * how much (with the unit price, and the line's own discount, when they make its amount) and what to do.
 */
function PricedLine({ l }: { l: SoldScopeLine }) {
  const qty = scopeQuantity(l);
  const removed = l.kind === 'removed';
  const rate = lineRate(l);
  const each = rate
    ? `${rate.quantity === 1 ? '' : `${num(rate.quantity, 2)} × `}${money(rate.unitPrice)}${rate.less !== null ? `, less ${money(rate.less)}` : ''}`
    : null;
  // "3 × $150" already says how many when the words say no size.
  const howMuch = [rate && rate.quantity !== 1 && qty === num(rate.quantity, 2) ? null : qty, each].filter(Boolean).join(' · ');
  return (
    <li
      className="py-2"
      data-kind={l.kind ?? 'work'}
      data-taken-off={l.takenOff ? 'true' : undefined}
      data-changed={l.changed ? 'true' : undefined}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className={`min-w-0 text-[17px] leading-snug font-bold ${tone(l)} ${removed ? 'line-through' : ''} [overflow-wrap:anywhere]`}>{l.part || 'Item'}</span>
        <span className={`shrink-0 text-right text-[17px] font-bold whitespace-nowrap tabular-nums ${removed ? 'text-ink-3 line-through' : amountTone(l.lineTotal)}`}>
          {money(l.lineTotal)}
        </span>
      </div>
      {howMuch ? <p className={`mt-0.5 text-[15.5px] leading-snug font-bold ${removed ? 'text-ink-3' : 'text-ink'}`}>{howMuch}</p> : null}
      {l.description ? <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2 [overflow-wrap:anywhere]">{l.description}</p> : null}
      {removed ? (
        <span className="mt-1 flex">
          <Tag tone="bad" wrap>
            Taken off by a change order
          </Tag>
        </span>
      ) : null}
    </li>
  );
}

/** A row of a proposal's sums: the service line, other items, the tax, the total. */
function SumRow({
  label,
  value,
  strong = false,
  testId,
  none = 'Not known',
  tone = false,
}: {
  label: string;
  value: number | null;
  strong?: boolean;
  testId?: string;
  /** What it says when there is no amount. */
  none?: string;
  /** What comes off (a rebate, a take-off) in the green of savings. */
  tone?: boolean;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 ${strong ? 'border-t-2 border-ink' : ''}`}>
      <dt className={`min-w-0 [overflow-wrap:anywhere] ${strong ? 'text-[17px] font-extrabold text-ink' : 'text-[15.5px] font-bold text-ink-2'}`}>{label}</dt>
      <dd
        className={`shrink-0 text-right whitespace-nowrap tabular-nums ${strong ? 'text-[17px] font-extrabold text-ink' : `text-[15.5px] font-bold ${tone ? amountTone(value) : 'text-ink'}`}`}
        data-testid={testId}
      >
        {value === null ? none : money(value)}
      </dd>
    </div>
  );
}

/** A proposal's head: its title, and whether it is a change order or bundled with the one before. */
function ProposalHead({ b }: { b: SoldPriceBlock }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h3 className="min-w-0 text-[16px] leading-snug font-extrabold text-ink [overflow-wrap:anywhere]">{b.title ?? `Proposal ${b.proposalId}`}</h3>
      {b.changeOrder ? <Tag tone="info">Change order</Tag> : b.bundled ? <Tag tone="line">Bundled</Tag> : null}
    </div>
  );
}

/** Its total is the office's only, or it counts on another job: the card says so. */
function ProposalNotes({ b, today, ids }: { b: SoldPriceBlock; today: string; ids: boolean }) {
  return (
    <>
      {b.totalOfficeOnly ? (
        <p className="mt-1 text-[15px] leading-snug font-medium text-ink-2" data-testid={ids ? 'crew-total-office-only' : undefined}>
          Some items on this proposal are for the office only, so its total is not shown here.
        </p>
      ) : null}
      {b.countedHere ? null : (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink-2" data-counted-on={b.countedOnDay ?? ''}>
          <Tag tone="info" wrap>{`Counted on the job of ${b.countedOnDay ? formatYmd(b.countedOnDay, today) : 'another day'}`}</Tag>
          <span className="[overflow-wrap:anywhere]">Its price counts on that job, not this one.</span>
        </p>
      )}
    </>
  );
}

/** A proposal in short: what the work and add-ons come to, each take-off and rebate, the tax, the total. */
function ProposalSums({ b, today }: { b: SoldPriceBlock; today: string }) {
  return (
    <section className="border-t border-line pt-3 first:border-t-0 first:pt-0" data-proposal={b.proposalId}>
      <ProposalHead b={b} />
      <dl className="mt-1">
        {priceSumRows(b).map((r, i) => (
          <SumRow key={`${i}:${r.kind}`} label={r.label} value={r.amount} tone={r.kind !== 'work'} />
        ))}
        <SumRow label="Total" value={b.total} strong testId="crew-proposal-total" none={b.totalOfficeOnly ? 'Not shown' : 'Not known'} />
      </dl>
      <ProposalNotes b={b} today={today} ids />
    </section>
  );
}

function Proposal({ b, today, ids = true }: { b: SoldPriceBlock; today: string; ids?: boolean }) {
  return (
    <section className="border-t border-line pt-3 first:border-t-0 first:pt-0" data-proposal={ids ? b.proposalId : undefined}>
      <ProposalHead b={b} />
      <ul className="mt-1 divide-y divide-line">
        {b.service ? (
          <li className="flex items-baseline justify-between gap-3 py-2">
            <span className="min-w-0 text-[17px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{b.service.name}</span>
            <span className="shrink-0 text-right text-[17px] font-bold whitespace-nowrap tabular-nums text-ink">{money(b.service.price)}</span>
          </li>
        ) : null}
        {b.lines.map((l, i) => (
          <PricedLine key={`${i}:${l.part}`} l={l} />
        ))}
      </ul>
      <dl className="mt-1">
        {b.other !== null ? <SumRow label="Other items" value={b.other} /> : null}
        {b.tax !== null ? <SumRow label="Tax" value={b.tax} /> : null}
        <SumRow label="Total" value={b.total} strong testId={ids ? 'crew-proposal-total' : undefined} none={b.totalOfficeOnly ? 'Not shown' : 'Not known'} />
      </dl>
      <ProposalNotes b={b} today={today} ids={ids} />
    </section>
  );
}

/**
 * What was sold in ServiceMinder on this job, at the customer's prices when the phone has them (else
 * as before: each item, how much and what to do, no amount).
 */
export function SoldScopeCard({
  lines,
  prices,
  today,
  summary = false,
}: {
  lines: readonly SoldScopeLine[];
  prices?: SoldPrices;
  today: string;
  /** The tech sheet's short card: each proposal's sums, every line at its price folded under one tap. */
  summary?: boolean;
}) {
  const priced = soldPriceBlocks({ soldScope: [...lines], soldPrices: prices });
  if (priced && summary) {
    return (
      <Card aria-labelledby="sold-scope-title">
        <h2 id="sold-scope-title" className="text-[22px] leading-tight font-extrabold text-ink">
          Price and rebates
        </h2>
        <div className="mt-2 space-y-3" data-testid="crew-sold-scope" aria-label="Scope sold in ServiceMinder">
          <div className="space-y-3" data-testid="crew-price-summary">
            {priced.blocks.map((b) => (
              <ProposalSums key={b.proposalId} b={b} today={today} />
            ))}
            {priced.cardTotal !== null ? (
              <dl className="border-t border-line pt-2">
                <SumRow label="Sold total" value={priced.cardTotal} strong testId="crew-sold-total" />
              </dl>
            ) : null}
          </div>
          <p className="text-[15px] leading-snug font-medium text-ink-3">The same as the customer&rsquo;s proposal in ServiceMinder.</p>
          <details className="group rounded-control border-[length:var(--bw)] border-solid border-line" data-testid="crew-sold-lines">
            <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 text-[16px] font-bold text-ink [&::-webkit-details-marker]:hidden">
              Each line at its price
              <Icon icon={ChevronDown} size="s" className="transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t border-line px-3 pt-2 pb-3">
              {priced.blocks.map((b) => (
                <Proposal key={b.proposalId} b={b} today={today} ids={false} />
              ))}
            </div>
          </details>
        </div>
      </Card>
    );
  }
  return (
    <Card aria-labelledby="sold-scope-title">
      <h2 id="sold-scope-title" className="text-[22px] leading-tight font-extrabold text-ink">
        {priced ? 'Price and rebates' : 'Scope'}
      </h2>
      <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2">
        {priced ? 'What the customer bought in ServiceMinder, at the customer’s prices.' : 'What the customer bought in ServiceMinder.'}
      </p>
      {priced ? (
        <div className="mt-2 space-y-3" data-testid="crew-sold-scope" aria-label="Scope sold in ServiceMinder">
          {priced.blocks.map((b) => (
            <Proposal key={b.proposalId} b={b} today={today} />
          ))}
          {priced.cardTotal !== null ? (
            <dl className="border-t border-line pt-2">
              <SumRow label="Sold total" value={priced.cardTotal} strong testId="crew-sold-total" />
            </dl>
          ) : null}
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-line" data-testid="crew-sold-scope" aria-label="Scope sold in ServiceMinder">
          {lines.map((l, i) => (
            <WorkLine key={`${i}:${l.part}`} l={l} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * Koala's own quote the customer signed: the option, each item at its price, and the price signed.
 * "Price and rebates" on the tech sheet; "Koala quote" beside what was sold in ServiceMinder.
 */
export function SignedPriceCard({ quote, title = 'Price and rebates' }: { quote: SignedQuote; title?: string }) {
  return (
    <Card aria-labelledby="signed-price-title">
      <h2 id="signed-price-title" className="text-[22px] leading-tight font-extrabold text-ink">
        {title}
      </h2>
      <p className="mt-0.5 text-[15px] leading-snug font-medium text-ink-2 [overflow-wrap:anywhere]">
        {quote.label ? `What the customer signed for: ${quote.label}.` : 'What the customer signed for.'}
      </p>
      <ul className="mt-2 divide-y divide-line" data-testid="crew-signed-price">
        {quote.items.map((it, i) => (
          <li key={`${i}:${it.description}`} className="py-2">
            {it.area ? <p className="text-[13px] font-bold tracking-wide text-ink-2 uppercase [overflow-wrap:anywhere]">{it.area}</p> : null}
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-[16px] leading-snug font-bold text-ink [overflow-wrap:anywhere]">{it.description ?? 'Item'}</span>
              <span className={`shrink-0 text-right text-[16px] font-bold whitespace-nowrap tabular-nums ${amountTone(it.price)}`}>{money(it.price)}</span>
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-1">
        <SumRow label="Signed for" value={quote.price} strong testId="crew-signed-total" />
      </dl>
    </Card>
  );
}

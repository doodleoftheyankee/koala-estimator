// What the Quote check pages share: the result's tag, the totals and the plain words beside them.
// Server components. The words are about the quotes, never about a person.
import type { ReactNode } from 'react';
import { Banner, Card, Tag, type TagTone } from '@/components/daymark';
import { KpiStrip, TABLE } from '@/components/office';
import { formatMoney, pct, plural, usd } from '@/lib/format';
import type { CheckedQuote } from '@/lib/quoteCheck/check';
import { ALWAYS_TRUE, OVERHEAD_NOTE } from '@/lib/quoteCheck/guesses';
import type { TotalKey, TotalRow, Totals } from '@/lib/quoteCheck/totals';
import { RESULT_LABELS, type ProblemCode, type QuoteCheckSettings, type Result } from '@/lib/quoteCheck/types';

const RESULT_TONES: Record<Result, TagTone> = { below: 'bad', low: 'warn', ok: 'ok', unknown: 'draft' };
export const ResultTag = ({ result }: { result: Result }) => <Tag tone={RESULT_TONES[result]}>{RESULT_LABELS[result]}</Tag>;

export const share = (n: number | null) => (n === null ? '—' : pct(n));
/** One quote's: under the owner's share it never reads as that share. */
export const leftPct = (q: Pick<CheckedQuote, 'leftPct'>) => (q.leftPct === null ? '—' : `${q.leftPct.toFixed(1)}%`);
export const cents = (n: number | null) => formatMoney(n, { cents: 'always' });
export const keep = (s: QuoteCheckSettings) => pct(s.keepShare, Number.isInteger(Math.round(s.keepShare * 1000) / 10) ? 0 : 1);

/** Said wherever a quote's figures are, so "Left" is never taken for the whole quote's. */
export const extrasOut = (q: Pick<CheckedQuote, 'leftOutPrice'>): string | null => (q.leftOutPrice > 0 ? `${usd(q.leftOutPrice)} of extras is left out of this check` : null);

const REASONS: Record<ProblemCode, string> = {
  no_size: 'No size is written on a line',
  more_than_one_size: 'A line gives more than one size',
  size_not_clear: 'A size is not clear',
  dense_pack: 'A line has dense pack',
  many_areas: 'A line covers more than one space',
  no_height: 'A length has no height',
  no_depth: 'A line does not say how much was added',
  depth_not_clear: 'A line gives more than one depth or R-value',
  walls: 'Blown-in insulation in walls',
  part_and_words_differ: 'The part and the words do not match',
  attic_size: 'Air sealing with no clear attic size',
  two_jobs: 'A line says a second kind of work that is on no other line',
  adds_or_replaces: 'A change order may add work or replace it',
  take_off: 'Work was taken off, and Koala cannot measure how much',
  price_elsewhere: 'The work is $0, and its price may be on an extra',
  not_in_pricing: 'Pricing has no cost for the work',
  lines_not_read: 'ServiceMinder has not sent the lines yet',
  original_missing: 'A change order whose quote Koala does not have',
  rebate_not_known: 'A rebate depends on a quote whose lines Koala does not have',
  nothing_to_check: 'Nothing on it is work Koala has a cost for',
};

const ROW_LABELS: Record<TotalKey, string> = { all: 'All quotes', sold: 'Sold', open: 'Open', not_sold: 'Not sold', with_rebates: 'With rebates', without_rebates: 'Without rebates' };
const COLUMNS = ['How many', RESULT_LABELS.below, RESULT_LABELS.low, RESULT_LABELS.ok, RESULT_LABELS.unknown, 'You receive', 'For the work checked', 'Job cost', 'Left', 'Left, %', 'More needed'];
const cellsOf = (r: TotalRow) => [r.quotes, r.below, r.low, r.ok, r.unknown, usd(r.received), usd(r.compared), usd(r.cost), usd(r.left), share(r.leftShare), usd(r.needed)];

export function TotalsView({ totals: t, settings }: { totals: Totals; settings: QuoteCheckSettings }) {
  const a = t.all;
  const told = a.quotes - a.unknown;
  return (
    <section aria-label="Totals" className="space-y-4">
      <KpiStrip
        title="How the quotes come out"
        items={[
          { key: 'below', label: RESULT_LABELS.below, value: a.below, detail: 'Nothing is left after job costs.' },
          { key: 'low', label: RESULT_LABELS.low, value: a.low, detail: `Less than ${keep(settings)} is left.` },
          { key: 'ok', label: RESULT_LABELS.ok, value: a.ok, detail: `${keep(settings)} or more is left.` },
          { key: 'unknown', label: RESULT_LABELS.unknown, value: a.unknown, detail: 'Koala could not read or price all the work.' },
        ]}
      />
      <KpiStrip
        title="Dollars"
        items={[
          { key: 'received', label: 'You receive', value: usd(a.received), detail: `Before sales tax, with the rebates the program pays you.${a.extras > 0 ? ` ${usd(a.compared)} of it is for the work checked. The rest is extras Koala has no cost for.` : ''}` },
          { key: 'cost', label: 'Job cost', value: usd(a.cost), detail: `Materials, crew at ${formatMoney(settings.crewHourly)} an hour, driving, truck and disposal.` },
          { key: 'left', label: 'Left', value: usd(a.left), detail: a.leftShare === null ? 'No quote to add up yet.' : `${share(a.leftShare)} of what ${a.extras > 0 ? 'is for the work checked' : 'you receive'}.` },
          { key: 'needed', label: 'More needed', value: usd(a.needed), detail: `What the ${RESULT_LABELS.low} and ${RESULT_LABELS.below} quotes are short of leaving ${keep(settings)}.` },
        ]}
        note={`${plural(a.quotes, 'quote')} checked. The dollars add up the ${plural(told, 'quote')} Koala can tell.`}
      />
      <p className="text-[17px] font-extrabold text-ink" data-testid="overhead-note">
        {OVERHEAD_NOTE}
      </p>
      {/* A table where it fits, and on paper; on a phone a block for each kind, with every figure in sight. */}
      <div className="space-y-3 @4xl:hidden print:hidden">
        {(Object.keys(ROW_LABELS) as TotalKey[]).map((k) => (
          <section key={k} data-total-block={k} aria-label={ROW_LABELS[k]} className={`${TABLE.plate} px-4 py-3`}>
            <h3 className="text-[17px] font-extrabold text-ink">{ROW_LABELS[k]}</h3>
            <dl className="mt-1 grid gap-x-6 text-[16px] font-medium text-ink-2 @lg:grid-cols-2">
              {cellsOf(t[k]).map((v, i) => (
                <div key={COLUMNS[i]} className="flex items-baseline justify-between gap-4 border-b border-solid border-line py-1">
                  <dt>{COLUMNS[i]}</dt>
                  <dd className="shrink-0 font-bold text-ink tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <div className={`${TABLE.plate} hidden overflow-x-auto @4xl:block print:block`} tabIndex={0} role="region" aria-label="Totals by kind of quote">
        <table className={`${TABLE.table} [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-normal`}>
          <caption className="sr-only">Totals by kind of quote</caption>
          <thead>
            <tr className={TABLE.headRow}>
              <th scope="col" className={TABLE.th}>
                Quotes
              </th>
              {COLUMNS.map((c) => (
                <th key={c} scope="col" className={`${TABLE.th} ${TABLE.thNum}`}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(Object.keys(ROW_LABELS) as TotalKey[]).map((k) => {
              return (
                <tr key={k} className={TABLE.row} data-total={k}>
                  <th scope="row" className={`${TABLE.td} text-left font-bold whitespace-nowrap`}>
                    {ROW_LABELS[k]}
                  </th>
                  {cellsOf(t[k]).map((v, i) => (
                    <td key={COLUMNS[i]} className={`${TABLE.td} ${TABLE.tdNum}`}>
                      {v}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Aside totals={t} />
    </section>
  );
}

/** What the totals leave out, each said with its count. */
function Aside({ totals: t }: { totals: Totals }) {
  const left: ReactNode[] = [];
  if (t.replaced) left.push(`${plural(t.replaced, 'quote is', 'quotes are')} not counted, because the same customer has a sold or newer quote for the same kind of work in this period. The list marks them.`);
  if (t.joinedLeftOut) left.push(`${plural(t.joinedLeftOut, 'quote in these totals holds one', 'quotes in these totals hold one')} you left out before ServiceMinder joined them. The list says which. Open it and decide again.`);
  if (t.missingCost) left.push(`${plural(t.missingCost, 'quote in these totals lacks', 'quotes in these totals lack')} a cost Koala knows of, because you typed the size of a line that has a second kind of work. Less is left than shown. The list says which.`);
  if (t.leftOut) left.push(`You left ${plural(t.leftOut, 'quote')} out.`);
  if (t.all.extras > 0) left.push(`${usd(t.all.extras)} of extras Koala has no cost for (work written under Sales, hatch covers, light covers, baffles and foam board) is left out of both sides.`);
  if (!left.length && !t.reasons.length) return null;
  return (
    <div className="space-y-3 text-[16px] font-medium text-ink-2">
      {left.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
      {t.reasons.length ? (
        <div>
          <h2 className="font-extrabold text-ink">Why Koala can’t tell yet</h2>
          <ul className="mt-1 list-disc pl-5">
            {t.reasons.map((r) => (
              <li key={r.code}>
                {REASONS[r.code]}: {plural(r.quotes, 'quote')}.
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** How far the figures can be trusted, right by the totals. */
export function Trust({ guesses, assumed }: { guesses: readonly string[]; assumed: readonly string[] }) {
  return (
    <Card className="space-y-3">
      <h2 className="text-[19px] font-extrabold text-ink">How far to trust these numbers</h2>
      <ul className="list-disc space-y-1 pl-5 text-[16px] font-medium text-ink-2">
        {[...ALWAYS_TRUE, ...assumed].map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
      {guesses.length ? (
        <Banner tone="warn" live={false} title="Some numbers behind this check are still starting guesses.">
          <ul className="list-disc pl-5" data-testid="guesses">
            {guesses.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
    </Card>
  );
}

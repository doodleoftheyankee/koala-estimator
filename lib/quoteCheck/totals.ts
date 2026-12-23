// The totals of the quotes checked in a period. A quote ServiceMinder still lists beside a newer or a
// sold one for the same customer, house and kind of work is counted once: the others stay on the list,
// out of the totals, and the page says how many. Pure.
import type { CheckedQuote } from './check';
import type { ProblemCode } from './types';

export interface ListedQuote extends CheckedQuote {
  /** The quote counted instead of this one (null: this one counts). */
  replacedBy: number | null;
}

export interface TotalRow {
  quotes: number;
  below: number;
  low: number;
  ok: number;
  unknown: number;
  /** Of the quotes Koala can tell: what the business receives, the part of it for the work checked (without the extras left out), its cost, what is left. */
  received: number;
  compared: number;
  cost: number;
  left: number;
  leftShare: number | null;
  /** The dollars more the quotes below job cost and the low ones would need to reach the owner's share. */
  needed: number;
  extras: number;
}
export const TOTAL_ROWS = ['all', 'sold', 'open', 'not_sold', 'with_rebates', 'without_rebates'] as const;
export type TotalKey = (typeof TOTAL_ROWS)[number];
export type Totals = Record<TotalKey, TotalRow> & {
  leftOut: number;
  replaced: number;
  /** Counted quotes that hold one the owner left out before ServiceMinder joined them. */
  joinedLeftOut: number;
  /** Counted quotes in the dollars whose cost is known to be short (missing). */
  missingCost: number;
  /** How many quotes each reason stops, most first (a quote can have more than one). */
  reasons: Array<{ code: ProblemCode; quotes: number }>;
};

const norm = (s: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const customerKey = (q: CheckedQuote): string | null => {
  const who = q.contactId ?? norm(q.customer);
  return who ? `${who}|${norm(q.address)}` : null;
};
/** Newest first. */
export const newestFirst = (a: Pick<CheckedQuote, 'date' | 'id'>, b: Pick<CheckedQuote, 'date' | 'id'>) => (b.date ?? '').localeCompare(a.date ?? '') || b.id - a.id;

/** Marks each quote replaced by another in the list: by the one sold after it, else by a newer one. */
export function markReplaced(quotes: readonly CheckedQuote[]): ListedQuote[] {
  const groups = new Map<string, CheckedQuote[]>();
  for (const q of quotes) {
    const k = q.review?.leftOut ? null : customerKey(q);
    if (k) groups.set(k, [...(groups.get(k) ?? []), q]);
  }
  const by = new Map<number, number>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const sold = g.filter((q) => q.sale === 'sold');
    const counted: CheckedQuote[] = [];
    for (const q of g.filter((x) => x.sale !== 'sold').sort(newestFirst)) {
      const shares = (o: CheckedQuote) => o.kinds.some((k) => k !== 'extra' && q.kinds.includes(k));
      const instead = sold.find((s) => shares(s) && (q.date ?? '') <= s.acceptedOn!) ?? counted.find(shares);
      if (instead) by.set(q.id, instead.id);
      else counted.push(q);
    }
  }
  return quotes.map((q) => ({ ...q, replacedBy: by.get(q.id) ?? null }));
}

/** A rebate not known yet is a rebate all the same. */
const withRebates = (q: CheckedQuote) => q.programPays === null || q.programPays > 0;

export function totalsOf(rows: readonly ListedQuote[]): Totals {
  const counted = rows.filter((q) => !q.review?.leftOut && q.replacedBy === null);
  const row = (qs: readonly ListedQuote[]): TotalRow => {
    const told = qs.filter((q) => q.result !== 'unknown');
    const add = (f: (q: ListedQuote) => number | null) => told.reduce((a, q) => a + Math.round((f(q) ?? 0) * 100), 0) / 100;
    const n = (r: ListedQuote['result']) => qs.filter((q) => q.result === r).length;
    const [compared, left] = [add((q) => q.compared), add((q) => q.left)];
    return {
      quotes: qs.length, below: n('below'), low: n('low'), ok: n('ok'), unknown: n('unknown'),
      received: add((q) => q.received), compared, cost: add((q) => q.cost?.total ?? 0), left, leftShare: compared > 0 ? left / compared : null, needed: add((q) => q.needed), extras: add((q) => q.leftOutPrice),
    };
  };
  const reasons = new Map<ProblemCode, number>();
  for (const q of counted) for (const code of new Set(q.reasons.map((r) => r.code))) reasons.set(code, (reasons.get(code) ?? 0) + 1);
  return {
    all: row(counted),
    sold: row(counted.filter((q) => q.sale === 'sold')),
    open: row(counted.filter((q) => q.sale === 'open')),
    not_sold: row(counted.filter((q) => q.sale === 'not_sold')),
    with_rebates: row(counted.filter(withRebates)),
    without_rebates: row(counted.filter((q) => !withRebates(q))),
    leftOut: rows.filter((q) => q.review?.leftOut).length,
    replaced: rows.filter((q) => !q.review?.leftOut && q.replacedBy !== null).length,
    joinedLeftOut: counted.filter((q) => q.joinedLeftOut.length > 0).length,
    missingCost: counted.filter((q) => q.result !== 'unknown' && q.missing.length > 0).length,
    reasons: [...reasons].map(([code, quotes]) => ({ code, quotes })).sort((a, b) => b.quotes - a.quotes || a.code.localeCompare(b.code)),
  };
}

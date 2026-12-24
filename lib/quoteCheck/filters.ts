// What the list on Quote check shows. The totals always cover the whole period. Pure.
import type { CheckedQuote } from './check';
import { one, periodQuery, type Params, type Period } from './period';
import { KIND_LABELS, RESULT_LABELS, STATUS_LABELS, type KindFilter, type Result, type SaleStatus } from './types';

export interface Filters {
  result: Result | null;
  status: SaleStatus | null;
  kind: KindFilter | null;
}
const known = <K extends string>(labels: Record<K, string>, v: string | undefined): K | null => (v !== undefined && Object.hasOwn(labels, v) ? (v as K) : null);

export const parseFilters = (p: Params): Filters => ({
  result: known(RESULT_LABELS, one(p, 'result')),
  status: known(STATUS_LABELS, one(p, 'status')),
  kind: known(KIND_LABELS, one(p, 'kind')),
});
/** The page of the list asked for, from 1. */
export const parsePage = (p: Params): number => Math.max(1, Number.parseInt(one(p, 'page') ?? '1', 10) || 1);
/** The list as it stands (period, filters and page), for a link to it and for one quote's way back to it. */
export function listQuery(period: Period, f: Filters, page = 1): string {
  const q = new URLSearchParams(periodQuery(period));
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
  if (page > 1) q.set('page', String(page));
  return q.toString();
}
export const applyFilters = <Q extends CheckedQuote>(quotes: readonly Q[], f: Filters): Q[] =>
  quotes.filter((q) => (!f.result || q.result === f.result) && (!f.status || q.sale === f.status) && (!f.kind || q.kinds.includes(f.kind)));

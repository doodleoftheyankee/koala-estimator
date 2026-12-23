// What the list on Quote check shows. The totals always cover the whole period. Pure.
import type { CheckedQuote } from './check';
import { one, type Params } from './period';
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
export const applyFilters = <Q extends CheckedQuote>(quotes: readonly Q[], f: Filters): Q[] =>
  quotes.filter((q) => (!f.result || q.result === f.result) && (!f.status || q.sale === f.status) && (!f.kind || q.kinds.includes(f.kind)));

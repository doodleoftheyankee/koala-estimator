// Quote check's download: one row a quote, for a spreadsheet. A cell that would start a formula is
// written as text. Pure.
import type { QuoteCheckSettings } from './types';
import { KIND_LABELS, RESULT_LABELS, STATUS_LABELS } from './types';
import type { ListedQuote } from './totals';

type Cell = string | number | Amount | null;
function cell(v: Cell): string {
  if (v === null) return '';
  if (v instanceof Amount) return v.text;
  if (typeof v === 'number') return String(v);
  const text = /^[\s]*[=+\-@]/.test(v) ? `'${v}` : v;
  return /[",\r\n']/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
/** An amount with its cents, written as it is: a minus sign here is a number, never a formula. */
class Amount {
  constructor(readonly text: string) {}
}
const dollars = (n: number | null): Cell => (n === null ? null : new Amount(n.toFixed(2)));

export function quotesCsv(quotes: readonly ListedQuote[], s: QuoteCheckSettings): string {
  const head = ['Quote', 'Date', 'Customer', 'Address', 'Status', 'Accepted', 'Kind of work', 'Customer pays', 'Sales tax', 'Program pays', 'You receive', 'Extras left out', 'Compared with job cost',
    'Materials', 'Crew hours', `Crew at $${s.crewHourly} an hour`, 'Driving', 'Truck', 'Disposal', 'Job cost', 'Left after job cost', 'Left, percent', `More needed to leave ${Math.round(s.keepShare * 1000) / 10} percent`,
    'Result', 'Why Koala can’t tell', 'In the totals', 'Your note'];
  const rows = quotes.map((q): string[] => {
    const c = q.cost;
    const cells: Cell[] = [
      q.id, q.date, q.customer, q.address, STATUS_LABELS[q.sale], q.acceptedOn, q.kinds.map((k) => KIND_LABELS[k]).join('; '),
      dollars(q.customerPays), dollars(q.tax), dollars(q.programPays), dollars(q.received), dollars(q.leftOutPrice), dollars(q.compared),
      dollars(c?.materials ?? null), c?.hours ?? null, dollars(c?.labor ?? null), dollars(c?.driving ?? null), dollars(c?.truck ?? null), dollars(c?.disposal ?? null), dollars(c?.total ?? null),
      dollars(q.left), q.leftShare === null ? null : Math.round(q.leftShare * 1000) / 10, dollars(q.needed),
      RESULT_LABELS[q.result], q.reasons.map((r) => r.text).join(' '),
      q.review?.leftOut ? `Left out: ${q.review.reason ?? ''}` : q.replacedBy !== null ? `Replaced by ${q.replacedBy}` : 'Yes', q.review?.note ?? null,
    ];
    return cells.map(cell);
  });
  // The mark at the start lets Excel read curly quotes; Excel ends lines with CR LF.
  return `\uFEFF${[head.map(cell), ...rows].map((r) => r.join(',')).join('\r\n')}\r\n`;
}

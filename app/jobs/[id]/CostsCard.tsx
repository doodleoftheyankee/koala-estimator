// The Costs card on a job's page (owner and office only): the costs the office entered per row, the
// job's revenue and the gross margin on it. The revenue is the price signed in Koala when there is
// one; for a job sold in ServiceMinder it is what the business earns: what the customer pays plus the
// rebates the rebate program pays the business (lib/proposals/rebates.ts costsRevenue; the owner's
// decision, 2026-12-23), and the card says how much of it the program pays (or, on the job of a
// change order that takes back a rebate counted on the customer's other job, how much less). Sales
// tax in the customer's price is no revenue: when there is any, the card says how much it leaves out,
// so the customer's total on the page, plus what the program pays, less the tax, is the revenue shown
// (Delaware has none: nothing is said). A ServiceMinder total known only in part gives no revenue and
// no margin, said plainly; so does a read of what the program pays that failed (never the customer's
// total passed off as the revenue).
// The revenue shows its cents when it has any (a whole-dollar price, as every price signed in Koala
// is, shows none): it is the "Job revenue" of the Sold card and the Jobs figures, to the cent, and the
// total cost plus the margin below add up to it.
import type { ReactNode } from 'react';
import { Card } from '@/components/ui';
import { formatMoney, pct } from '@/lib/format';
import type { CostsRevenue } from '@/lib/proposals/rebates';

/** Costs and margin with cents, as the actuals were entered. */
const cents = (n: number) => formatMoney(n, { cents: 'always' });

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-slate-900">{children}</dd>
    </div>
  );
}

export function CostsCard({
  costs,
  revenue: r,
  payer,
}: {
  costs: { material: number | null; labor: number | null; other: number | null; total: number | null };
  revenue: CostsRevenue;
  /** Who pays the rebates, as the owner named them (Admin > Rebate programs). */
  payer: string;
}) {
  const revenue = r.revenue;
  return (
    <Card>
      <h2 className="mb-2 text-lg font-semibold text-slate-900">Costs</h2>
      <dl className="grid grid-cols-2 gap-3 text-sm" data-testid="job-costs">
        <Item label="Material">{costs.material !== null ? cents(costs.material) : '—'}</Item>
        <Item label="Labor">{costs.labor !== null ? cents(costs.labor) : '—'}</Item>
        <Item label="Other">{costs.other !== null ? cents(costs.other) : '—'}</Item>
        <Item label="Total">{costs.total !== null ? cents(costs.total) : '—'}</Item>
        <Item label="Revenue">
          <span data-testid="job-revenue">{revenue !== null ? formatMoney(revenue) : r.notKnown ? 'Not known yet' : r.unread !== null ? 'Not read' : '—'}</span>
        </Item>
        <Item label="Gross margin">
          {costs.total !== null && revenue !== null && revenue > 0 ? `${cents(revenue - costs.total)} (${pct((revenue - costs.total) / revenue, 1)})` : '—'}
        </Item>
      </dl>
      {r.programPays > 0 ? (
        <p className="mt-2 text-sm text-slate-700 [overflow-wrap:anywhere]" data-testid="job-revenue-includes">
          {`Includes ${formatMoney(r.programPays)} that ${payer} pays.`}
        </p>
      ) : null}
      {r.programPays < 0 ? (
        <p className="mt-2 text-sm text-slate-700 [overflow-wrap:anywhere]" data-testid="job-revenue-taken-back">
          {`This takes off ${formatMoney(-r.programPays)} of rebates that ${payer} no longer pays.`}
        </p>
      ) : null}
      {revenue !== null && r.salesTax !== 0 ? (
        <p className="mt-2 text-sm text-slate-700 [overflow-wrap:anywhere]" data-testid="job-revenue-tax">
          {r.salesTax > 0
            ? `Sales tax of ${formatMoney(r.salesTax)} in the customer’s price is left out: tax is not revenue.`
            : `Sales tax of ${formatMoney(-r.salesTax)} given back to the customer is left out: tax is not revenue.`}
        </p>
      ) : null}
      {r.unread !== null ? (
        <p className="mt-2 text-sm text-slate-700 [overflow-wrap:anywhere]" data-testid="job-revenue-unread">
          {`Koala could not read what ${payer} pays for this job, so its revenue is not shown: ${r.unread}`}
        </p>
      ) : null}
      {r.notKnown ? (
        <p className="mt-2 text-sm text-slate-700 [overflow-wrap:anywhere]" data-testid="job-revenue-not-known">
          {r.waitsFor !== undefined
            ? `A change order on this job may take back a rebate given on proposal #${r.waitsFor}, and Koala does not have that proposal’s lines yet, so this job’s revenue is not known yet.`
            : 'ServiceMinder has not sent every line of this job’s proposals, so its revenue is not known yet.'}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-slate-500">From invoices and payroll, entered per row below. Office and owner only.</p>
    </Card>
  );
}

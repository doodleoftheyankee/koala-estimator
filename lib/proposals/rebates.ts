// Rebate revenue (the owner's decision, 2026-12-23; docs/rebate-revenue.md): the rebate program pays
// the business the rebates a ServiceMinder proposal takes off the customer's price. Who that program
// is, is a franchise setting, never code (hard rule 3: lib/franchise-text.test.ts): this franchise's
// is seeded by the migration and the owner changes it on Admin > Rebate programs. So what the business earns on a job sold in ServiceMinder is what the customer pays plus the
// rebates the program pays, sales tax left out.
//
// Which lines are rebates the program pays, and what they add up to, is worked out in one place: the
// database (supabase/migrations/20261223000001_rebate_revenue.sql: serviceminder_rebate_line_reads and
// serviceminder_job_revenue, one row a job beside its summary), so the Jobs list and a job's page read
// the same numbers to the cent. This file is the part the screens work out from those numbers: what a job
// comes to and when it is known (jobMoney), the small summary under the sold price (revenueRows), a
// line's tag (programLine), and the owner's choices as they are saved (app_settings rebate_revenue).
// Pure: no database, works in tests. Owner and office only: nothing here reaches a crew or a customer.

/** The app_settings key: who pays the rebates, and the owner's choices by part. */
export const REBATE_SETTINGS_KEY = 'rebate_revenue';
/**
 * The payer's name when the setting cannot be read or names none (the setting itself, seeded by the
 * migration, carries the franchise's program: no franchise's name is written in code).
 */
export const DEFAULT_PAYER = 'the rebate program';

/** A payer's name where it starts a sentence or a label: "the rebate program" reads "The rebate program". */
export const sentenceStart = (payer: string) => payer.charAt(0).toUpperCase() + payer.slice(1);
export const PAYER_MAX = 60;

/** Who pays for a line that takes money off: the rebate program, or the business itself (its own discount). */
export type PaidBy = 'program' | 'own';

export interface RebateSettings {
  /** The program's name as the app shows it ("<payer> pays"). */
  payer: string;
  /** The owner's choices, by part (partKey). A part not here follows the rule. */
  parts: Record<string, PaidBy>;
}

const isPaidBy = (v: unknown): v is PaidBy => v === 'program' || v === 'own';
const oneLine = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/** A part's name as the choices are kept by: small letters, every run of space one space (serviceminder_part_key). */
export function partKey(name: string | null | undefined): string {
  return oneLine(name ?? '').toLowerCase();
}

/** The saved setting, read defensively: anything missing or malformed falls back (the default payer, no choice). */
export function parseRebateSettings(value: unknown): RebateSettings {
  const v = value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const parts = v.parts !== null && typeof v.parts === 'object' && !Array.isArray(v.parts) ? (v.parts as Record<string, unknown>) : {};
  return {
    payer: oneLine(v.payer).slice(0, PAYER_MAX) || DEFAULT_PAYER,
    parts: Object.fromEntries(Object.entries(parts).filter((e): e is [string, PaidBy] => isPaidBy(e[1]))),
  };
}

/** The form field of a part's choice on Admin > Rebate programs. */
export const PART_FIELD = 'part:';

export type RebateChoices = { ok: true; value: RebateSettings } | { ok: false; error: string };

/**
 * The owner's form (payer, and "part:<name>" = program | own for each line listed) as the setting to
 * save. A choice saved before for a part that is not on the form is kept: a part Koala no longer sees
 * on any proposal keeps the owner's answer for when it comes back.
 */
export function validateRebateChoices(form: Record<string, string>, saved: RebateSettings): RebateChoices {
  const payer = oneLine(form.payer);
  if (!payer) return { ok: false, error: 'Type who pays you the rebates: the name of the rebate program.' };
  if (payer.length > PAYER_MAX) return { ok: false, error: `Keep the name of who pays the rebates to ${PAYER_MAX} characters or fewer.` };
  const parts: Record<string, PaidBy> = { ...saved.parts };
  for (const [field, choice] of Object.entries(form)) {
    if (!field.startsWith(PART_FIELD)) continue;
    const key = partKey(field.slice(PART_FIELD.length));
    if (!key || key.length > 300) continue;
    if (!isPaidBy(choice)) return { ok: false, error: 'Choose "The program pays us this" or "Our own discount" for each line.' };
    parts[key] = choice;
  }
  return { ok: true, value: { payer, parts: Object.fromEntries(Object.entries(parts).sort(([a], [b]) => a.localeCompare(b))) } };
}

// ---------------------------------------------------------------------------
// A job's money
// ---------------------------------------------------------------------------

type Num = number | string | null | undefined;
const n = (v: Num): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const cents = (v: number) => Math.round(v * 100);

/** What serviceminder_job_revenue says of a job's money (numbers may come as text). */
export interface JobMoneyRow {
  sold_total?: Num;
  program_rebates?: Num;
  sales_tax?: Num;
  revenue?: Num;
}

export interface JobMoney {
  /** The sold total: what the customer pays (rebates taken off, tax in). Null while it is not known. */
  customerPays: number | null;
  /** The rebates the program pays the business for the proposals counted. Null with no customer total. */
  programPays: number | null;
  /** The sales tax in what the customer pays (0 where there is none). Null with no customer total. */
  salesTax: number | null;
  /**
   * What the business earns: the customer's total plus the program's rebates, less the tax. Null
   * whenever the customer's total is not fully known: never a revenue built on an unknown total.
   */
  revenue: number | null;
  /** ServiceMinder refused a counted proposal's lines: the amounts are only the part Koala knows. */
  partOnly: boolean;
}

/**
 * A job's money from its summary row. No customer total, no number at all. A total that is only the
 * part Koala knows (linesRefused: ServiceMinder refused a counted proposal's lines) keeps its known
 * amounts and has no revenue.
 */
export function jobMoney(row: JobMoneyRow | null | undefined, linesRefused: number | null | undefined): JobMoney {
  const customerPays = n(row?.sold_total);
  if (customerPays === null) return { customerPays: null, programPays: null, salesTax: null, revenue: null, partOnly: false };
  const programPays = Math.max(n(row?.program_rebates) ?? 0, 0);
  const salesTax = n(row?.sales_tax) ?? 0;
  const partOnly = linesRefused !== null && linesRefused !== undefined;
  const revenue = n(row?.revenue) ?? (cents(customerPays) + cents(programPays) - cents(salesTax)) / 100;
  return { customerPays, programPays, salesTax, revenue: partOnly ? null : revenue, partOnly };
}

export interface RevenueRow {
  key: 'customer' | 'program' | 'tax' | 'revenue';
  label: string;
  /** Null: not known yet (the revenue of a job whose total is part only). */
  amount: number | null;
}

/**
 * The small summary under the sold price: Customer pays / <payer> pays / Job revenue, with the sales
 * tax on its own line when there is any. Null when there is nothing to add to the customer's total
 * (the program pays nothing and there is no tax: revenue is the customer's total), or no total.
 */
export function revenueRows(m: JobMoney, payer: string): RevenueRow[] | null {
  if (m.customerPays === null) return null;
  const program = m.programPays ?? 0;
  const tax = m.salesTax ?? 0;
  if (program <= 0 && tax <= 0) return null;
  const known = m.partOnly ? ', known so far' : '';
  return [
    { key: 'customer', label: `Customer pays${known}`, amount: m.customerPays },
    ...(program > 0 ? [{ key: 'program' as const, label: `${sentenceStart(payer)} pays${known}`, amount: program }] : []),
    ...(tax > 0 ? [{ key: 'tax' as const, label: 'Sales tax collected (not revenue)', amount: tax }] : []),
    { key: 'revenue', label: 'Job revenue', amount: m.revenue },
  ];
}

/** A line as serviceminder_rebate_lines reads it. */
export interface RebateLineRow {
  proposal_id: number | string;
  line_no: number | string;
  reads_as: string | null;
  amount?: Num;
}

/** How a proposal's line reads: a rebate the program pays (program), one a change order takes back (reversal), or neither (null). */
export function programLine(rows: readonly RebateLineRow[], proposalId: number, lineNo: number): 'program' | 'reversal' | null {
  const r = rows.find((x) => Number(x.proposal_id) === proposalId && Number(x.line_no) === lineNo);
  return r?.reads_as === 'program' || r?.reads_as === 'reversal' ? r.reads_as : null;
}

// ---------------------------------------------------------------------------
// The job page's Costs card
// ---------------------------------------------------------------------------

export interface CostsRevenue {
  /** The revenue the card counts and takes the margin on. Null: none known. */
  revenue: number | null;
  /** How much of it the rebate program pays (0 for a price signed in Koala): "Includes ... that <payer> pays". */
  programPays: number;
  /** A ServiceMinder total known only in part: the card says the revenue is not known yet. */
  notKnown: boolean;
}

/**
 * The revenue the Costs card counts: the price signed in Koala when there is one (as before), else
 * what a job sold in ServiceMinder earns (the customer's total plus the program's rebates, less tax).
 * Never a number built on a ServiceMinder total that is not known, or known only in part.
 */
export function costsRevenue(signed: number | null | undefined, money: JobMoney | null | undefined): CostsRevenue {
  if (signed !== null && signed !== undefined) return { revenue: signed, programPays: 0, notKnown: false };
  if (!money || money.customerPays === null) return { revenue: null, programPays: 0, notKnown: false };
  if (money.partOnly || money.revenue === null) return { revenue: null, programPays: 0, notKnown: true };
  return { revenue: money.revenue, programPays: money.programPays ?? 0, notKnown: false };
}
